# ADR-029: Putting right the cost of pieces in stock («تعديل الكلفة»)

- Status: **Accepted** · built 2026-12-23
- Date: 2026-12-23
- Builds on: ADR-012 (moving average, USD base), ADR-013 (books follow the stock ledger)

## Context

Syria's stock came in at a stand-in cost of 1 $ a piece. The real costs of 433 products arrived
later. Correcting the receipts was refused for much of it: the pieces had since moved or been
adjusted. Counting them out and in again would write thousands of false movements and stock
differences. Until the costs are right, every sale's profit is wrong.

## Decision

- **A movement of its own, `COST_ADJUSTMENT`**, with quantity 0: for each size at each location it
  takes the value to `new cost × pieces`. The ledger stays the only writer of balances, append-only,
  and a balance still equals the sum of its movements in quantity and in value. The database
  allows quantity 0 for this type alone.
- **The other side is 3902 تسوية كلفة البضاعة**, in equity beside opening balances. No supplier, box,
  stock difference or cost of sales is touched.
- **Only pieces in stock.** Sales made before keep the cost they left with.
- By product (all its sizes) or by size, at chosen locations; the road between branches never.
- Who: `inventory.adjust.approve` with `inventory.cost.view`. A reason is required. The log shows who,
  when, why, and each cost before and after. The movements page leaves these rows out of its general
  list (a list of costs writes thousands) and shows them in an item's own history.
- **Pasting a sheet** only fills the table: nothing changes before it is reviewed and confirmed.
  Codes not found, products without stock, and one code with two costs are all said.
- **A receipt corrected afterwards** still moves what is owed at the receipt's cost; the rest of the
  cost those pieces carry moves with them, against 3902. Its cost cannot be corrected on the receipt
  any more (`RECEIPT_COST_ADJUSTED`), as it would count twice.
- The books now post every waiting movement at once, however recent; more than 500 within five
  minutes used to wait.

## Consequences

- What suppliers are owed does not move by itself: ADR-030 brings their bills to the new cost.
- A piece sold at the stand-in cost and returned later comes back at that cost.
