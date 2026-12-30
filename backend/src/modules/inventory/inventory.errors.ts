import type { LocationKind, MovementType } from '@prisma/client';
import { DomainError } from '../../shared/errors.js';

/**
 * Developer report F-02: a received line can be taken back at its own cost only while that much
 * of it is still there and the stock left keeps a value (it was not sold or moved at a mix).
 */
export class ReceiptCorrectionNotPossibleError extends DomainError {
  constructor(details: Record<string, unknown>) {
    super(
      'RECEIPT_CORRECTION_NOT_POSSIBLE',
      'That much of the received line is no longer there to take back at its cost',
      details,
    );
  }
}

/** A receipt's cost put right while some of its pieces are on the road between branches. */
export class ReceiptCostOnTheRoadError extends DomainError {
  constructor(details: Record<string, unknown>) {
    super(
      'RECEIPT_COST_ON_THE_ROAD',
      'Some of these pieces are on the road: confirm the shipment first',
      details,
    );
  }
}

/** A receipt's cost put right after the pieces' own cost was (ADR-029): it would count twice. */
export class ReceiptCostAdjustedError extends DomainError {
  constructor(variantId: string) {
    super(
      'RECEIPT_COST_ADJUSTED',
      'The cost of these pieces was adjusted after the receipt: adjust it again there',
      { variantId },
    );
  }
}

/** «تراجع» refused: the stock it would take back is no longer there at that value. */
export class MovementUndoNotPossibleError extends DomainError {
  constructor(details: Record<string, unknown>) {
    super('MOVEMENT_UNDO_NOT_POSSIBLE', 'This movement can no longer be undone exactly', details);
  }
}

/** Only a manual adjustment or damage write-off, not yet undone and not itself an undo. */
export class MovementNotUndoableError extends DomainError {
  constructor(id: string, why: 'KIND' | 'IS_UNDO' | 'ALREADY_UNDONE' | 'SWAPPED') {
    super('MOVEMENT_NOT_UNDOABLE', 'This movement cannot be undone', { id, why });
  }
}

/** ADR-043: more pieces brought back than this gift still has with whoever received it. */
export class NotInGiftError extends DomainError {
  constructor(details: { variantId: string; requested: number; held: number }) {
    super('NOT_IN_GIFT', 'The gift does not hold that many of this piece', details);
  }
}

export class AdjustmentRequestStateError extends DomainError {
  constructor(id: string, status: string) {
    super('ADJUSTMENT_NOT_PENDING', 'This adjustment was already decided', { id, status });
  }
}

/** ADR-034: this missing piece was already answered. */
export class MissingPieceAnsweredError extends DomainError {
  constructor(id: string) {
    super('MISSING_PIECE_ANSWERED', 'This missing piece was already answered', { id });
  }
}

export class SelfApprovalError extends DomainError {
  constructor(id: string) {
    super('SELF_APPROVAL', 'Someone other than the person who asked approves an adjustment', {
      id,
    });
  }
}

/** Developer report F-01: received goods always say where they came from. */
/** F-04: stock goes to the other branch as a shipment, never as an instant transfer. */
export class ShipmentRequiredError extends DomainError {
  constructor(details: Record<string, unknown>) {
    super('SHIPMENT_REQUIRED', 'Goods for another branch go as a shipment', details);
  }
}

/** F-04: only what was sent can arrive, and no more of it. */
export class ShipmentExcessError extends DomainError {
  constructor(shipmentId: string, variantIds: string[]) {
    super('SHIPMENT_EXCESS', 'More arrived than was sent, or something that was not sent', {
      shipmentId,
      variantIds,
    });
  }
}

export class ShipmentStateError extends DomainError {
  constructor(shipmentId: string, status: string) {
    super('SHIPMENT_NOT_IN_TRANSIT', 'This shipment was already received', {
      shipmentId,
      status,
    });
  }
}

export class GiftNeedsRecipientError extends DomainError {
  constructor(sessionId: string) {
    super('GIFT_NEEDS_RECIPIENT', 'Confirm a gift with who received it (POST /gifts/:id)', {
      sessionId,
    });
  }
}

export class ReceiptNeedsSourceError extends DomainError {
  constructor(sessionId: string) {
    super(
      'RECEIPT_NEEDS_SOURCE',
      'Confirm a receipt with where the goods came from (POST /parties/receipts/:id)',
      { sessionId },
    );
  }
}

export class InsufficientStockError extends DomainError {
  constructor(details: {
    variantId: string;
    locationId: string;
    requested: number;
    quantity: number;
  }) {
    super('INSUFFICIENT_STOCK', 'Not enough stock', details);
  }
}

export class InsufficientAvailableStockError extends DomainError {
  constructor(details: {
    variantId: string;
    locationId: string;
    requested: number;
    quantity: number;
    reserved: number;
    available: number;
  }) {
    super('INSUFFICIENT_AVAILABLE_STOCK', 'Not enough unreserved stock available', details);
  }
}

export class MovementNotAllowedAtLocationError extends DomainError {
  constructor(details: {
    locationId: string;
    kind: LocationKind;
    movement: MovementType | 'RESERVATION';
  }) {
    super(
      'MOVEMENT_NOT_ALLOWED_AT_LOCATION',
      'This movement is not allowed at this location',
      details,
    );
  }
}

export class LocationInactiveError extends DomainError {
  constructor(locationId: string) {
    super('LOCATION_INACTIVE', 'Location is inactive', { locationId });
  }
}

export class VariantInactiveError extends DomainError {
  constructor(variantId: string) {
    super('VARIANT_INACTIVE', 'Variant or its product is inactive', { variantId });
  }
}

export class ReservationNotFoundError extends DomainError {
  constructor(reservationId: string) {
    super('RESERVATION_NOT_FOUND', 'No active reservation with this id', { reservationId });
  }
}

export class ScanSessionNotOpenError extends DomainError {
  constructor(sessionId: string, status: string) {
    super('SCAN_SESSION_NOT_OPEN', 'The scan session is not open', { sessionId, status });
  }
}

export class EmptyScanSessionError extends DomainError {
  constructor(sessionId: string) {
    super('SCAN_SESSION_EMPTY', 'The scan session has no quantities to commit', { sessionId });
  }
}

export class MissingCostError extends DomainError {
  constructor(sessionId: string, variantIds: string[]) {
    super('SCAN_SESSION_MISSING_COST', 'Every received or opening line needs a unit cost', {
      sessionId,
      variantIds,
    });
  }
}

export class CostNotAllowedError extends DomainError {
  constructor(sessionId: string, kind: string) {
    super(
      'COST_NOT_ALLOWED',
      'Unit cost can only be set when receiving or counting opening stock',
      {
        sessionId,
        kind,
      },
    );
  }
}

export class OpeningAlreadyRecordedError extends DomainError {
  constructor(locationId: string, variantIds: string[]) {
    super(
      'OPENING_ALREADY_RECORDED',
      'Opening stock can be counted once per variant per location; use a stocktake to correct it',
      { locationId, variantIds },
    );
  }
}

export class StocktakeStaleError extends DomainError {
  constructor(stocktakeId: string, snapshotAt: Date) {
    super('STOCKTAKE_STALE', 'This count is more than three days old; cancel it and count again', {
      stocktakeId,
      snapshotAt,
    });
  }
}

export class StocktakeStateError extends DomainError {
  constructor(stocktakeId: string, status: string, expected: string[]) {
    super('STOCKTAKE_INVALID_STATE', 'The stocktake is not in the right state for this', {
      stocktakeId,
      status,
      expected,
    });
  }
}

export class UncountedLinesError extends DomainError {
  constructor(stocktakeId: string, variantIds: string[]) {
    super(
      'STOCKTAKE_UNCOUNTED_LINES',
      'Some lines were never counted; confirm them as zero or count them',
      {
        stocktakeId,
        variantIds,
      },
    );
  }
}

export class VariantNotInStocktakeError extends DomainError {
  constructor(stocktakeId: string, variantId: string) {
    super('STOCKTAKE_VARIANT_OUT_OF_SCOPE', 'This variant is not part of this partial stocktake', {
      stocktakeId,
      variantId,
    });
  }
}

export class SecondApproverRequiredError extends DomainError {
  constructor(stocktakeId: string) {
    super(
      'STOCKTAKE_SECOND_APPROVER_REQUIRED',
      'A stocktake must be applied by someone other than its creator',
      {
        stocktakeId,
      },
    );
  }
}
