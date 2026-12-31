import { randomUUID } from 'node:crypto';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db, type Queryable, type Tx } from '../../shared/db.js';
import { NotFoundError } from '../../shared/errors.js';
import { divRoundHalfUp } from '../../shared/money.js';
import { withIdempotency } from '../../shared/idempotency.js';
import {
  assertPermission,
  PERMISSIONS,
  type ActorContext,
  type WriteContext,
} from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import { someoneElseHolds } from '../auth/auth.service.js';
import type { VariantView } from '../catalogue/catalogue.service.js';
import {
  InsufficientAvailableStockError,
  AdjustmentRequestStateError,
  SelfApprovalError,
  MovementNotAllowedAtLocationError,
  ReservationNotFoundError,
  LocationInactiveError,
  MovementNotUndoableError,
  NotInGiftError,
} from './inventory.errors.js';
import {
  applyMovements,
  changeReserved,
  redactBalance,
  redactMovement,
  toBalanceView,
  toMovementView,
  type LedgerDeps,
} from './inventory.ledger.js';
import { areReservationsAllowed } from './inventory.policy.js';
import * as repo from './inventory.repository.js';
import {
  adjustStockSchema,
  balanceQuerySchema,
  decideAdjustmentSchema,
  damageStockSchema,
  issueStockSchema,
  listBalancesSchema,
  movementsQuerySchema,
  receiveStockSchema,
  recodeStockSchema,
  releaseStockSchema,
  reserveStockSchema,
  transferStockSchema,
  undoMovementSchema,
  type AdjustStockInput,
  type BalanceQuery,
  type DamageStockInput,
  type IssueStockInput,
  type ListBalancesInput,
  type MovementsQuery,
  type ReceiveStockInput,
  type RecodeStockInput,
  type ReleaseStockInput,
  type ReserveStockInput,
  type TransferStockInput,
} from './inventory.schema.js';
import type {
  AdjustmentReason,
  BalanceView,
  LedgerResult,
  MovementView,
} from './inventory.types.js';

/** At most this much taken away by hand applies without a second person (F-03). */
const AUTO_PIECES = 3;
const AUTO_VALUE_BASE = 5_000n;
/** USD cents a piece: a cost typed only to get the goods in (ADR-046). */
const PROVISIONAL_COST = 150;

const ADJUSTMENT_LABEL: Record<AdjustmentReason, string> = {
  COUNT_DIFFERENCE: 'فرق جرد',
  DAMAGE: 'تالف',
  SAMPLE: 'عينة تسويق',
  INTERNAL_USE: 'استهلاك داخلي',
  GIFT: 'هدية / إكرامية',
  WRONG_CODE: 'تبديل كود',
};

export type { BalanceView, LedgerResult, MovementView } from './inventory.types.js';

/** Pieces held for an online order at one location. */
export interface OrderHold {
  variantId: string;
  locationId: string;
  quantity: number;
}

export interface ReservationView {
  id: string;
  variantId: string;
  locationId: string;
  orderId: string;
  quantity: number;
  status: string;
  expiresAt: Date | null;
}

/**
 * InventoryService — the only way to change stock (docs/inventory.md).
 * Every write: permission → validation → idempotency → transaction → applyMovements.
 */
export function createInventoryService(db: Db, deps: LedgerDeps) {
  /**
   * Runs one stock write inside a transaction, at most once per idempotency key. Callers check the
   * permission and validate input first, so a denied or malformed request never opens a transaction.
   */
  async function write<T>(
    ctx: WriteContext,
    operation: string,
    request: unknown,
    fn: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    return inTransaction(db, async (tx) =>
      withIdempotency(tx, { key: ctx.idempotencyKey, operation, request }, async () => fn(tx)),
    );
  }

  /**
   * What a gift's receiver still has of one piece, and the value it left with. Locks the gift's
   * first movements, so a swap and an undo of the same gift take turns.
   */
  async function giftHeld(
    tx: Tx,
    sessionId: string,
    variantId: string,
  ): Promise<{ quantity: number; value: bigint }> {
    await tx.$queryRaw`
      SELECT id FROM inventory_movements
      WHERE type = 'GIFT' AND reference_type = 'SCAN_SESSION' AND reference_id = ${sessionId}::uuid
      ORDER BY seq FOR UPDATE`;
    const rows = await tx.inventoryMovement.findMany({
      where: {
        type: 'GIFT',
        referenceType: 'SCAN_SESSION',
        referenceId: sessionId,
        variantId,
        reversedBy: null,
      },
      select: { quantity: true, valueBaseAmount: true },
    });
    return {
      quantity: -rows.reduce((n, r) => n + r.quantity, 0),
      value: -rows.reduce((n, r) => n + r.valueBaseAmount, 0n),
    };
  }

  const canSeeCost = (ctx: ActorContext) => ctx.permissions.has(PERMISSIONS.inventory.costView);

  async function applyAdjustment(
    tx: Tx,
    data: ReturnType<typeof adjustStockSchema.parse>,
    ctx: ActorContext & { idempotencyKey?: string },
    requestedBy?: string,
  ): Promise<LedgerResult> {
    const label = ADJUSTMENT_LABEL[data.reasonCode];
    return applyMovements(
      tx,
      deps,
      [
        {
          variantId: data.variantId,
          locationId: data.locationId,
          type: 'ADJUSTMENT',
          quantity: data.delta,
          unitCost: data.delta > 0 ? (data.unitCost ?? null) : null,
          referenceType: 'MANUAL',
          reasonCode: data.reasonCode,
          reason: data.note ? `${label} — ${data.note}` : label,
          note: requestedBy ? `طلبه ${requestedBy}` : null,
        },
      ],
      ctx,
      { action: 'inventory.adjust', entityType: 'variant', entityId: data.variantId },
    );
  }

  async function decide(
    id: string,
    status: 'APPROVED' | 'REJECTED',
    input: unknown,
    ctx: WriteContext,
  ) {
    assertPermission(ctx, PERMISSIONS.inventory.adjustApprove);
    const { note } = parse(decideAdjustmentSchema, input ?? {});
    return write(ctx, `inventory.adjust.${status.toLowerCase()}`, { id, note }, async (tx) => {
      await tx.$queryRaw`SELECT id FROM adjustment_requests WHERE id = ${id}::uuid FOR UPDATE`;
      const request = await tx.adjustmentRequest.findUnique({
        where: { id },
        include: { requestedBy: { select: { nameAr: true } } },
      });
      if (!request) throw new NotFoundError('adjustment_request', id);
      if (request.status !== 'PENDING') throw new AdjustmentRequestStateError(id, request.status);
      // Four eyes, unless nobody else may decide: then the asker does, and it says so.
      const alone =
        request.requestedById === ctx.userId &&
        !(await someoneElseHolds(tx, ctx.userId, PERMISSIONS.inventory.adjustApprove));
      if (request.requestedById === ctx.userId && !alone) throw new SelfApprovalError(id);
      let movementId: string | null = null;
      if (status === 'APPROVED') {
        const result = await applyAdjustment(
          tx,
          {
            variantId: request.variantId,
            locationId: request.locationId,
            delta: request.delta,
            reasonCode: request.reasonCode as AdjustmentReason,
            note: request.note ?? undefined,
          },
          ctx,
          request.requestedBy.nameAr,
        );
        movementId = result.movements[0]!.id;
      }
      await tx.adjustmentRequest.update({
        where: { id },
        data: {
          status,
          decidedById: ctx.userId,
          decidedAt: new Date(),
          decisionNote: alone
            ? `قرّره لحالو (ما في غيرو بيوافق)${note ? ` — ${note}` : ''}`
            : note || null,
          selfApproved: alone,
          movementId,
        },
      });
      await writeAudit(tx, {
        actorId: ctx.userId,
        action: `inventory.adjust.${status.toLowerCase()}`,
        entityType: 'adjustment_request',
        entityId: id,
        after: { movementId, alone },
      });
      return { id, status, movementId };
    });
  }

  /** An order's active holds, in the ledger's lock order. */
  async function activeHolds(q: Queryable, orderIds: string[]) {
    if (orderIds.length === 0) return [];
    const rows = await q.reservation.findMany({
      where: { orderId: { in: orderIds }, status: 'ACTIVE' },
      select: { orderId: true, variantId: true, locationId: true, quantity: true },
      orderBy: [{ locationId: 'asc' }, { variantId: 'asc' }],
    });
    return rows;
  }

  async function readMovements(input: MovementsQuery, ctx: ActorContext): Promise<MovementView[]> {
    assertPermission(ctx, PERMISSIONS.inventory.view);
    const data = parse(movementsQuerySchema, input);
    if (data.locationId) await deps.locations.assertInBranch(db, ctx, data.locationId);
    const rows = await repo.listMovements(db, {
      ...data,
      locationIds: await deps.locations.branchLocationIds(db, ctx),
    });
    const views = rows.map(toMovementView);
    return canSeeCost(ctx) ? views : views.map(redactMovement);
  }

  return {
    async receiveStock(input: ReceiveStockInput, ctx: WriteContext): Promise<LedgerResult> {
      assertPermission(ctx, PERMISSIONS.inventory.receive);
      const data = parse(receiveStockSchema, input);
      return write(ctx, 'inventory.receive', data, async (tx) =>
        applyMovements(
          tx,
          deps,
          [
            {
              variantId: data.variantId,
              locationId: data.locationId,
              type: 'PURCHASE',
              quantity: data.quantity,
              unitCost: data.unitCost,
              referenceType: data.referenceType,
              referenceId: data.referenceId ?? null,
              note: data.note ?? null,
            },
          ],
          ctx,
          { action: 'inventory.receive', entityType: 'variant', entityId: data.variantId },
        ),
      );
    },

    async issueStock(input: IssueStockInput, ctx: WriteContext): Promise<LedgerResult> {
      assertPermission(ctx, PERMISSIONS.inventory.issue);
      const data = parse(issueStockSchema, input);
      return write(ctx, 'inventory.issue', data, async (tx) =>
        applyMovements(
          tx,
          deps,
          [
            {
              variantId: data.variantId,
              locationId: data.locationId,
              type: 'SALE',
              quantity: -data.quantity,
              referenceType: data.referenceType,
              referenceId: data.referenceId ?? null,
              note: data.note ?? null,
            },
          ],
          ctx,
          { action: 'inventory.issue', entityType: 'variant', entityId: data.variantId },
        ),
      );
    },

    /** Both sides in one applyMovements call: atomic by construction. */
    async transferStock(input: TransferStockInput, ctx: WriteContext): Promise<LedgerResult> {
      assertPermission(ctx, PERMISSIONS.inventory.transfer);
      const data = parse(transferStockSchema, input);
      return write(ctx, 'inventory.transfer', data, async (tx) => {
        const transferId = randomUUID();
        return applyMovements(
          tx,
          deps,
          [
            {
              variantId: data.variantId,
              locationId: data.fromLocationId,
              type: 'TRANSFER_OUT',
              quantity: -data.quantity,
              referenceType: 'TRANSFER',
              referenceId: transferId,
              transferId,
              note: data.note ?? null,
            },
            {
              variantId: data.variantId,
              locationId: data.toLocationId,
              type: 'TRANSFER_IN',
              quantity: data.quantity,
              referenceType: 'TRANSFER',
              referenceId: transferId,
              transferId,
              note: data.note ?? null,
              pairedWith: 0,
            },
          ],
          ctx,
          { action: 'inventory.transfer', entityType: 'transfer', entityId: transferId },
        );
      });
    },

    /**
     * A correction that is *not* a count (counts go through a stocktake), applied at once. The
     * app asks through `requestAdjustment`, which applies only small take-aways at once.
     */
    async adjustStock(input: AdjustStockInput, ctx: WriteContext): Promise<LedgerResult> {
      assertPermission(ctx, PERMISSIONS.inventory.adjust);
      const data = parse(adjustStockSchema, input);
      return write(ctx, 'inventory.adjust', data, async (tx) => applyAdjustment(tx, data, ctx));
    },

    /**
     * تعديل يدوي (developer report F-03). A small take-away (at most 3 pieces and 50 $) applies
     * at once; anything bigger, and any increase, waits for someone else with
     * inventory.adjust.approve and changes nothing until then. When nobody else may approve
     * (the owner alone, 2026-12-07), it applies at once too, and the request is kept as approved
     * by the asker alone, so the record still shows it.
     */
    async requestAdjustment(input: AdjustStockInput, ctx: WriteContext) {
      assertPermission(ctx, PERMISSIONS.inventory.adjust);
      const data = parse(adjustStockSchema, input);
      await deps.locations.assertInBranch(db, ctx, data.locationId);
      return write(ctx, 'inventory.adjust.request', data, async (tx) => {
        const balance = await repo.findBalance(tx, data);
        const average =
          balance && balance.quantity > 0 ? balance.valueBaseAmount / BigInt(balance.quantity) : 0n;
        const estimate = average * BigInt(Math.abs(data.delta));
        const small = data.delta < 0 && -data.delta <= AUTO_PIECES && estimate <= AUTO_VALUE_BASE;
        if (small) {
          const result = await applyAdjustment(tx, data, ctx);
          return { status: 'APPLIED' as const, movements: result.movements, requestId: null };
        }
        const alone =
          ctx.permissions.has(PERMISSIONS.inventory.adjustApprove) &&
          !(await someoneElseHolds(tx, ctx.userId, PERMISSIONS.inventory.adjustApprove));
        if (alone) {
          const result = await applyAdjustment(tx, data, ctx);
          const request = await tx.adjustmentRequest.create({
            data: {
              variantId: data.variantId,
              locationId: data.locationId,
              delta: data.delta,
              reasonCode: data.reasonCode,
              note: data.note || null,
              valueEstimate: estimate,
              requestedById: ctx.userId,
              status: 'APPROVED',
              decidedById: ctx.userId,
              decidedAt: new Date(),
              decisionNote: 'طبّقه لحالو (ما في غيرو بيوافق)',
              selfApproved: true,
              movementId: result.movements[0]!.id,
            },
          });
          return { status: 'APPLIED' as const, movements: result.movements, requestId: request.id };
        }
        const request = await tx.adjustmentRequest.create({
          data: {
            variantId: data.variantId,
            locationId: data.locationId,
            delta: data.delta,
            reasonCode: data.reasonCode,
            note: data.note || null,
            valueEstimate: estimate,
            requestedById: ctx.userId,
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'inventory.adjust.request',
          entityType: 'adjustment_request',
          entityId: request.id,
          after: { delta: data.delta, reasonCode: data.reasonCode, estimate },
        });
        return { status: 'PENDING' as const, movements: [], requestId: request.id };
      });
    },

    async listAdjustmentRequests(input: { status?: string }, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.inventory.view);
      const mine = await deps.locations.branchLocationIds(db, ctx);
      const rows = await db.adjustmentRequest.findMany({
        where: {
          ...(input.status ? { status: input.status } : {}),
          ...(mine ? { locationId: { in: mine } } : {}),
        },
        orderBy: { requestedAt: 'desc' },
        take: 100,
        include: {
          requestedBy: { select: { nameAr: true } },
          decidedBy: { select: { nameAr: true } },
          location: { select: { nameAr: true } },
        },
      });
      const variants = await deps.catalogue.variantsByIds(db, [
        ...new Set(rows.map((r) => r.variantId)),
      ]);
      const byId = new Map(variants.map((v) => [v.id, v]));
      const costs = canSeeCost(ctx);
      // The asker may decide their own only when nobody else may (re-audit 2026-10-24).
      const alone =
        ctx.permissions.has(PERMISSIONS.inventory.adjustApprove) &&
        !(await someoneElseHolds(db, ctx.userId, PERMISSIONS.inventory.adjustApprove));
      return rows.map((r) => ({
        id: r.id,
        variant: byId.get(r.variantId) ?? null,
        location: r.location.nameAr,
        delta: r.delta,
        reasonCode: r.reasonCode,
        note: r.note,
        valueEstimate: costs ? r.valueEstimate : null,
        status: r.status,
        requestedBy: r.requestedBy.nameAr,
        requestedById: r.requestedById,
        requestedAt: r.requestedAt,
        decidedBy: r.decidedBy?.nameAr ?? null,
        decidedAt: r.decidedAt,
        decisionNote: r.decisionNote,
        selfApproved: r.selfApproved,
        decideAlone: alone,
      }));
    },

    /** Someone other than the asker accepts: the adjustment applies now, against today's stock. */
    async approveAdjustment(id: string, input: unknown, ctx: WriteContext) {
      return decide(id, 'APPROVED', input, ctx);
    },

    async rejectAdjustment(id: string, input: unknown, ctx: WriteContext) {
      return decide(id, 'REJECTED', input, ctx);
    },

    /**
     * «تراجع» (owner only): undoes a manual adjustment, damage write-off or gift. The same type with the
     * opposite quantity and exactly the opposite value, so stock and the books return to what
     * they were. Refused once the pieces it would take back were sold or moved.
     */
    async undoMovement(id: string, input: unknown, ctx: WriteContext): Promise<LedgerResult> {
      assertPermission(ctx, PERMISSIONS.admin.undo);
      const { reason } = parse(undoMovementSchema, input);
      return write(ctx, 'inventory.undo', { id, reason }, async (tx) => {
        // Two undos of the same movement queue here; the second finds it already undone.
        await tx.$queryRaw`SELECT id FROM inventory_movements WHERE id = ${id}::uuid FOR UPDATE`;
        const original = await tx.inventoryMovement.findUnique({
          where: { id },
          include: { reversedBy: { select: { id: true } } },
        });
        if (!original) throw new NotFoundError('movement', id);
        if (original.reversesId) throw new MovementNotUndoableError(id, 'IS_UNDO');
        if (original.reversedBy) throw new MovementNotUndoableError(id, 'ALREADY_UNDONE');
        // Half of a pair: undone by recoding the pieces back, never one side alone.
        if (original.reasonCode === 'WRONG_CODE') throw new MovementNotUndoableError(id, 'KIND');
        const manual =
          original.referenceType === 'MANUAL' &&
          (original.type === 'ADJUSTMENT' || original.type === 'DAMAGE');
        if (!manual && original.type !== 'GIFT') throw new MovementNotUndoableError(id, 'KIND');
        if (original.type === 'GIFT') {
          // Half of a swap is put right by swapping back; and a piece already swapped is not
          // with them any more, so it cannot come back a second time.
          if (original.transferId) throw new MovementNotUndoableError(id, 'KIND');
          const held = await giftHeld(tx, original.referenceId!, original.variantId);
          if (held.quantity < -original.quantity) throw new MovementNotUndoableError(id, 'SWAPPED');
        }
        return applyMovements(
          tx,
          deps,
          [
            {
              variantId: original.variantId,
              locationId: original.locationId,
              type: original.type,
              quantity: -original.quantity,
              referenceType: 'MANUAL',
              referenceId: original.id,
              reasonCode: original.reasonCode as AdjustmentReason | null,
              reason,
              undo: { movementId: original.id, value: -original.valueBaseAmount },
            },
          ],
          ctx,
          { action: 'inventory.undo', entityType: 'movement', entityId: original.id },
        );
      });
    },

    /**
     * «بدّل الكود» (ADR-032): pieces that were counted under a wrong code (a bag marked 56 with a
     * 64 inside) go to the right one, where they are. The value goes with them unchanged, so there is
     * neither a stock difference nor a loss, and the supplier's bill is not touched.
     */
    async recodeStock(input: RecodeStockInput, ctx: WriteContext): Promise<LedgerResult> {
      assertPermission(ctx, PERMISSIONS.inventory.adjustApprove);
      const data = parse(recodeStockSchema, input);
      return write(ctx, 'inventory.recode', data, async (tx) => {
        const variants = await deps.catalogue.variantsByIds(tx, [
          data.fromVariantId,
          data.toVariantId,
        ]);
        const nameOf = (id: string) => variants.find((v) => v.id === id)?.sku ?? '';
        const pairId = randomUUID();
        const shared = {
          locationId: data.locationId,
          type: 'ADJUSTMENT' as const,
          referenceType: 'MANUAL' as const,
          referenceId: pairId,
          transferId: pairId,
          reasonCode: 'WRONG_CODE' as const,
          reason: `${ADJUSTMENT_LABEL.WRONG_CODE} من ${nameOf(data.fromVariantId)} إلى ${nameOf(data.toVariantId)}`,
          note: data.note ?? null,
        };
        return applyMovements(
          tx,
          deps,
          [
            { ...shared, variantId: data.fromVariantId, quantity: -data.quantity },
            { ...shared, variantId: data.toVariantId, quantity: data.quantity, pairedWith: 0 },
          ],
          ctx,
          { action: 'inventory.recode', entityType: 'variant', entityId: data.toVariantId },
        );
      });
    },

    async damageStock(input: DamageStockInput, ctx: WriteContext): Promise<LedgerResult> {
      assertPermission(ctx, PERMISSIONS.inventory.damage);
      const data = parse(damageStockSchema, input);
      return write(ctx, 'inventory.damage', data, async (tx) =>
        applyMovements(
          tx,
          deps,
          [
            {
              variantId: data.variantId,
              locationId: data.locationId,
              type: 'DAMAGE',
              quantity: -data.quantity,
              referenceType: 'MANUAL',
              reason: data.reason,
            },
          ],
          ctx,
          { action: 'inventory.damage', entityType: 'variant', entityId: data.variantId },
        ),
      );
    },

    async reserveStock(input: ReserveStockInput, ctx: WriteContext): Promise<ReservationView> {
      assertPermission(ctx, PERMISSIONS.inventory.reserve);
      const data = parse(reserveStockSchema, input);
      return write(ctx, 'inventory.reserve', data, async (tx) => {
        const [location] = await deps.locations.locationsByIds(tx, [data.locationId]);
        if (!location) throw new NotFoundError('location', data.locationId);
        if (!location.isActive) throw new LocationInactiveError(location.id);
        if (!areReservationsAllowed(location.kind)) {
          throw new MovementNotAllowedAtLocationError({
            locationId: location.id,
            kind: location.kind,
            movement: 'RESERVATION',
          });
        }

        await changeReserved(tx, data, data.quantity);
        const reservation = await tx.reservation.create({
          data: {
            variantId: data.variantId,
            locationId: data.locationId,
            orderId: data.orderId,
            quantity: data.quantity,
            expiresAt: data.expiresAt ?? null,
            createdById: ctx.userId,
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'inventory.reserve',
          entityType: 'reservation',
          entityId: reservation.id,
          after: reservation,
        });
        return toReservationView(reservation);
      });
    },

    async releaseStock(input: ReleaseStockInput, ctx: WriteContext): Promise<ReservationView> {
      assertPermission(ctx, PERMISSIONS.inventory.release);
      const data = parse(releaseStockSchema, input);
      return write(ctx, 'inventory.release', data, async (tx) => {
        const reservation = await tx.reservation.findUnique({ where: { id: data.reservationId } });
        if (!reservation || reservation.status !== 'ACTIVE') {
          throw new ReservationNotFoundError(data.reservationId);
        }
        await changeReserved(tx, reservation, -reservation.quantity);
        const released = await tx.reservation.update({
          where: { id: reservation.id },
          data: { status: 'RELEASED', releasedAt: new Date() },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'inventory.release',
          entityType: 'reservation',
          entityId: reservation.id,
          before: reservation,
          after: released,
        });
        return toReservationView(released);
      });
    },

    // ── Reads ───────────────────────────────────────────────────────────────────────────────

    async getBalance(input: BalanceQuery, ctx: ActorContext): Promise<BalanceView> {
      assertPermission(ctx, PERMISSIONS.inventory.view);
      const key = parse(balanceQuerySchema, input);
      await deps.locations.assertInBranch(db, ctx, key.locationId);
      const row = await repo.findBalance(db, key);
      const view = toBalanceView(
        row ?? { ...key, quantity: 0, reservedQuantity: 0, valueBaseAmount: 0n },
      );
      return canSeeCost(ctx) ? view : redactBalance(view);
    },

    async listBalances(
      input: ListBalancesInput,
      ctx: ActorContext,
    ): Promise<{ variant: VariantView; balance: BalanceView }[]> {
      assertPermission(ctx, PERMISSIONS.inventory.view);
      const data = parse(listBalancesSchema, input);
      await deps.locations.assertInBranch(db, ctx, data.locationId);
      const rows = await repo.listBalances(db, data);
      const variants = await deps.catalogue.variantsByIds(
        db,
        rows.map((r) => r.variantId),
      );
      const variantById = new Map(variants.map((v) => [v.id, v]));
      return rows.flatMap((row) => {
        const variant = variantById.get(row.variantId);
        if (!variant) return [];
        const balance = toBalanceView(row);
        return [{ variant, balance: canSeeCost(ctx) ? balance : redactBalance(balance) }];
      });
    },

    getMovements: readMovements,

    /**
     * Trusted call for retail (ADR-014): a POS sale takes its pieces out of the store (SALE), a
     * refund puts them back (RETURN) at the cost they left with. Runs inside the caller's
     * transaction, so the receipt and the stock change commit together or not at all.
     */
    async postRetailMovements(
      tx: Tx,
      input: {
        kind: 'SALE' | 'REFUND';
        locationId: string;
        saleId: string;
        lines: { variantId: string; quantity: number; unitCostBase?: bigint }[];
        note?: string | null;
      },
      ctx: { userId: string },
    ): Promise<MovementView[]> {
      const result = await applyMovements(
        tx,
        deps,
        input.lines.map((l) => ({
          variantId: l.variantId,
          locationId: input.locationId,
          type: input.kind === 'SALE' ? ('SALE' as const) : ('RETURN' as const),
          quantity: input.kind === 'SALE' ? -l.quantity : l.quantity,
          referenceType: input.kind === 'SALE' ? ('SALES_ORDER' as const) : ('RETURN' as const),
          referenceId: input.saleId,
          reason: input.kind === 'REFUND' ? (input.note ?? null) : null,
          note: input.kind === 'SALE' ? (input.note ?? null) : null,
          unitCost:
            input.kind === 'REFUND' && l.unitCostBase !== undefined
              ? { amount: l.unitCostBase, currency: 'USD' as const, rateToBase: '1' }
              : null,
        })),
        { userId: ctx.userId },
        {
          action: input.kind === 'SALE' ? 'retail.sale' : 'retail.refund',
          entityType: 'pos_sale',
          entityId: input.saleId,
        },
      );
      return result.movements;
    },

    /**
     * Trusted call for retail (ADR-032): pieces a customer brought back damaged. They came back by
     * `postRetailMovements`, in the same transaction, and leave here as damage, never to be sold.
     */
    async writeOffReturned(
      tx: Tx,
      input: {
        locationId: string;
        refundId: string;
        lines: { variantId: string; quantity: number }[];
        reason: string;
      },
      ctx: { userId: string },
    ): Promise<void> {
      await applyMovements(
        tx,
        deps,
        input.lines.map((l) => ({
          variantId: l.variantId,
          locationId: input.locationId,
          type: 'DAMAGE' as const,
          quantity: -l.quantity,
          referenceType: 'MANUAL' as const,
          referenceId: input.refundId,
          reason: input.reason,
        })),
        { userId: ctx.userId },
        { action: 'retail.refund.damage', entityType: 'pos_sale', entityId: input.refundId },
      );
    },

    /**
     * Trusted call for accounting (ADR-013): movements after `afterSeq` in ledger order, with
     * their values. Accounting posts them to the general ledger; it never reads this table itself.
     */
    async movementsAfter(q: Queryable, afterSeq: bigint, limit: number): Promise<MovementView[]> {
      const rows = await q.inventoryMovement.findMany({
        where: { seq: { gt: afterSeq } },
        orderBy: { seq: 'asc' },
        take: limit,
      });
      return rows.map(toMovementView);
    },

    /**
     * Trusted call for gifts (F-06): the GIFT movements of these sessions, each with whether it
     * was undone («تراجع»), so a gift report shows what really left.
     */
    async giftMovements(
      q: Queryable,
      sessionIds: string[],
    ): Promise<{ movement: MovementView; undone: boolean }[]> {
      if (sessionIds.length === 0) return [];
      const rows = await q.inventoryMovement.findMany({
        where: { type: 'GIFT', referenceType: 'SCAN_SESSION', referenceId: { in: sessionIds } },
        orderBy: { seq: 'asc' },
        include: { reversedBy: { select: { id: true } } },
      });
      return rows.map((r) => ({ movement: toMovementView(r), undone: r.reversedBy !== null }));
    },

    /**
     * Trusted call for gifts (ADR-043): a gifted piece comes back and another goes in its place.
     * What comes back enters at the value it left with, and what goes leaves at today's average, so
     * 5212 ends up holding what they really have. A faulty one leaves again as damage.
     */
    async swapGift(
      tx: Tx,
      input: {
        sessionId: string;
        locationId: string;
        variantId: string;
        toVariantId: string;
        quantity: number;
        reason: string;
        damaged: boolean;
      },
      ctx: ActorContext,
    ): Promise<void> {
      const held = await giftHeld(tx, input.sessionId, input.variantId);
      if (input.quantity > held.quantity) {
        throw new NotInGiftError({
          variantId: input.variantId,
          requested: input.quantity,
          held: held.quantity,
        });
      }
      const swapId = randomUUID();
      const shared = {
        locationId: input.locationId,
        type: 'GIFT' as const,
        referenceType: 'SCAN_SESSION' as const,
        referenceId: input.sessionId,
        transferId: swapId,
        reason: `تبديل هدية — ${input.reason}`,
      };
      await applyMovements(
        tx,
        deps,
        [
          {
            ...shared,
            variantId: input.variantId,
            quantity: input.quantity,
            returnedValue:
              input.quantity === held.quantity
                ? held.value
                : divRoundHalfUp(held.value * BigInt(input.quantity), BigInt(held.quantity)),
          },
          ...(input.damaged
            ? [
                {
                  locationId: input.locationId,
                  variantId: input.variantId,
                  type: 'DAMAGE' as const,
                  quantity: -input.quantity,
                  referenceType: 'MANUAL' as const,
                  referenceId: swapId,
                  reason: shared.reason,
                },
              ]
            : []),
          { ...shared, variantId: input.toVariantId, quantity: -input.quantity },
        ],
        ctx,
        { action: 'gifts.swap', entityType: 'scan_session', entityId: input.sessionId },
      );
    },

    /**
     * Trusted call for the online store (ADR-024): pieces free to sell (on hand less held) per
     * variant, summed over the given locations. A variant with none is absent.
     */
    async freeQuantities(
      q: Queryable,
      variantIds: string[],
      locationIds: string[],
    ): Promise<Map<string, number>> {
      if (variantIds.length === 0 || locationIds.length === 0) return new Map();
      const rows = await q.inventoryBalance.findMany({
        where: { variantId: { in: variantIds }, locationId: { in: locationIds } },
        select: { variantId: true, quantity: true, reservedQuantity: true },
      });
      const free = new Map<string, number>();
      for (const r of rows) {
        const n = Math.max(0, r.quantity - r.reservedQuantity);
        free.set(r.variantId, (free.get(r.variantId) ?? 0) + n);
      }
      return free;
    },

    /**
     * Trusted call for the till (ADR-026): every variant with pieces free at one location, and
     * how many — what the till may sell while it has no internet.
     */
    async freeAt(q: Queryable, locationId: string): Promise<Map<string, number>> {
      const rows = await q.inventoryBalance.findMany({
        where: { locationId, quantity: { gt: 0 } },
        select: { variantId: true, quantity: true, reservedQuantity: true },
      });
      return new Map(
        rows
          .filter((r) => r.quantity > r.reservedQuantity)
          .map((r) => [r.variantId, r.quantity - r.reservedQuantity]),
      );
    },

    /**
     * Trusted call for price labels (ADR-028): what came into a location since a moment (bought,
     * moved in, or counted as opening stock) — pieces that carry no price label yet.
     */
    async arrivalsSince(
      q: Queryable,
      locationId: string,
      since: Date,
    ): Promise<{ variantId: string; quantity: number; createdAt: Date }[]> {
      return q.inventoryMovement.findMany({
        where: {
          locationId,
          createdAt: { gt: since },
          type: { in: ['OPENING', 'PURCHASE', 'TRANSFER_IN'] },
        },
        select: { variantId: true, quantity: true, createdAt: true },
      });
    },

    /**
     * Trusted call for online orders (ADR-024): holds an order's pieces, each from the first of
     * `locationIds` that has it free, then the next. Runs in the caller's transaction, all or
     * nothing: not enough anywhere throws INSUFFICIENT_AVAILABLE_STOCK.
     */
    async holdOrder(
      tx: Tx,
      input: {
        orderId: string;
        lines: { variantId: string; quantity: number }[];
        locationIds: string[];
      },
      actorId: string,
    ): Promise<OrderHold[]> {
      const locations = await deps.locations.locationsByIds(tx, input.locationIds);
      const usable = input.locationIds.filter((id) => {
        const l = locations.find((x) => x.id === id);
        return l && l.isActive && areReservationsAllowed(l.kind);
      });
      const wanted = new Map<string, number>();
      for (const l of input.lines) {
        wanted.set(l.variantId, (wanted.get(l.variantId) ?? 0) + l.quantity);
      }
      const rows = await tx.inventoryBalance.findMany({
        where: { variantId: { in: [...wanted.keys()] }, locationId: { in: usable } },
        select: { variantId: true, locationId: true, quantity: true, reservedQuantity: true },
      });
      const freeAt = (variantId: string, locationId: string) => {
        const r = rows.find((x) => x.variantId === variantId && x.locationId === locationId);
        return r ? Math.max(0, r.quantity - r.reservedQuantity) : 0;
      };

      const plan: OrderHold[] = [];
      for (const [variantId, quantity] of wanted) {
        let left = quantity;
        for (const locationId of usable) {
          const take = Math.min(left, freeAt(variantId, locationId));
          if (take > 0) plan.push({ variantId, locationId, quantity: take });
          left -= take;
          if (left === 0) break;
        }
        if (left > 0) {
          const free = usable.reduce((n, id) => n + freeAt(variantId, id), 0);
          throw new InsufficientAvailableStockError({
            variantId,
            locationId: usable[0] ?? input.locationIds[0] ?? '',
            requested: quantity,
            quantity: free,
            reserved: 0,
            available: free,
          });
        }
      }

      // The lock order of the ledger: (location, variant) ascending. changeReserved checks again
      // under the lock, so a piece sold meanwhile still refuses the order.
      plan.sort((a, b) =>
        a.locationId === b.locationId
          ? a.variantId.localeCompare(b.variantId)
          : a.locationId.localeCompare(b.locationId),
      );
      for (const h of plan) {
        await changeReserved(tx, h, h.quantity);
        await tx.reservation.create({
          data: { ...h, orderId: input.orderId, createdById: actorId },
        });
      }
      await writeAudit(tx, {
        actorId,
        action: 'inventory.reserve',
        entityType: 'online_order',
        entityId: input.orderId,
        after: plan,
      });
      return plan;
    },

    /** Trusted call for online orders: lets go of everything an order holds (a cancellation). */
    async releaseOrder(tx: Tx, orderId: string, actorId: string): Promise<void> {
      const holds = await activeHolds(tx, [orderId]);
      for (const h of holds) await changeReserved(tx, h, -h.quantity);
      if (holds.length === 0) return;
      await tx.reservation.updateMany({
        where: { orderId, status: 'ACTIVE' },
        data: { status: 'RELEASED', releasedAt: new Date() },
      });
      await writeAudit(tx, {
        actorId,
        action: 'inventory.release',
        entityType: 'online_order',
        entityId: orderId,
        before: holds,
      });
    },

    /**
     * Trusted call for online orders: the held pieces leave as a SALE, each from where it was
     * held, in the same transaction as the till receipt `saleId`. The holds are consumed.
     */
    async sellOrder(
      tx: Tx,
      input: { orderId: string; saleId: string; note: string },
      actorId: string,
    ): Promise<MovementView[]> {
      const holds = await activeHolds(tx, [input.orderId]);
      for (const h of holds) await changeReserved(tx, h, -h.quantity);
      await tx.reservation.updateMany({
        where: { orderId: input.orderId, status: 'ACTIVE' },
        data: { status: 'CONSUMED', releasedAt: new Date() },
      });
      const result = await applyMovements(
        tx,
        deps,
        holds.map((h) => ({
          variantId: h.variantId,
          locationId: h.locationId,
          type: 'SALE' as const,
          quantity: -h.quantity,
          referenceType: 'SALES_ORDER' as const,
          referenceId: input.saleId,
          note: input.note,
        })),
        { userId: actorId },
        { action: 'retail.sale', entityType: 'pos_sale', entityId: input.saleId },
      );
      return result.movements;
    },

    /** Trusted call for online orders: what each order holds now, and where. */
    async orderHolds(q: Queryable, orderIds: string[]) {
      return activeHolds(q, orderIds);
    },

    /** Stock differences put right by hand in a period (ADR-031), for the usage report. */
    async countCorrections(q: Queryable, from: Date, to: Date): Promise<number> {
      return q.inventoryMovement.count({
        where: {
          type: 'ADJUSTMENT',
          reasonCode: 'COUNT_DIFFERENCE',
          reversesId: null,
          createdAt: { gte: from, lt: to },
        },
      });
    },

    /**
     * ADR-046: pieces in stock at 1 $ or about: received «at any cost for now» and never put right.
     * Nothing the shop sells costs so little; until then every sale of one shows a false profit.
     */
    async provisionalCosts(ctx: ActorContext): Promise<{ name: string; pieces: number }[]> {
      assertPermission(ctx, PERMISSIONS.inventory.costView);
      const rows = await db.$queryRaw<{ variant_id: string; quantity: number }[]>`
        SELECT variant_id, sum(quantity)::int AS quantity FROM inventory_balances
        WHERE quantity > 0 AND value_base_amount <= ${PROVISIONAL_COST} * quantity
        GROUP BY variant_id`;
      const variants = await deps.catalogue.variantsByIds(
        db,
        rows.map((r) => r.variant_id),
      );
      const nameOf = new Map(variants.map((v) => [v.id, v.product.nameAr]));
      const pieces = new Map<string, number>();
      for (const r of rows) {
        const name = nameOf.get(r.variant_id) ?? '';
        pieces.set(name, (pieces.get(name) ?? 0) + r.quantity);
      }
      return [...pieces]
        .map(([name, n]) => ({ name, pieces: n }))
        .sort((a, b) => b.pieces - a.pieces);
    },

    /** Trusted call for accounting's books check: total stock value per location, USD cents. */
    async valueByLocation(
      q: Queryable,
    ): Promise<{ locationId: string; valueBaseAmount: bigint }[]> {
      const rows = await q.inventoryBalance.groupBy({
        by: ['locationId'],
        _sum: { valueBaseAmount: true },
      });
      return rows.map((r) => ({
        locationId: r.locationId,
        valueBaseAmount: r._sum.valueBaseAmount ?? 0n,
      }));
    },

    /**
     * Stock on hand per location and product: pieces, and value in USD for those allowed to see
     * cost. Products come from the catalogue through its service, never its tables.
     */
    async stockSummary(ctx: ActorContext): Promise<StockSummaryRow[]> {
      assertPermission(ctx, PERMISSIONS.inventory.view);
      const mine = await deps.locations.branchLocationIds(db, ctx);
      const balances = await db.inventoryBalance.findMany({
        where: { quantity: { gt: 0 }, ...(mine ? { locationId: { in: mine } } : {}) },
        select: { variantId: true, locationId: true, quantity: true, valueBaseAmount: true },
      });
      const variants = await deps.catalogue.variantsByIds(db, [
        ...new Set(balances.map((b) => b.variantId)),
      ]);
      const productOf = new Map(variants.map((v) => [v.id, v.product]));
      const rows = new Map<string, StockSummaryRow>();
      for (const b of balances) {
        const product = productOf.get(b.variantId);
        if (!product) continue;
        const key = `${b.locationId}:${product.id}`;
        const row = rows.get(key) ?? {
          locationId: b.locationId,
          productId: product.id,
          productCode: product.code,
          // The category and the design: "ثوب · سعودية · ملكي · … · أبيض" (ADR-011).
          productNameAr: product.title ? `${product.nameAr} · ${product.title}` : product.nameAr,
          variants: 0,
          quantity: 0,
          valueBaseAmount: 0n,
        };
        row.variants += 1;
        row.quantity += b.quantity;
        row.valueBaseAmount = (row.valueBaseAmount ?? 0n) + b.valueBaseAmount;
        rows.set(key, row);
      }
      const result = [...rows.values()].sort((a, b) => a.productCode.localeCompare(b.productCode));
      return canSeeCost(ctx) ? result : result.map((r) => ({ ...r, valueBaseAmount: null }));
    },

    /** Movements with their item, newest first — the history screen. Cursor: beforeSeq. */
    async getMovementHistory(
      input: MovementsQuery,
      ctx: ActorContext,
    ): Promise<
      { movement: MovementView; variant: VariantView | null; undoneById: string | null }[]
    > {
      const movements = await readMovements(input, ctx);
      const variants = await deps.catalogue.variantsByIds(db, [
        ...new Set(movements.map((m) => m.variantId)),
      ]);
      const byId = new Map(variants.map((v) => [v.id, v]));
      const undos = await db.inventoryMovement.findMany({
        where: { reversesId: { in: movements.map((m) => m.id) } },
        select: { id: true, reversesId: true },
      });
      const undoneBy = new Map(undos.map((u) => [u.reversesId!, u.id]));
      return movements.map((movement) => ({
        movement,
        variant: byId.get(movement.variantId) ?? null,
        undoneById: undoneBy.get(movement.id) ?? null,
      }));
    },

    /** Scanner lookup: internal barcode → external barcode → SKU. Never guesses. */
    async resolveBarcode(code: string, ctx: ActorContext): Promise<VariantView> {
      assertPermission(ctx, PERMISSIONS.inventory.view);
      return deps.catalogue.lookupBarcode(db, code);
    },

    /** For the nightly integrity job and the tests. Empty arrays mean the ledger is consistent. */
    async verifyLedger() {
      return repo.findLedgerDrift(db);
    },
  };
}

export type InventoryService = ReturnType<typeof createInventoryService>;

export interface StockSummaryRow {
  locationId: string;
  productId: string;
  productCode: string;
  productNameAr: string;
  /** Variants of this product with stock at this location. */
  variants: number;
  quantity: number;
  /** USD cents; null when the actor cannot see cost. */
  valueBaseAmount: bigint | null;
}

function toReservationView(r: {
  id: string;
  variantId: string;
  locationId: string;
  orderId: string;
  quantity: number;
  status: string;
  expiresAt: Date | null;
}): ReservationView {
  return {
    id: r.id,
    variantId: r.variantId,
    locationId: r.locationId,
    orderId: r.orderId,
    quantity: r.quantity,
    status: r.status,
    expiresAt: r.expiresAt,
  };
}
