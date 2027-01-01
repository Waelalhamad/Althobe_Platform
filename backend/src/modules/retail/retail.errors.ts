import { DomainError } from '../../shared/errors.js';

// Error codes are a public contract (docs/api.md). Adding is fine; renaming is breaking.

export class NotAStoreError extends DomainError {
  constructor(locationId: string) {
    super('LOCATION_NOT_A_STORE', 'The point of sale runs only at a store', { locationId });
  }
}

export class ShiftAlreadyOpenError extends DomainError {
  constructor(shiftId: string) {
    super('SHIFT_ALREADY_OPEN', 'This store already has an open shift', { shiftId });
  }
}

export class ShiftNotOpenError extends DomainError {
  constructor(shiftId: string) {
    super('SHIFT_NOT_OPEN', 'The shift is not open', { shiftId });
  }
}

export class NoRetailPriceError extends DomainError {
  constructor(variantIds: string[]) {
    super('NO_RETAIL_PRICE', 'These pieces have no retail price in SYP yet', { variantIds });
  }
}

export class PaymentTooLowError extends DomainError {
  constructor(total: bigint, paid: bigint) {
    super('PAYMENT_TOO_LOW', 'What was paid does not cover the total', { total, paid });
  }
}

/** Far more than any customer hands over: a barcode scanned into the amount (2026-12-27). */
export class PaymentTooHighError extends DomainError {
  constructor(total: bigint, paid: bigint) {
    super('PAYMENT_TOO_HIGH', 'What was paid is far more than the total', { total, paid });
  }
}

export class RefundTooLargeError extends DomainError {
  constructor(lineNo: number, remaining: number) {
    super('REFUND_EXCEEDS_SALE', 'More pieces than are left to refund on this line', {
      lineNo,
      remaining,
    });
  }
}

export class RateNotSetError extends DomainError {
  constructor(currency: string) {
    super('RATE_NOT_SET', 'No exchange rate is set for this currency', { currency });
  }
}

export class NotRefundableError extends DomainError {
  constructor(saleId: string) {
    super('NOT_REFUNDABLE', 'Only a sale can be refunded', { saleId });
  }
}

export class NoOpenShiftError extends DomainError {
  constructor(locationId: string) {
    super('NO_OPEN_SHIFT', 'The store has no open shift to take the payment', { locationId });
  }
}

/** ADR-026: an offline sale paid at a rate far from today's (more than a quarter off). */
export class OfflineRateError extends DomainError {
  constructor(currency: string, rate: string, today: string) {
    super('OFFLINE_RATE_OFF', `The till's ${currency} rate ${rate} is far from today's ${today}`, {
      currency,
      rate,
      today,
    });
  }
}

/** ADR-032: closing asks for a count of every currency the drawer should hold. */
export class CountMissingError extends DomainError {
  constructor(currencies: string[]) {
    super('COUNT_MISSING', 'Count every currency the drawer should hold', { currencies });
  }
}

/** ADR-032: the count is far from what the drawer should hold, and nobody said why. */
export class CountUnexplainedError extends DomainError {
  constructor(differences: { currency: string; expected: bigint; counted: bigint }[]) {
    super('COUNT_UNEXPLAINED', 'The count is far from what the drawer should hold: say why', {
      differences,
    });
  }
}

/** ADR-032: past the days a cashier may exchange within; a manager still may. */
export class ExchangePeriodOverError extends DomainError {
  constructor(saleId: string, days: number) {
    super('EXCHANGE_PERIOD_OVER', 'Too long since the sale for an exchange', { saleId, days });
  }
}

/** ADR-034: the drawer starts with other money than the last count, and nobody said why. */
export class OpeningUnexplainedError extends DomainError {
  constructor(differences: { currency: string; lastCount: bigint; opening: bigint }[]) {
    super('OPENING_UNEXPLAINED', 'The opening differs from the last count: say why', {
      differences,
    });
  }
}

/** ADR-034: only a closed shift has a count to put right. */
export class ShiftNotClosedError extends DomainError {
  constructor(shiftId: string) {
    super('SHIFT_NOT_CLOSED', 'The shift is still open', { shiftId });
  }
}

/** ADR-034: the amounts given are the ones already recorded. */
export class NothingToCorrectError extends DomainError {
  constructor(shiftId: string) {
    super('NOTHING_TO_CORRECT', 'These are the amounts already recorded', { shiftId });
  }
}

/** ADR-036: this sale was paid in pounds, or in more than one way: pounds go back. */
export class NotSameWayError extends DomainError {
  constructor(saleId: string) {
    super('REFUND_WAY_NOT_POSSIBLE', 'This sale can only be paid back in pounds', { saleId });
  }
}

/** ADR-036: no wallet is set, or it is switched off. */
export class WalletOffError extends DomainError {
  constructor() {
    super('WALLET_OFF', 'Sham Cash is not switched on');
  }
}

/** ADR-047: more than the drawer should hold: a wrong number, or money in that was never recorded. */
export class DrawerShortError extends DomainError {
  constructor(currency: string, left: bigint, wanted: bigint) {
    super('DRAWER_SHORT', 'The drawer does not hold that much', { currency, left, wanted });
  }
}

/** ADR-045: more than the wallet holds; whatever else is in it was never recorded. */
export class WalletShortError extends DomainError {
  constructor(currency: string, left: bigint, wanted: bigint) {
    super('WALLET_SHORT', 'The wallet does not hold that much', { currency, left, wanted });
  }
}

/** ADR-037: a price of its own is for selling for more; less is a discount, a manager's. */
export class PriceBelowListError extends DomainError {
  constructor(variantId: string, listPrice: bigint) {
    super('PRICE_BELOW_LIST', 'Less than its price is a discount', { variantId, listPrice });
  }
}

/** ADR-037: more than ten times its price is a typing mistake. */
export class PriceTooHighError extends DomainError {
  constructor(variantId: string, listPrice: bigint) {
    super('PRICE_TOO_HIGH', 'Far more than its price', { variantId, listPrice });
  }
}

/** ADR-038: the till showed another amount to owe: a price or the rate moved meanwhile. */
export class AccountAmountChangedError extends DomainError {
  constructor(shown: bigint, right: bigint) {
    super('ACCOUNT_AMOUNT_CHANGED', 'What is left to owe is not what the till showed', {
      shown,
      right,
    });
  }
}

/** ADR-041: cancelling is for a whole sale made by mistake; what a customer brought back is not. */
export class SaleNotCancellableError extends DomainError {
  constructor(
    saleId: string,
    reason: 'NOT_A_SALE' | 'ALREADY_CANCELLED' | 'HAS_RETURNS' | 'EXCHANGE',
  ) {
    super('SALE_NOT_CANCELLABLE', 'This receipt cannot be cancelled', { saleId, reason });
  }
}
