import { DomainError } from '../shared/errors.js';

// docs/api.md → status codes. A business rule saying "no" is 422, not 400: the request was
// well-formed; the business refused it.
const STATUS_BY_CODE: Record<string, number> = {
  VALIDATION_FAILED: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  NOT_AUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  PERMISSION_DENIED: 403,
  IDEMPOTENCY_KEY_REUSED: 409,
  PRODUCT_CODE_TAKEN: 409,
  EMAIL_TAKEN: 409,
  BARCODE_TAKEN: 409,
  OPTION_GROUP_TAKEN: 409,
  OPTION_VALUE_TAKEN: 409,
  OPTION_CODE_TAKEN: 409,
  OPTION_IN_USE: 409,
  OPTION_BUILT_IN: 409,
  CATEGORY_CODE_TAKEN: 409,
  HAS_STOCK: 409,
  PHOTOS_DISABLED: 503,
  IMAGE_TOO_LARGE: 413,
  SCAN_SESSION_NOT_OPEN: 409,
  STOCKTAKE_INVALID_STATE: 409,
  OPENING_ALREADY_RECORDED: 409,
  PERIOD_CLOSED: 409,
  PERIOD_NOT_CLOSABLE: 409,
  ENTRY_NOT_REVERSIBLE: 409,
  SHIFT_ALREADY_OPEN: 409,
  ORDER_STATE_INVALID: 409,
  OUT_OF_STOCK: 409,
  SHIFT_NOT_OPEN: 409,
  COUNT_MISSING: 400,
  SHIFT_NOT_CLOSED: 409,
  PAYROLL_PERIOD_TAKEN: 409,
  PAYROLL_NOT_DRAFT: 409,
  PAYROLL_NOT_APPROVED: 409,
  PAYROLL_HAS_PAYMENTS: 409,
  EMPLOYEE_CURRENCY_LOCKED: 409,
  PARTY_CURRENCY_LOCKED: 409,
  STOCKTAKE_STALE: 409,
  RECEIPT_NEEDS_SOURCE: 409,
  ADJUSTMENT_NOT_PENDING: 409,
  MISSING_PIECE_ANSWERED: 409,
  MEMBER_PHONE_TAKEN: 409,
  CV_TOO_LARGE: 413,
  PHOTO_TOO_LARGE: 413,
  JOB_SLUG_TAKEN: 409,
  SHELF_TAKEN: 409,
  RECEIPT_COST_ADJUSTED: 409,
  SHELF_NOT_EMPTY: 409,
  JOB_NOT_OPEN: 409,
};

export function statusFor(error: DomainError): number {
  return STATUS_BY_CODE[error.code] ?? (error.code.endsWith('_NOT_FOUND') ? 404 : 422);
}

export function errorBody(error: DomainError) {
  return { error: { code: error.code, message: error.message, details: error.details } };
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}
