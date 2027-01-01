# API Conventions

Status: specification. No endpoints exist yet.

The API is the contract between `backend/` and the four apps. It is a public interface: once
an app ships against it, changing it breaks something someone is using.

## Shape

REST over HTTP, JSON only, versioned in the path.

```
/api/v1/<resource>
```

Resources are plural nouns. Actions that are not CRUD are sub-resources, not verbs in a path:

```
GET    /api/v1/inventory/balances?locationId=...
GET    /api/v1/inventory/movements?variantId=...
POST   /api/v1/inventory/transfers
POST   /api/v1/inventory/adjustments
POST   /api/v1/sales-orders/:id/confirm
POST   /api/v1/stocktakes/:id/apply
```

Not `/api/v1/doTransfer`, not `/api/v1/inventory?action=transfer`.

## Endpoints — Phase 2 (thin slice to the scanner) — implemented

All under `/api/v1`, in `backend/src/http/routes.ts`. Every route except login requires a session;
the service behind it checks the permission. Scan-session writes are idempotent by construction
(`scanId` per scan, session status for commit), so they do not take an `Idempotency-Key`; the direct
stock endpoints arriving in Phase 3 will require it.

| Method | Path | Permission |
| --- | --- | --- |
| `POST` | `/auth/login` · `/auth/logout` | — |
| `GET` | `/auth/me` | authenticated |
| `GET` | `/locations` | `inventory.view` |
| `PATCH` | `/locations/:id` (`nameAr`, `nameEn`; code and kind never change) | `admin.locations.write` |
| `GET` | `/rates` — `[{ currency: SYP \| LYD, rate (units per 1 USD) \| null, updatedAt }]` (ADR-012) | signed in |
| `PUT` | `/rates` — `{ currency, rate }` | `admin.rates.write` |
| `GET` / `POST` | `/categories` — `{ nameAr, code?, parentId?, groupIds? }` (ADR-011) | `products.read` / `products.write` |
| `PATCH` / `DELETE` | `/categories/:id` — name, code, `parentId`, `groupIds`, `isActive`, `move`; delete only without stock | `products.write` |
| `POST` | `/categories/:id/split` — `{ groupId, dryRun? }`: one option type becomes sub-categories (one per value used); products move without it, keeping id, SKU, barcode, prices, photos and stock. A sub-category of the same name is reused; a clashing design is refused (`SPLIT_CONFLICT`) | `products.write` |
| `POST` | `/categories/:id/products/generate` — `{ selections: [{ groupId, valueIds }], prices? }` (a type left out = «بدون»; sizes required) | `products.write` (+ `prices.write` with prices) |
| `GET` | `/products?categoryId=` · `/products/:id` (with its sizes) | `products.read` |
| `PATCH` / `DELETE` | `/products/:id` — `{ isActive }`; delete only without stock | `products.write` |
| `POST` | `/products/prices` — `{ productIds, retailUsd?, retailSyp?, retailLyd?, wholesale? }` (minor units of USD, SYP, LYD (3 decimals), USD as strings; `null` clears — ADR-012, ADR-027: the store charges `retailUsd` in pounds, rounded up to 100 ل.س, unless `retailSyp` is set) | `prices.write` |
| `GET` / `PUT` | `/rates/shop` / `{ rate, buyRate? }` (pounds per dollar the store prices at, ADR-028, and what it takes dollars at, ADR-048: at most `rate`, `null` the same; `own: false` while it follows the books' rate) | session / `admin.rates.write` |
| `GET` | `/pricing?locationId=` (each size in stock: price charged, price printed, `need`: NONE\|NEVER\|CHANGED\|ARRIVED\|NO_PRICE, how many labels) · `/pricing/rate-preview?locationId=&rate=` | `inventory.view` with `prices.write`, `retail.manage` or `inventory.receive` |
| `POST` | `/pricing/labels` — `{ locationId, labels: [{ variantId, price }] }` (printed at these prices) | `prices.write`, `retail.manage` or `inventory.receive` |
| `GET` | `/variants?q=&productId=&categoryId=` | `products.read` |
| `PATCH` / `DELETE` | `/variants/:id` — `{ isActive }`; delete only without stock | `products.write` |
| `POST` | `/variants/prices` — a size's own price, overriding the product's; `null` goes back | `prices.write` |
| `GET` | `/products/:id/photos` | `products.read` |
| `POST` | `/products/:id/photos` — `{ image, thumb, width, height }` (base64; body ≤ 5 MB) | `products.write` |
| `PATCH` | `/photos/:id` — `{ move: up/down/first }` | `products.write` |
| `DELETE` | `/photos/:id` | `products.write` |
| `GET` | `/photos/:id?size=thumb\|full` → 302 to a signed S3 link (ADR-010) | `products.read` |
| `GET` | `/option-groups` (types with their values) | `products.read` |
| `POST` | `/option-groups` · `/option-groups/:id/values` | `products.write` |
| `PATCH` | `/option-groups/:id` · `/option-values/:id` — rename, `isActive`, `move: up/down` | `products.write` |
| `DELETE` | `/option-groups/:id` · `/option-values/:id` — only while unused (`OPTION_IN_USE` names the categories); SIZE is `OPTION_BUILT_IN` | `products.write` |
| `GET` | `/barcodes/:code` | `inventory.view` |
| `GET` | `/inventory/balances?locationId=&q=` | `inventory.view` |
| `POST` | `/inventory/recode` — `{ fromVariantId, toVariantId, locationId, quantity, note? }`: pieces under a wrong code go to the right one with their value (ADR-032); Idempotency-Key | `inventory.adjust.approve` |
| `POST` | `/inventory/costs` — `{ batchId, reason, locationIds, items: [{ productId \| variantId, unitCost }] }` (USD cents per piece in stock there, ADR-029; at most 100 items, more in further calls with the same `batchId`) → `{ changed, pieces, difference }`; Idempotency-Key | `inventory.adjust.approve` and `inventory.cost.view` |
| `GET` / `POST` | `/inventory/missing-pieces?locationId=` (waiting ones, then those answered in the last two days) / `{ locationId, description, barcode? }`: a piece the cashier holds and the system does not have (ADR-034) | `inventory.receive` or `retail.sell` / `retail.sell` |
| `POST` | `/inventory/missing-pieces/:id/answer` — `{ answer }`, once (`MISSING_PIECE_ANSWERED` 409) | `inventory.receive` |
| `GET` | `/inventory/costs/log` · `/inventory/costs/log/:batchId` (each cost before and after) | `inventory.cost.view` |
| `GET` | `/inventory/shelves?locationId=` (a location's shelf list, ADR-025) | `inventory.view` |
| `POST` | `/inventory/shelves/generate` — `{ locationId, aisles, cabinets, shelves, slots? }` (numbers A-1-1…; existing codes kept) · `/inventory/shelves` — `{ locationId, code, label? }` (`SHELF_TAKEN` 409) | `admin.locations.write` |
| `PATCH` | `/inventory/shelves/:id` — `{ label?, isActive? }` (hiding a shelf with products: `SHELF_NOT_EMPTY` 409) | `admin.locations.write` |
| `GET` / `PUT` | `/inventory/placements?locationId=` / `{ locationId, productIds, shelfId \| null }` (which shelf each product is on) | `inventory.view` / `inventory.receive` or `inventory.transfer` |
| `GET` | `/inventory/movements?variantId=&locationId=` | `inventory.view` |
| `GET` | `/scan-sessions` (open sessions, to resume) | `inventory.view` |
| `GET` | `/scan-sessions/receipts` (the last 40 confirmed receipts, to print their labels) | `inventory.view` |
| `POST` | `/scan-sessions` | by kind: `OPENING`/`RECEIVE` → `inventory.receive`, `TRANSFER` → `.transfer`, `DAMAGE` → `.damage`, `SALE` → `.issue`, `RETURN` → `.return` |
| `GET` | `/scan-sessions/:id` | `inventory.view` |
| `POST` | `/scan-sessions/:id/scans` | same as the session kind |
| `PATCH` / `DELETE` | `/scan-sessions/:id/lines/:variantId` | same as the session kind |
| `POST` | `/scan-sessions/:id/commit` · `/cancel` | same as the session kind |

A variant (one size of a product) is returned with `options: [{ groupId, groupKey, group, valueId,
value }]` (the product's design, then the size, in type order), `title` (the values joined with
« · »), `size`, `prices: { retailSyp, retailLyd, wholesale }` (its own price, else the product's; each
`{ amount, currency }` in minor units of SYP, LYD and USD, or null — ADR-012), `ownPrices`, `photoId` (the product's
main photo) and `product: { id, code, nameAr (the category), title (the design), categoryId }`
(ADR-011). Until 2026-10-05 it had `fabric`, `colour`, `size` instead (ADR-008).

Labels are rendered in the browser (bwip-js), not by the API. Transfers and damage use the
scan-session endpoints above (`kind: TRANSFER` with `toLocationId`, `kind: DAMAGE` with `reason`).

## Endpoints — Phase 3 — implemented

| Method | Path | Permission |
| --- | --- | --- |
| `GET` | `/inventory/movements?variantId=&locationId=&beforeSeq=` (with item + who) | `inventory.view` |
| `GET` | `/inventory/summary` (per location and product; value hidden without cost view) | `inventory.view` |
| `POST` | `/inventory/adjustments` — **requires `Idempotency-Key`** | `inventory.adjust` |
| `GET` / `POST` | `/stocktakes` | `inventory.view` / `inventory.stocktake.count` |
| `GET` | `/stocktakes/:id` | `inventory.view` |
| `POST` | `/stocktakes/:id/start` · `/scans` · `/review` · `/cancel` | `inventory.stocktake.count` |
| `PATCH` | `/stocktakes/:id/lines/:variantId` (`countedQuantity`) | `inventory.stocktake.count` |
| `POST` | `/stocktakes/:id/apply` (a different user from the creator) | `inventory.stocktake.apply` |
| `POST` | `/auth/change-password` | authenticated |
| `GET` / `POST` | `/users` | `admin.users.write` |
| `PATCH` | `/users/:id` (`roles`, `isActive`, `nameAr`) | `admin.users.write` |
| `POST` | `/users/:id/reset-password` | `admin.users.write` |

## Endpoints — Accounting (ADR-013) — implemented

Amounts are strings: `amountBase` in USD cents (debit positive), `amountCurrency` in minor units of
`currency`. Every read posts pending stock movements first.

| Method | Path | Permission |
| --- | --- | --- |
| `GET` | `/accounting/accounts` | `accounting.view` |
| `POST` | `/accounting/accounts` — `{ parentId, nameAr, kind?: GENERAL \| CASH, currency?, branch? }` | `accounting.close` |
| `PATCH` | `/accounting/accounts/:id` — `{ nameAr?, isActive?, branch? }` | `accounting.close` |
| `GET` | `/accounting/accounts/:id/statement?from=&to=&branch=` | `accounting.view` |
| `GET` | `/accounting/boxes` (each cash box: balance in its currency, book value in USD) | `accounting.view` |
| `GET` | `/alerts` — what needs the owner: `{ key, kind, hide: FOREVER\|WEEK\|null, until, … }` (ADR-046) | `accounting.view` |
| `POST` | `/alerts/dismiss` — `{ key }`: for good or for a week, as its `hide` says; `ALERT_NOT_FOUND` | `accounting.post` |
| `GET` | `/accounting/entries?from=&to=&branch=&voucherType=` | `accounting.view` |
| `POST` | `/accounting/entries` — a voucher (`kind`: RECEIPT, PAYMENT, TRANSFER, EXCHANGE, JOURNAL) — **requires `Idempotency-Key`** | `accounting.post` |
| `GET` | `/accounting/entries/:id` | `accounting.view` |
| `POST` | `/accounting/entries/:id/reverse` — **requires `Idempotency-Key`** | `accounting.post` |
| `GET` | `/accounting/reports/trial-balance` · `/income` (`from`, `to`, `branch`) · `/balance-sheet` (`asOf`, `branch`) | `accounting.view` |
| `GET` | `/accounting/check` (stock accounts = stock value per location) | `accounting.view` |
| `GET` | `/accounting/periods` (next closable month, revaluation preview, closed months) | `accounting.view` |
| `POST` | `/accounting/periods/close` — `{ period: "2026-10" }` | `accounting.close` |

Errors: `PERIOD_CLOSED` (409), `PERIOD_NOT_CLOSABLE` (409), `ENTRY_NOT_REVERSIBLE` (409),
`ENTRY_NOT_BALANCED`, `ACCOUNT_NOT_USABLE`, `CURRENCY_MISMATCH`, `RATE_NOT_SET`, `DATE_IN_FUTURE`,
`AMOUNT_TOO_SMALL`, `ACCOUNT_IS_SYSTEM` (422). `PUT /rates` also takes `officialRate` (reference
only, nullable).

## Endpoints — Point of sale (ADR-014) — implemented

Amounts in SYP minor units, except payments (their own currency). Sales and refunds **require
`Idempotency-Key`**.

| Method | Path | Permission |
| --- | --- | --- |
| `GET` | `/retail/shifts/current?locationId=` (the open shift, or null) | `retail.sell` or `retail.correct` |
| `GET` | `/retail/shifts/last-count?locationId=` (what the drawer held when the last shift closed, as corrected since, or null) | `retail.sell` or `retail.correct` |
| `GET` / `POST` | `/retail/shifts?locationId=` / `{ locationId, opening: { SYP?, USD?, TRY? }, note? }`: an opening other than the last count needs the `note` (`OPENING_UNEXPLAINED`, ADR-034) | `retail.sell` (reading: or `retail.correct`) |
| `GET` | `/retail/shifts/:id` (drawer per currency: opening, takings, change, refunds, expected, counted; `wallet`: Sham Cash net per currency; `openingNote`, `corrections`) | `retail.sell` or `retail.correct` |
| `POST` | `/retail/shifts/:id/close` — `{ counted: { SYP?, USD?, TRY? }, note? }`: every currency the drawer should hold is counted (`COUNT_MISSING`), and more than 10 $ off, or 0 where there should be money, needs the `note` (`COUNT_UNEXPLAINED`, ADR-032, ADR-034) (another person's: `retail.manage`) | `retail.sell` |
| `POST` | `/retail/shifts/:id/expense` — `{ kind, currency: SYP\|USD, amount, reason }` out of the drawer (ADR-047); `DRAWER_SHORT`; Idempotency-Key | `retail.sell` (`OWNER`: `retail.manage`) |
| `POST` | `/retail/shifts/:id/withdraw-wallet` — `{ currency: SYP\|USD, amount, fee?, note? }`: out of the Sham Cash wallet, into the drawer (ADR-045); `WALLET_SHORT`; Idempotency-Key. A shift's `cash[].moved`, `moves` and `walletLeft`, and `moved` of the last count, are the vouchers on the store boxes | `retail.manage` |
| `POST` | `/retail/shifts/:id/correct-count` — `{ counted: { SYP?, USD?, TRY? }, reason }`: the right count of a closed shift (`SHIFT_NOT_CLOSED` 409); posts one entry per currency changed (ADR-034) | `retail.correct` |
| `POST` | `/retail/shifts/:id/correct-opening` — `{ opening: { SYP?, USD?, TRY? }, reason }`: the right opening of an open shift; nothing to post. Both: a currency left out stays, and the same amounts again are `NOTHING_TO_CORRECT` | `retail.correct` |
| `GET` | `/retail/lookup?barcode=&locationId=` (the piece, its SYP price or null, `priceUsd` for whoever pays in dollars, available) | `retail.sell` |
| `GET` / `PUT` | `/retail/wallet` — the shop's Sham Cash wallet, or null (ADR-036) / `{ address, ownerName, isActive? }`, the address 32 hexadecimal digits | `retail.sell` or `admin.wallet.write` / `admin.wallet.write` |
| `POST` | `/retail/sales` — `{ shiftId, lines: [{ variantId, quantity, price?: { currency, amount } }], discount?, payments: [{ method?, currency, amount }], changeUsd? }`; `changeUsd`: dollars given back from the drawer, the rest of the change in SYP (ADR-044); `method` is `CASH` (default) or `SHAM_CASH` (SYP or USD; `WALLET_OFF` 409); dollars settle the dollar prices (ADR-036); a line's `price` (SYP or USD) sells it for more (`PRICE_BELOW_LIST`, `PRICE_TOO_HIGH`, ADR-037) | `retail.sell` (discount: `retail.manage`) |
| `GET` | `/retail/sales?shiftId=`, `?receipt=2026/15`, or `?barcode=&locationId=` (a piece's last 20 sales there) · `/retail/sales/:id` | `retail.sell` |
| `GET` | `/retail/offline-pack?locationId=` — what the till keeps to sell without internet (ADR-026) and to find a piece by its look: `values`, and each piece's `options` as positions in it (ADR-033) | `retail.sell` |
| `POST` | `/retail/sales/:id/refund` — `{ shiftId, lines: [{ lineNo, quantity, damaged? }], reason, sameWay? }` (`damaged` of them are written off; `sameWay`: back in dollars or out of the wallet when the sale's `sameWay` allows it, else `REFUND_WAY_NOT_POSSIBLE`) | `retail.manage` |
| `POST` | `/retail/sales/:id/cancel` — `{ shiftId, reason }`: a sale made by mistake, whole (ADR-041); `SALE_NOT_CANCELLABLE`. `replaces: { saleId, reason }` on `POST /retail/sales` cancels one and makes the right one. Idempotency-Key | `retail.manage` (replacing in the open shift: `retail.sell`) |
| `POST` | `/retail/sales/:id/exchange` — `{ shiftId, lines: [{ lineNo, quantity, damaged? }], reason, items: [{ variantId, quantity }], paid? \| payments?, changeUsd? }` (the difference: `paid` in SYP, or as a sale is paid, ADR-044) → the new sale, its other half in `exchange` (ADR-032); Idempotency-Key | `retail.sell`; over 7 days (`EXCHANGE_PERIOD_OVER`): `retail.manage` |

Errors: `SHIFT_ALREADY_OPEN`, `SHIFT_NOT_OPEN` (409), `LOCATION_NOT_A_STORE`, `NO_RETAIL_PRICE`,
`PAYMENT_TOO_LOW`, `PAYMENT_TOO_HIGH` (over 1,000 $ of change), `REFUND_EXCEEDS_SALE`, `NOT_REFUNDABLE`, `RATE_NOT_SET` (422).

ADR-026: `POST /retail/sales` also takes `clientRef` (the till's id for the sale: sent again, the
same receipt) and `offline: { soldAt, prices: [{ variantId, unitPrice }], rates: { SYP, TRY? } }` for a
sale made without internet (cash only, with `clientRef`). `OFFLINE_RATE_OFF` (422): a rate more than a
quarter off today's.

## Endpoints — Payroll (ADR-015) — implemented

Amounts in minor units of the employee's currency. Advances, approving, paying and cancelling
**require `Idempotency-Key`**.

| Method | Path | Permission |
| --- | --- | --- |
| `GET` | `/payroll/employees?includeInactive=` (salary and advance balance only with `payroll.manage`) | `employees.read` or `payroll.manage` |
| `POST` / `PATCH` | `/payroll/employees` · `/payroll/employees/:id` — `{ nameAr, jobTitle?, phone?, branch, currency, salary, frequency, notes?, isActive? }` | `payroll.manage` |
| `GET` | `/payroll/employees/:id` (advances and pay history; audited) | `payroll.manage` |
| `POST` | `/payroll/employees/:id/advances` · `/repayments` — `{ boxId, amount, note? }` | `payroll.manage` |
| `GET` | `/payroll/summary` (advances and unpaid pay per currency, missing month, books check) | `payroll.manage` |
| `GET` / `POST` | `/payroll/runs` / `{ frequency: 'MONTHLY', period: '2026-09' }` or `{ frequency: 'WEEKLY', weekStart }` | `payroll.manage` |
| `GET` | `/payroll/runs/:id` | `payroll.manage` |
| `PATCH` / `DELETE` | `/payroll/runs/:id/lines/:lineId` — `{ salary?, bonus?, deduction?, deductionNote?, advanceDeduct? }` (drafts only) | `payroll.manage` |
| `POST` | `/payroll/runs/:id/approve` · `/cancel` · `/pay` — pay: `{ boxId, lineIds? }` | `payroll.manage` |

Errors: `PAYROLL_PERIOD_TAKEN`, `PAYROLL_NOT_DRAFT`, `PAYROLL_NOT_APPROVED`,
`PAYROLL_HAS_PAYMENTS`, `EMPLOYEE_CURRENCY_LOCKED` (409), `NO_EMPLOYEES`, `NOTHING_TO_PAY`,
`ADVANCE_EXCEEDS_BALANCE`, `PAY_BELOW_ZERO`, `CURRENCY_MISMATCH`, `RATE_NOT_SET` (422).

## Endpoints — Suppliers and customers (ADR-016) — implemented

Amounts in minor units of the party's currency. Settling and closing the unnamed balance
**require `Idempotency-Key`**.

| Method | Path | Permission |
| --- | --- | --- |
| `GET` | `/parties?kind=&includeInactive=` (balance only with `parties.read`) | `parties.read`, or picking: `inventory.receive` · `inventory.issue` · `retail.sell` |
| `GET` | `/parties/unsourced-receipts` — confirmed receipts with no supplier, or as opening stock | `parties.manage` |
| `POST` | `/parties/:id/claim-receipts` — `{ sessionIds, dryRun? }`: they were this supplier's; one bill each. What is still owed with no name is named, the rest moves from 3901 (`RECEIPT_HAS_SOURCE`, `PARTY_CURRENCY_MISMATCH`). Idempotency-Key | `parties.manage` |
| `GET` | `/parties/:id/receipts` — a supplier's receipts: pieces, goods, billed, difference from the right cost (ADR-030) | `parties.manage` |
| `POST` | `/parties/:id/recost-bills` — `{ reason, dryRun? }` (Idempotency-Key) | `parties.manage` |
| `POST` | `/parties/:id/move-receipts` — `{ toPartyId, sessionIds, reason }` (Idempotency-Key); `RECEIPT_NOT_OF_PARTY` | `parties.manage` |
| `POST` / `PATCH` | `/parties` · `/parties/:id` — `{ kind, nameAr, phone?, currency, branch, notes?, isActive? }` | `parties.manage` |
| `GET` | `/parties/:id` (statement with running balance) · `/parties/summary` (totals, unnamed balance) | `parties.read` |
| `POST` | `/parties/:id/settle` — `{ boxId? \| byOwner? \| wallet? (SYP, USD: Sham Cash, ADR-042), amount, paidOn?, note? }` (box currency) | `parties.manage` |
| `GET` | `/parties/:id/statement?from=&to=` — a statement to send (ADR-040); no `from`: since the last confirmation | `parties.read` |
| `POST` | `/parties/:id/confirmations` — `{ through, balance, note? }`; `STATEMENT_CHANGED`. Idempotency-Key | `parties.manage` |
| `POST` | `/parties/:id/payments/:entryId/undo` — `{ reason }`; `PAYMENT_NOT_UNDOABLE`. Idempotency-Key | `parties.manage` |
| `POST` | `/parties/receipts/:sessionId` — `{ source: SUPPLIER\|CASH\|OPENING\|OWNER, partyId?, invoiceNo?, paid?: { boxId, amount } }`. The only way to confirm a receipt: `/scan-sessions/:id/commit` refuses one (`RECEIPT_NEEDS_SOURCE`). | `inventory.receive` (paid: `parties.manage`) |
| `POST` | `/parties/goods-out/:sessionId` — `{ partyId, amount, note? }` | `inventory.issue` + `parties.manage` |
| `POST` | `/parties/unassigned` — `{ side, boxId?, as?: OWNER\|OPENING, amount, note? }` (no box: USD cents; the owner paid it, or it was stock owned before the system) | `parties.manage` |

`POST /retail/sales` also takes `account: { partyId, currency?, amount }` (SYP, or USD cents for a customer kept in dollars: `ACCOUNT_AMOUNT_CHANGED` if it is not what the payments leave, ADR-038), with or without cash
payments. Sales and refunds return `onAccount` and `party`.

Errors: `PARTY_CURRENCY_LOCKED` (409), `PARTY_NOT_USABLE`, `PARTY_CURRENCY_MISMATCH`,
`WRONG_SESSION_KIND`, `CASH_MUST_COVER_GOODS`, `UNASSIGNED_EXCEEDED` (422). Vouchers on 1103 or
2101 are refused with `ACCOUNT_NOT_USABLE` (`PARTY`).

## Endpoints — Receipt corrections and adjustment approvals (ADR-017) — implemented

All **require `Idempotency-Key`**.

| Method | Path | Permission |
| --- | --- | --- |
| `POST` | `/parties/receipts/:sessionId/correct` — `{ changes: [{ variantId, quantity, toVariantId?, unitCost? }], reason }` (`unitCost`: the right cost per piece, F-07; needs `inventory.adjust.approve`) (each line as it should have been; `toVariantId`: the difference moves there) | `inventory.receive` |
| `POST` | `/inventory/adjustments` — `{ variantId, locationId, delta, reasonCode: COUNT_DIFFERENCE\|DAMAGE\|SAMPLE\|INTERNAL_USE\|GIFT, note? }` → `{ status: APPLIED\|PENDING, requestId }` | `inventory.adjust` |
| `GET` | `/inventory/adjustment-requests?status=` | `inventory.view` |
| `POST` | `/inventory/adjustment-requests/:id/approve` · `/reject` — `{ note? }` (not by the asker) | `inventory.adjust.approve` |
| `POST` | `/usage/events` — `{ deviceId, events: [{ kind, page, code?, action?, durationMs?, agoMs }] }`, at most 100; only names the app made are accepted (ADR-031) | authenticated |
| `GET` | `/usage/report?week=` — a week (Saturday) beside the one before it, and three suggestions | `admin.usage` |
| `GET` | `/products/photo-files` — files already sent from a folder; `POST /products/:id/photos` takes `sourceName`, and the same file twice is one photo (ADR-033) | `products.write` |
| `GET` | `/gift-recipients` · `/gifts?from=&to=&recipientId=&kind=&locationId=` · `/gifts/:sessionId` (ADR-019) | `admin.gifts` or `accounting.view` |
| `POST` | `/gifts/:sessionId` — `{ recipientId \| recipient: { name, kind, phone? }, occasion, reference? }` confirms a `GIFT` scan session | `admin.gifts` |
| `POST` | `/gifts/:sessionId/swap` — `{ variantId, toVariantId, locationId, quantity?, reason, damaged? }` with an Idempotency-Key: a gifted piece for another (ADR-043) | `admin.gifts` |
| `POST` | `/gifts/:sessionId/photo` — `{ image }` (base64) · `GET` the same path redirects to the photo | `admin.gifts` |
| `GET` | `/shipments?status=IN_TRANSIT\|RECEIVED` · `/shipments/:id` (ADR-020; either end in the user's branch) | `inventory.view` |
| `POST` | `/shipments/:id/receive` opens (or returns) the destination's `SHIPMENT_IN` scan; confirming it is the plain session commit | `inventory.receive` |
| `POST` | `/inventory/movements/:id/undo` — `{ reason }` (ADR-018: a `MANUAL` adjustment or damage, exactly the other way) | `admin.undo` |

Errors: `ADJUSTMENT_NOT_PENDING` (409), `RECEIPT_CORRECTION_NOT_POSSIBLE`, `SELF_APPROVAL`,
`MOVEMENT_UNDO_NOT_POSSIBLE`, `MOVEMENT_NOT_UNDOABLE`, `GIFT_NEEDS_RECIPIENT`, `NOT_A_GIFT`, `NOT_IN_GIFT`,
`SHIPMENT_REQUIRED`, `SHIPMENT_EXCESS`, `SHIPMENT_NOT_IN_TRANSIT`, `LOCATION_OUT_OF_BRANCH`
(422).

Still to come: reservation endpoints (with wholesale), the OpenAPI document, and a generated
client (the app uses a hand-typed client in `apps/warehouse/src/api.ts`).

## Endpoints — كشخة's online store (ADR-024) — implemented

Public routes need no session and are rate-limited per address (120 a minute; photos 600). Money
is minor units in strings: `price: { syp, usd }`, where `usd` is whole dollars in cents at the
owner's SYP rate, or null while no rate is set. Stock is never a count: `availability` is
`IN | FEW | OUT`, with `left` (1 or 2) when `FEW`.

| Method | Path | Permission |
| --- | --- | --- |
| `GET` | `/store/catalogue` → `{ whatsapp, dollars, categories: [{ id, name, count }], products: [{ slug, title, category, photoId, price, priceFrom, available }] }` | public |
| `GET` | `/store/products/:slug` → `{ slug, title, description, category, options: [{ group, value }], photos: [{ id, width, height }], price, sizes: [{ id, size, price, availability, left }] }`; 404 `PRODUCT_NOT_FOUND` when not shown | public |
| `GET` | `/store/photos/:id?size=thumb\|full` → 302 to a signed link; 404 `PHOTO_NOT_FOUND` unless the product is shown | public |
| `GET` | `/store/info` → `{ whatsapp, phone, address, hours, instagram, facebook, tiktok, announcement, dollars, pickup, zones: [{ code, name, fee: price\|null, days }] }` | public |
| `POST` | `/store/cart` — `{ lines: [{ variantId, quantity }] }` → `{ lines: [{ variantId, productId, slug, title, size, photoId, price, quantity, maxQuantity }], dollars }`; pieces no longer sold are dropped; `maxQuantity` 0–5 | public |
| `POST` | `/store/orders` — `{ name, phone, fulfilment: DELIVERY\|PICKUP, zone?, address?, notes?, currency, lines: [{ variantId, quantity ≤ 5 }], website (must be empty) }` → 201 `{ number, token }`; holds the pieces. `OUT_OF_STOCK` (409), `PIECE_NOT_SOLD`, `ZONE_NOT_SERVED`, `PICKUP_NOT_OFFERED`; 6 per 10 minutes; the same order again within 15 minutes returns the first | public |
| `GET` | `/store/orders/:token` → the customer's view of the order: status, events, lines and totals as `price` | public |
| `POST` | `/store/orders/track` — `{ number, phone }` → `{ token }`; 404 `ORDER_NOT_FOUND`; 10 per 10 minutes | public |
| `GET` / `PUT` | `/store/settings` — contact details, announcement, `pickup`, and `zones: [{ code, fee (SYP minor)\|null, days, isActive }]` for the 14 governorates | `store.publish` |
| `GET` | `/orders?status=&q=` → `{ orders, counts }`; `/orders/new-count` → `{ count }`; `/orders/:id` → the order with lines, holds and history | `orders.manage` |
| `POST` | `/orders/:id/confirm` `{ note?, deliveryFee? }` (from NEW) · `/dispatch` `{ note? }` (CONFIRMED → SHIPPED, or READY for a pickup) · `/deliver` `{ note? }` (sells the held pieces as a receipt of the store's open shift; `NO_OPEN_SHIFT`) · `/cancel` `{ reason }` (frees the pieces); `ORDER_STATE_INVALID` (409) otherwise | `orders.manage` |
| `GET` | `/products/:id/store` → `{ productId, slug, title, defaultTitle, description, isPublished, publishedAt, problems: (NOT_PUBLISHED\|INACTIVE\|NO_PRICE)[], hasPhoto }` | `products.read` |
| `PUT` | `/products/:id/store` — `{ published, title?, description? }` (the slug is set on the first save and never changes) | `store.publish` |

The store page itself is served under `/shop/` (and at `/` on `STORE_HOSTS`), with
`/shop/sitemap.xml` and `/shop/robots.txt`; each product address `/shop/p/<slug>` gets its own
title, description, image and `Product` data in the HTML. The app's other addresses (`/products`,
`/cart`, `/checkout`, `/order/<token>`, `/track`, `/about`, `/delivery`, `/contact`) get their own
title; the cart, checkout, order and tracking pages are `noindex`.

## Endpoints — Hiring for كشخة (ADR-023) — implemented

| Method | Path | Permission |
| --- | --- | --- |
| `GET` | `/careers/jobs` · `/careers/jobs/:idOrSlug` (open jobs only, with `slug`, `questions`, `fieldModes`, `successMessage`) | public |
| `POST` | `/careers/jobs/:id/apply` — `{ fullName, gender: MALE\|FEMALE, age, city, phone, whatsapp?, email?, education?: NONE\|BASIC\|SECONDARY\|INSTITUTE\|UNIVERSITY, experienceYears?, experience?, skills?, currentlyWorking?, expectedSalary?, availableFrom?, message?, cv?, answers?: { [questionId]: string\|number\|boolean }, photos?: { [questionId]: base64[] } }` (`cv`: base64 PDF or image ≤ 4 MB; each photo JPEG/PNG/WebP ≤ 3 MB, 20 at most; the job's `fieldModes` say which standard fields are required or hidden) → `{ number }`; body ≤ 30 MB; 5 per IP per 10 minutes. Errors: `INVALID_PHOTO`, `PHOTO_TOO_LARGE` (413) | public |
| `GET` / `POST` | `/hiring/jobs` / `{ title, place, workType: FULL_TIME\|PART_TIME, description, requirements?, slug?, questions?, fieldModes?, successMessage? }` (new jobs are `DRAFT`; a taken `slug` is `JOB_SLUG_TAKEN` 409) | `hiring.manage` |
| `GET` / `PATCH` | `/hiring/jobs/:id` | `hiring.manage` |
| `POST` | `/hiring/jobs/:id/status` — `{ status: DRAFT\|OPEN\|CLOSED }` | `hiring.manage` |
| `GET` | `/hiring/applications?jobId=&status=&q=&answers=` · `/hiring/applications/:id` · `/hiring/new-count` (`answers`: JSON `[{ question, min?, max?, equals? }]`, with `jobId`) | `hiring.manage` |
| `PATCH` | `/hiring/applications/:id` — `{ status?, notes? }` | `hiring.manage` |
| `GET` | `/hiring/applications/:id/cv` · `/hiring/applications/:id/photos/:photoId` redirect to a short-lived link | `hiring.manage` |

Errors: `JOB_NOT_OPEN` (409), `CV_TOO_LARGE` (413), `INVALID_CV` (422).

## Methods and status codes

| Method | Use | Success |
| --- | --- | --- |
| `GET` | Read. Never changes state. | 200 |
| `POST` | Create, or execute a command | 201 created, 200 command |
| `PATCH` | Partial update | 200 |
| `PUT` | Full replace (rare) | 200 |
| `DELETE` | Remove or soft-delete | 204 |

| Failure | Code |
| --- | --- |
| Input failed validation | 400 |
| Not authenticated | 401 |
| Authenticated, not permitted | 403 |
| Resource does not exist | 404 |
| Conflict: version, state, duplicate | 409 |
| Business rule rejected the request | 422 |
| Rate limited | 429 |
| Unhandled server fault | 500 |

Insufficient stock is **422**, not 400. The request was well-formed; the business said no.

## Request validation

Every request body, query string, and path parameter is parsed with a Zod schema at the
boundary. The handler receives typed, validated data or it never runs. No manual `if (!body.x)`
checks, and no `as` casts on request data.

Schemas live in the module's `*.schema.ts` and are re-exported through `packages/validation` so
the front-end validates with exactly the same rules.

## Response envelope

Success:

```json
{ "data": { ... } }
```

List:

```json
{
  "data": [ ... ],
  "meta": { "cursor": "...", "hasMore": true }
}
```

Error:

```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Not enough stock available",
    "details": { "variantId": "...", "requested": 101, "available": 100 }
  }
}
```

- `code` is a stable `SCREAMING_SNAKE_CASE` string. Clients switch on `code`, never on `message`.
- `message` is English, for developers and logs. The apps show their own Arabic copy keyed by
  `code`.
- `details` is structured and safe to display. It never leaks internals, SQL, or stack traces.

## Pagination

Cursor-based, because offset pagination drifts while stock is moving.

```
GET /api/v1/inventory/movements?variantId=...&limit=50&cursor=eyJ...
```

`limit` defaults to 50 and is capped at 200.

## Idempotency

Every state-changing `POST` accepts:

```
Idempotency-Key: <uuid>
```

For inventory and payment endpoints it is **required**. The key plus the endpoint is stored
with the result; a repeat returns the original response instead of acting twice. Keys expire
after 24 hours.

## Concurrency

Updates to editable entities send the version they read:

```
If-Match: "<version>"
```

A mismatch returns 409 with the current version. Last-write-wins is not acceptable for orders,
prices, or stock.

## Authentication

- Session cookie (httpOnly, secure, sameSite strict) for the first-party apps. The apps are
  static Vite builds served from the **same origin** as the API, so no CORS and no cross-site
  cookie configuration is needed.
- Bearer token for any future integration, scoped and revocable.
- Every endpoint declares its required permission explicitly. There is no default-allow, and no
  endpoint that is permitted merely because the user is logged in.

See [`security.md`](security.md).

## Filtering and sorting

```
?locationId=...&status=DRAFT&sort=-createdAt&q=thobe
```

- Filters are explicit named parameters. No generic query language reaches the database.
- `sort` accepts a whitelist of fields only, `-` for descending.
- `q` is full-text search on defined columns, parameterized, never interpolated.

## Dates, money, quantities

- Dates are ISO 8601 UTC strings: `2026-09-21T10:30:00.000Z`.
- Money is an object, never a bare number:

```json
{ "amount": "125000", "currency": "SYP" }
```

`amount` is a **string** of minor units, so no client turns it into a lossy float.

- Quantities are integers.

## Versioning

- `/api/v1` is stable. Additive changes (new optional field, new endpoint) go into v1.
- Breaking changes require `/api/v2`, a documented migration path, and a deprecation window
  during which both run.
- Removing a field, renaming a field, changing a type, or narrowing an enum is breaking, even
  when it "should not matter".

## Rate limiting

Per user and per IP, applied at the edge. Login and any endpoint that sends a message are
limited tightly. Limits return 429 with `Retry-After`.

## Documentation

Schemas generate an OpenAPI document from the Zod definitions, served at `/api/v1/openapi.json`.
`packages/api-client` is generated from it, so an endpoint that is not documented is not usable
by the apps. That is intentional.
