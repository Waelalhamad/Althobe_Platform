import type { MovementType, ReferenceType } from '@prisma/client';
import type { Currency, UnitCost } from '../../shared/money.js';

export interface BalanceKey {
  variantId: string;
  locationId: string;
}

/** One requested change to the ledger. Built by service operations, applied by applyMovements. */
export interface MovementEntry extends BalanceKey {
  type: MovementType;
  /** Signed. Positive adds stock, negative removes it. Zero only for a COST_ADJUSTMENT. */
  quantity: number;
  referenceType: ReferenceType;
  referenceId?: string | null;
  transferId?: string | null;
  reason?: string | null;
  note?: string | null;
  /** ADJUSTMENT: the fixed reason (developer report F-03), which decides its account. */
  reasonCode?: AdjustmentReason | null;
  /**
   * Explicit cost for an inbound movement (without it, inbound stock enters at the current
   * average); and for a RECEIPT_CORRECTION either way: the received line's own cost.
   */
  unitCost?: UnitCost | null;
  /** TRANSFER_IN only: index of its TRANSFER_OUT in the same call. The value moves with the goods. */
  pairedWith?: number;
  /** An undo: the movement it undoes and exactly the value that leaves or returns with it. */
  undo?: { movementId: string; value: bigint };
  /** Inbound only (ADR-043): a gifted piece brought back, at exactly the value it left with. */
  returnedValue?: bigint;
  /**
   * COST_ADJUSTMENT only (ADR-029): `toUnitCost` puts every piece at the location at this cost
   * (USD cents); `by` moves the stock's value by this much, for a receipt corrected after it.
   */
  recost?: { toUnitCost: bigint } | { by: bigint };
  /** F-04: made by a shipment, the only thing that moves stock on the road between branches. */
  viaShipment?: boolean;
}

export interface BalanceView extends BalanceKey {
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  /** Total stock value, USD cents. Null when the actor cannot see costs. */
  valueBaseAmount: bigint | null;
  /** Moving weighted average unit cost, USD cents. Null when the actor cannot see costs. */
  averageCostBaseAmount: bigint | null;
}

export interface MovementView extends BalanceKey {
  id: string;
  seq: bigint;
  type: MovementType;
  quantity: number;
  balanceAfter: number;
  referenceType: ReferenceType;
  referenceId: string | null;
  transferId: string | null;
  reason: string | null;
  note: string | null;
  reasonCode: AdjustmentReason | null;
  unitCost: { amount: bigint; currency: Currency; rateToBase: string } | null;
  unitCostBaseAmount: bigint | null;
  valueBaseAmount: bigint | null;
  createdById: string;
  createdAt: Date;
  /** «تراجع»: the movement this one undoes. */
  reversesId: string | null;
}

export interface LedgerResult {
  movements: MovementView[];
  balances: BalanceView[];
}

/**
 * Why stock was adjusted by hand (developer report F-03). A received mistake is corrected on the
 * receipt (RECEIPT_CORRECTION), never here; a gift will get its own movement (F-06).
 */
export const ADJUSTMENT_REASONS = [
  'COUNT_DIFFERENCE',
  'DAMAGE',
  'SAMPLE',
  'INTERNAL_USE',
  'GIFT',
  // ADR-032: half of «بدّل الكود»; never chosen on an adjustment.
  'WRONG_CODE',
] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];
