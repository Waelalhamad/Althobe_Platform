# ADR-045: Vouchers in what the drawer should hold, and taking money out of Sham Cash

- Status: **Accepted** · built 2026-12-31
- Date: 2026-12-31
- Builds on: ADR-013 (the books), ADR-014 (shifts), ADR-034 (its «Not solved»), ADR-036 (Sham Cash)

## Context

What the drawer should hold counted sales only. In its first week the store wrote 22 exchanges on its
boxes, so no shift could match its drawer, and the count was worked out by hand to close it. Money
taken out of the wallet was not counted either, and nothing showed what was left in the wallet.

## Decision

- **Every entry posted on a store box while the shift is open is in «المفروض بالدرج»:** exchanges,
  receipts, payments, transfers, customers' and suppliers' money, salaries, and reversals. By when it was
  posted, whatever its date. The shift's own entries (`POS_SHIFT`, `POS_SHIFT_CORRECTION`) are not.
- **No exceptions, on purpose.** The count is posted against the box, so the books and the drawer agree
  after a closing only if everything the books took is in what is compared. The shift lists each one.
- **A closed shift keeps what it was counted against** (`pos_shift_cash.moved`). A later voucher does not
  change it, and shifts closed before this keep their numbers (`null`).
- **Between two shifts:** the next opening starts from the last count and the vouchers since, and asks
  for a reason only when the drawer is not that.
- **Salaries and advances** show in the list with no name and no memo: the till does not read payroll.
- **«سحبت للدرج»** (`retail.manage`): what reached the drawer, and the fee if there was one (5208). It is
  a transfer voucher, undone by reversing it.
- **What is left in the wallet** is what the books hold, and the open shift's sales, which reach the books
  when it closes. No more than that is taken out: if the app holds more, something was not recorded,
  or was recorded on another box, and would be counted twice.

## Consequences

- A voucher on the wrong box shows at once as a difference in the drawer.
- A shift left open for days has a long list: closing daily keeps it short.
