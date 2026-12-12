import { DomainError } from '../../shared/errors.js';

// Error codes are a public contract (docs/api.md). Adding is fine; renaming is breaking.

/** Some pieces are no longer free: sold or held meanwhile. */
export class OutOfStockError extends DomainError {
  constructor(variantIds: string[]) {
    super('OUT_OF_STOCK', 'Some pieces are no longer available', { variantIds });
  }
}

/** A piece the store does not sell (hidden, no price, or unknown). */
export class PieceNotSoldError extends DomainError {
  constructor(variantIds: string[]) {
    super('PIECE_NOT_SOLD', 'The store does not sell some of these pieces', { variantIds });
  }
}

export class ZoneNotServedError extends DomainError {
  constructor(zone: string) {
    super('ZONE_NOT_SERVED', 'The store does not deliver to this governorate', { zone });
  }
}

export class PickupNotOfferedError extends DomainError {
  constructor() {
    super('PICKUP_NOT_OFFERED', 'Collecting at the branch is not offered now');
  }
}

export class OrderStateError extends DomainError {
  constructor(orderId: string, status: string, action: string) {
    super('ORDER_STATE_INVALID', 'The order is not in a state that allows this', {
      orderId,
      status,
      action,
    });
  }
}
