# Retail Module

## Responsibility

The store's point of sale (ADR-014): shifts and the drawer per currency, sales, refunds,
receipts.

## Depends On

- `inventory`: `postRetailMovements`, so stock leaves (and comes back) in the sale's
  transaction.
- `catalogue`: `lookupBarcode` and `variantsByIds`, for the piece and its `retailSyp` price.
- `locations`: the store.
- `currency`: the owner's rates.
- `accounting`: `postRetailShift`, one journal entry when a shift closes; `postShiftCorrection`, one
  per currency when its count is put right (ADR-034).

## Used By

- the warehouse app, under «المتجر» (`/pos`)
- orders (ADR-024): `recordOrderSale` — a delivered online order becomes a cash receipt of the
  store's open shift

## Important Rules

- Prices, totals and change are SYP minor units. Payments keep their own currency and rate.
- A sale and a refund are idempotent per request key, and append-only (trigger). A correction
  is a refund: a new receipt.
- At most one open shift per store. A sale or a close locks the shift row, so they happen one
  at a time.
- Discounts and refunds need `retail.manage`. Closing another person's shift needs it too.
- A shift opens on the last count, or says why not. A closed count or an open opening is put right
  only through `correctCount` / `correctOpening` (`retail.correct`), which log every change.
- What vouchers move on the store boxes while a shift is open is in what its drawer should hold,
  without exception (ADR-045); a closed shift keeps it in `pos_shift_cash.moved`.
- What is paid by Sham Cash (`pos_payments.method`) never enters the drawer's count (ADR-036).
- Money rules live in `pos-money.ts` (and its mirrors in the app: `toSypMinor`, `dollars.ts`). No floats.

## Main Services

```
openShift  currentShift  getShift  listShifts  closeShift  correctCount  correctOpening
lookup  sell  refund  exchange  getSale  listSales
```

## Tests

- `pos-money.unit.test.ts`: currency values, discount spread, refund parts.
- `retail.int.test.ts`: mixed-currency sale and change, refusals, discount and idempotency,
  refund at cost, one shift per store, shift close posting and the books check.
