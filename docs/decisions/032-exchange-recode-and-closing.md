# ADR-032: Exchange at the till, «بدّل الكود», and closing a drawer that does not match

- Status: **Accepted** · built 2026-12-26
- Date: 2026-12-26
- Builds on: ADR-013 (the books), ADR-014 (the till), ADR-017 (adjustment reasons), ADR-018 (undo)

## Context

A week of use (ADR-031) showed three things going wrong:

- The shift of 21/11–25/12 was closed with nothing counted. The books took it as 846.53 $ short.
- An exchange took a refund on one page and a sale on another, with the difference worked out by hand.
- 54 stock differences in a week, many of them a wrong code: one piece taken off, another added, and
  the profit moved by their costs each time.

## Decision

### Exchange (استبدال)

- **One step, two receipts.** `POST /retail/sales/:id/exchange` writes the refund (ADR-014) and the new
  sale in one transaction, linked by `pos_sales.exchange_of_id`. Stock, points, accounts and the
  shift's entry work as they already did; nothing in the books is new. One paper prints both halves.
- **The money:** what came back is worth what was paid for it, after its discount. The new pieces are
  at today's price. The customer pays the difference, or gets it back in cash. What was bought on
  account is swapped on the account first. Points spent come back as points.
- **Who and when (the owner, 2026-12-26):** a cashier exchanges within 7 days, later a manager. Money
  back stays a manager's; past 3 days the screen says so and lets them go on. The terms are not printed
  on the receipt.
- **Damaged pieces** come back at their cost and leave at once as `DAMAGE`, in the same transaction.
- **No paper:** scanning the piece lists its last 20 sales at the store.
- Needs the internet, like refunds.

### «بدّل الكود»

- A pair of `ADJUSTMENT` movements with reason `WRONG_CODE` and one `transfer_id`: the piece leaves the
  wrong code and enters the right one at the same place, **with exactly the value it left with**. Both
  post to 5103, one each way, so the profit does not move. The supplier's bill is not touched.
- Undone by swapping back: `undoMovement` refuses half of a pair.
- Who: `inventory.adjust.approve`. It is never a reason on a plain adjustment.

### Closing a shift

- The screen shows what the drawer should hold beside each count, and the difference as it is typed.
- The server refuses a close that leaves out a currency the drawer should hold (`COUNT_MISSING`), and
  one more than 10 $ off with no reason (`COUNT_UNEXPLAINED`). The reason is kept on the shift
  (`close_note`) and in its entry's memo.

## Consequences

- `POST /retail/shifts/:id/close` is stricter than before: `counted: {}` is refused unless the drawer
  should be empty.
- An exchange counts as one refund and one sale in the day's numbers; their sum is right.
- A size swapped after a discount, or after the price rose, costs the customer the difference in price.
