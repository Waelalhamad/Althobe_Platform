import type { LocationKind, MovementType } from '@prisma/client';

// docs/inventory.md → "Movement policy by location kind". The single place this rule lives.
// The store also receives straight from a supplier (owner, 2026-12-07): some goods go on sale
// before they ever reach a warehouse. The store holds pieces for online orders too (ADR-024), and
// the till sells only what is not held.

const ALL_MOVEMENTS: readonly MovementType[] = [
  'OPENING',
  'PURCHASE',
  'SALE',
  'RETURN',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT',
  'DAMAGE',
  'STOCKTAKE',
  'RECEIPT_CORRECTION',
  'GIFT',
  'COST_ADJUSTMENT',
];

const ALLOWED_MOVEMENTS: Record<LocationKind, ReadonlySet<MovementType>> = {
  WAREHOUSE: new Set(ALL_MOVEMENTS),
  STORE: new Set(ALL_MOVEMENTS),
  // The road between branches (F-04): shipments pass through it, and what never arrives is
  // lost from it. Nothing else happens there.
  TRANSIT: new Set(['TRANSFER_OUT', 'TRANSFER_IN', 'SHIPPING_LOSS']),
};

const RESERVATIONS_ALLOWED: ReadonlySet<LocationKind> = new Set(['WAREHOUSE', 'STORE']);

export function isMovementAllowed(kind: LocationKind, type: MovementType): boolean {
  return ALLOWED_MOVEMENTS[kind].has(type);
}

export function areReservationsAllowed(kind: LocationKind): boolean {
  return RESERVATIONS_ALLOWED.has(kind);
}
