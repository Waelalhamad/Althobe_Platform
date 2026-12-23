import { z } from 'zod';
import { inTransaction, type Db } from '../../shared/db.js';
import { NotFoundError } from '../../shared/errors.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { divRoundHalfUp, minorAmountSchema } from '../../shared/money.js';
import {
  assertPermission,
  PERMISSIONS,
  type ActorContext,
  type WriteContext,
} from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import type { VariantView } from '../catalogue/catalogue.service.js';
import { applyMovements, type LedgerDeps } from './inventory.ledger.js';
import type { MovementEntry } from './inventory.types.js';

// «تعديل الكلفة» (ADR-029): what pieces already in stock cost, put right where they are. Their
// value moves and no piece does; the difference goes to 3902 تسوية كلفة البضاعة, in equity — not to
// a supplier, a box, stock differences or the profit. What was sold before keeps its cost.

const cost = minorAmountSchema.refine((v) => v > 0n && v <= 100_000_00n, 'A cost above zero');

export const adjustCostsSchema = z.object({
  /** One list, however many calls it takes: the log shows it as one. */
  batchId: z.uuid(),
  reason: z.string().trim().min(3).max(300),
  locationIds: z.array(z.uuid()).min(1).max(20),
  /** USD cents per piece: for all sizes of a product, or one size (which wins over its product). */
  items: z
    .array(
      z.union([
        z.strictObject({ productId: z.uuid(), unitCost: cost }),
        z.strictObject({ variantId: z.uuid(), unitCost: cost }),
      ]),
    )
    .min(1)
    .max(100)
    .refine((items) => {
      const ids = items.map((i) => ('productId' in i ? i.productId : i.variantId));
      return new Set(ids).size === ids.length;
    }, 'Each item once'),
});

export interface CostLogLine {
  variant: VariantView;
  locationId: string;
  quantity: number;
  oldUnitCost: bigint;
  newUnitCost: bigint;
  difference: bigint;
}

export function createCostsService(db: Db, deps: LedgerDeps) {
  /** A cost is put right by whoever may approve a stock change, and see costs. */
  function assertMayAdjust(ctx: ActorContext) {
    assertPermission(ctx, PERMISSIONS.inventory.adjustApprove);
    assertPermission(ctx, PERMISSIONS.inventory.costView);
  }

  return {
    /** Sizes with no stock there, or already at that cost, are left alone. */
    async adjustCosts(input: unknown, ctx: WriteContext) {
      assertMayAdjust(ctx);
      const data = parse(adjustCostsSchema, input);
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          { key: ctx.idempotencyKey, operation: 'inventory.cost.adjust', request: data },
          async () => {
            const unitCostOf = new Map<string, bigint>();
            const productIds = data.items.flatMap((i) => ('productId' in i ? [i.productId] : []));
            const products = await deps.catalogue.productsWithVariants(tx, productIds);
            for (const item of data.items) {
              if (!('productId' in item)) continue;
              const found = products.find((p) => p.product.id === item.productId);
              if (!found) throw new NotFoundError('product', item.productId);
              for (const v of found.variants) unitCostOf.set(v.id, item.unitCost);
            }
            for (const item of data.items) {
              if ('variantId' in item) unitCostOf.set(item.variantId, item.unitCost);
            }
            const stock = await tx.inventoryBalance.findMany({
              where: {
                variantId: { in: [...unitCostOf.keys()] },
                locationId: { in: data.locationIds },
                quantity: { gt: 0 },
              },
              select: {
                variantId: true,
                locationId: true,
                quantity: true,
                valueBaseAmount: true,
              },
            });
            const entries: MovementEntry[] = stock
              .filter(
                (b) => b.valueBaseAmount !== unitCostOf.get(b.variantId)! * BigInt(b.quantity),
              )
              .map((b) => ({
                variantId: b.variantId,
                locationId: b.locationId,
                type: 'COST_ADJUSTMENT',
                quantity: 0,
                recost: { toUnitCost: unitCostOf.get(b.variantId)! },
                unitCost: {
                  amount: unitCostOf.get(b.variantId)!,
                  currency: 'USD',
                  rateToBase: '1',
                },
                referenceType: 'MANUAL',
                referenceId: data.batchId,
                reason: data.reason,
              }));
            const { movements } = await applyMovements(tx, deps, entries, ctx, {
              action: 'inventory.cost.adjust',
              entityType: 'cost_adjustment',
              entityId: data.batchId,
            });
            return {
              batchId: data.batchId,
              /** Sizes at locations whose cost moved. */
              changed: movements.length,
              pieces: movements.reduce((n, m) => n + m.balanceAfter, 0),
              difference: movements.reduce((s, m) => s + (m.valueBaseAmount ?? 0n), 0n).toString(),
            };
          },
        ),
      );
    },

    /** Every list of costs put right: when, by whom, why, and how much the stock's value moved. */
    async costLog(ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.inventory.view);
      assertPermission(ctx, PERMISSIONS.inventory.costView);
      const mine = await deps.locations.branchLocationIds(db, ctx);
      const rows = await db.inventoryMovement.groupBy({
        by: ['referenceId', 'createdById', 'reason'],
        where: { type: 'COST_ADJUSTMENT', ...(mine ? { locationId: { in: mine } } : {}) },
        _min: { createdAt: true },
        _count: true,
        _sum: { valueBaseAmount: true, balanceAfter: true },
        orderBy: { _min: { createdAt: 'desc' } },
        take: 100,
      });
      return rows.map((r) => ({
        batchId: r.referenceId!,
        createdById: r.createdById,
        reason: r.reason ?? '',
        createdAt: r._min.createdAt!,
        changed: r._count,
        pieces: r._sum.balanceAfter ?? 0,
        difference: r._sum.valueBaseAmount ?? 0n,
      }));
    },

    /** One list, size by size: what each cost before, and since. */
    async costLogLines(batchId: string, ctx: ActorContext): Promise<CostLogLine[]> {
      assertPermission(ctx, PERMISSIONS.inventory.view);
      assertPermission(ctx, PERMISSIONS.inventory.costView);
      const mine = await deps.locations.branchLocationIds(db, ctx);
      const rows = await db.inventoryMovement.findMany({
        where: {
          type: 'COST_ADJUSTMENT',
          referenceId: batchId,
          ...(mine ? { locationId: { in: mine } } : {}),
        },
        orderBy: { seq: 'asc' },
      });
      const variants = await deps.catalogue.variantsByIds(db, [
        ...new Set(rows.map((r) => r.variantId)),
      ]);
      const byId = new Map(variants.map((v) => [v.id, v]));
      return rows.flatMap((r) => {
        const variant = byId.get(r.variantId);
        if (!variant) return [];
        const pieces = BigInt(r.balanceAfter);
        const after = r.unitCostBaseAmount;
        return [
          {
            variant,
            locationId: r.locationId,
            quantity: r.balanceAfter,
            oldUnitCost: divRoundHalfUp(after * pieces - r.valueBaseAmount, pieces),
            newUnitCost: after,
            difference: r.valueBaseAmount,
          },
        ];
      });
    },
  };
}

export type CostsService = ReturnType<typeof createCostsService>;
