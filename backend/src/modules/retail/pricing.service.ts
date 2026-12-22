import { z } from 'zod';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db } from '../../shared/db.js';
import { PermissionDeniedError } from '../../shared/errors.js';
import { minorAmountSchema, rateSchema } from '../../shared/money.js';
import { PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import { shopSypPrice, type VariantView } from '../catalogue/catalogue.service.js';
import type { RatesService } from '../currency/rates.service.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { LocationsService } from '../locations/locations.service.js';

// «تسعير المحل» (ADR-028): what the store charges for each size it holds, and which pieces need a
// price label. A label is right while the price printed on it is the price charged.

const atLocation = z.object({ locationId: z.uuid() });
const previewSchema = z.object({ locationId: z.uuid(), rate: rateSchema });
export const markPrintedSchema = z.object({
  locationId: z.uuid(),
  labels: z
    .array(z.object({ variantId: z.uuid(), price: minorAmountSchema }))
    .min(1)
    .max(5000)
    .refine((l) => new Set(l.map((x) => x.variantId)).size === l.length, 'Each size once'),
});

/** NONE: the labels are right. NEVER · CHANGED · ARRIVED: why new ones are needed. */
export type LabelNeed = 'NONE' | 'NEVER' | 'CHANGED' | 'ARRIVED' | 'NO_PRICE';

export interface PricingRow {
  variant: VariantView;
  /** Pieces at the store. */
  quantity: number;
  /** Average cost, USD cents; null when the actor may not see costs. */
  cost: bigint | null;
  /** What the store charges, SYP minor units; null without a price. */
  price: bigint | null;
  printedPrice: bigint | null;
  need: LabelNeed;
  /** How many labels to print for it. */
  labels: number;
}

export function createPricingService(
  db: Db,
  deps: { inventory: InventoryService; locations: LocationsService; rates: RatesService },
) {
  /** Whoever prices, runs the store, or puts labels on goods. */
  function assertPricing(ctx: ActorContext) {
    const any = [
      PERMISSIONS.prices.write,
      PERMISSIONS.retail.manage,
      PERMISSIONS.inventory.receive,
    ];
    if (!any.some((p) => ctx.permissions.has(p))) {
      throw new PermissionDeniedError(PERMISSIONS.prices.write);
    }
  }

  const inStock = async (locationId: string, ctx: ActorContext) =>
    (await deps.inventory.listBalances({ locationId, inStockOnly: true, limit: 5000 }, ctx)).filter(
      ({ variant, balance }) => balance.quantity > 0 && variant.isActive,
    );

  return {
    async list(input: unknown, ctx: ActorContext): Promise<PricingRow[]> {
      assertPricing(ctx);
      const { locationId } = parse(atLocation, input);
      const [stock, shop, printed] = await Promise.all([
        inStock(locationId, ctx),
        deps.rates.shopRate(),
        db.priceLabel.findMany({ where: { locationId } }),
      ]);
      const labelOf = new Map(printed.map((p) => [p.variantId, p]));
      const oldest = printed.reduce<Date | null>(
        (min, p) => (!min || p.printedAt < min ? p.printedAt : min),
        null,
      );
      const arrived = new Map<string, number>();
      if (oldest) {
        for (const m of await deps.inventory.arrivalsSince(db, locationId, oldest)) {
          const label = labelOf.get(m.variantId);
          if (label && m.createdAt > label.printedAt) {
            arrived.set(m.variantId, (arrived.get(m.variantId) ?? 0) + m.quantity);
          }
        }
      }
      return stock.map(({ variant, balance }) => {
        const price = shopSypPrice(variant.prices, shop.rate);
        const label = labelOf.get(variant.id);
        const fresh = Math.min(arrived.get(variant.id) ?? 0, balance.quantity);
        const need: LabelNeed =
          price === null
            ? 'NO_PRICE'
            : !label
              ? 'NEVER'
              : label.price !== price
                ? 'CHANGED'
                : fresh > 0
                  ? 'ARRIVED'
                  : 'NONE';
        return {
          variant,
          quantity: balance.quantity,
          cost: balance.averageCostBaseAmount,
          price,
          printedPrice: label?.price ?? null,
          need,
          // Only the new pieces when the rest are labelled right; otherwise all of them.
          labels:
            need === 'ARRIVED'
              ? fresh
              : need === 'NEVER' || need === 'CHANGED'
                ? balance.quantity
                : 0,
        };
      });
    },

    /** Before the shop rate moves: how many prices at the store it changes, and how many pieces. */
    async ratePreview(input: unknown, ctx: ActorContext) {
      assertPricing(ctx);
      const { locationId, rate } = parse(previewSchema, input);
      const [stock, shop] = await Promise.all([inStock(locationId, ctx), deps.rates.shopRate()]);
      const changed = stock.filter(
        ({ variant }) =>
          shopSypPrice(variant.prices, rate) !== shopSypPrice(variant.prices, shop.rate),
      );
      return {
        products: new Set(changed.map((r) => r.variant.product.id)).size,
        pieces: changed.reduce((n, r) => n + r.balance.quantity, 0),
      };
    },

    /** These labels were sent to the printer, at these prices. */
    async markPrinted(input: unknown, ctx: ActorContext): Promise<{ count: number }> {
      assertPricing(ctx);
      const { locationId, labels } = parse(markPrintedSchema, input);
      await deps.locations.assertInBranch(db, ctx, locationId);
      return inTransaction(db, async (tx) => {
        const printedAt = new Date();
        await tx.priceLabel.deleteMany({
          where: { locationId, variantId: { in: labels.map((l) => l.variantId) } },
        });
        await tx.priceLabel.createMany({
          data: labels.map((l) => ({ ...l, locationId, printedById: ctx.userId, printedAt })),
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'retail.price_labels.print',
          entityType: 'location',
          entityId: locationId,
          after: { labels },
        });
        return { count: labels.length };
      });
    },
  };
}

export type PricingService = ReturnType<typeof createPricingService>;
