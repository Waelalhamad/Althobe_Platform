import { DomainError } from '../../shared/errors.js';

// Error codes are a public contract (docs/api.md). Adding is fine; renaming is breaking.

export class PartyNotUsableError extends DomainError {
  constructor(
    partyId: string,
    reason: 'INACTIVE' | 'NOT_SUPPLIER' | 'NOT_CUSTOMER' | 'OTHER_CURRENCY',
  ) {
    super('PARTY_NOT_USABLE', 'This supplier or customer cannot be used here', {
      partyId,
      reason,
    });
  }
}

export class PartyCurrencyMismatchError extends DomainError {
  constructor(partyId: string, partyCurrency: string, found: string[]) {
    super('PARTY_CURRENCY_MISMATCH', "The goods' cost is not in this party's currency", {
      partyId,
      partyCurrency,
      found,
    });
  }
}

export class PartyCurrencyLockedError extends DomainError {
  constructor(partyId: string) {
    super('PARTY_CURRENCY_LOCKED', 'The currency cannot change once there are movements', {
      partyId,
    });
  }
}

export class WrongSessionKindError extends DomainError {
  constructor(sessionId: string, kind: string, expected: string) {
    super('WRONG_SESSION_KIND', 'This scan session is of another kind', {
      sessionId,
      kind,
      expected,
    });
  }
}

export class CashMustCoverGoodsError extends DomainError {
  constructor() {
    super(
      'CASH_MUST_COVER_GOODS',
      'Without a supplier, goods paid in cash are paid in full; name the supplier to owe the rest',
    );
  }
}

export class UnassignedTooSmallError extends DomainError {
  constructor(left: bigint, wanted: bigint) {
    super('UNASSIGNED_EXCEEDED', 'More than what is left without a name', { left, wanted });
  }
}

/** Only a confirmed receipt with no supplier, or one counted as opening stock, is claimed. */
export class ReceiptHasSourceError extends DomainError {
  constructor(sessionId: string, source: string | null) {
    super('RECEIPT_HAS_SOURCE', 'This receipt is not one without a supplier', {
      sessionId,
      source,
    });
  }
}

/** ADR-030: a receipt is moved from the supplier it is written on, to another. */
export class ReceiptNotOfPartyError extends DomainError {
  constructor(sessionId: string, partyId: string) {
    super('RECEIPT_NOT_OF_PARTY', 'This receipt is not on that supplier', { sessionId, partyId });
  }
}

/** ADR-040: only a payment or a collection is undone here, and once. */
export class PaymentNotUndoableError extends DomainError {
  constructor(entryId: string) {
    super('PAYMENT_NOT_UNDOABLE', 'Not a payment, or already undone', { entryId });
  }
}

/** ADR-040: the balance moved since the statement that was agreed on was drawn. */
export class StatementChangedError extends DomainError {
  constructor(shown: bigint, right: bigint) {
    super('STATEMENT_CHANGED', 'The balance is not what the statement showed', { shown, right });
  }
}
