# ADR-034: Correcting a drawer, and pieces the system does not have

- Status: **Accepted** · built 2026-12-26
- Date: 2026-12-26
- Builds on: ADR-013 (the books), ADR-014 (the till), ADR-032 (closing a drawer), F-07 (receipt costs)

## Context

On 2026-12-25 a shift was closed on 0 with 121,900 ل.س in the drawer. The books took 846.53 $ as short,
and the next shift opened on 0, so its drawer was wrong too. ADR-032 stops the first mistake; nothing
could put it right afterwards. It was corrected by hand with a receipt voucher, twice, and the shift
still showed 0. The shop asked (the engineer's report of 2026-12-26) for this, and for three more
things: receipts saved at a provisional 1 $, a piece sold as another because it was not in the
system, and the labels page that did not open.

## Decision

### Closing and opening

- 0 typed where the drawer should hold money is asked about in words, and needs a reason however
  little it is (`COUNT_UNEXPLAINED`). Other differences keep ADR-032's rule, 10 $, which is stricter
  than the 5 % or 50,000 ل.س asked for.
- A shift opens on the last count. Another amount needs a reason (`OPENING_UNEXPLAINED`), kept in
  `pos_shifts.opening_note`. The first shift of a store has nothing to compare with.

### Putting right afterwards

- **«تصحيح المعدود»** on a closed shift: the count changes, and one entry per currency moves the store
  box against 5298 (over/short), dated today, **at the rate the shift was posted at**, so a shortage
  that never was leaves exactly nothing.
- **«تعديل المبلغ الافتتاحي»** on an open shift: only what the drawer should hold changes. An opening
  is money already in the store box, so there is nothing to post.
- Every change is a row of `pos_shift_corrections` (append-only): before, after, who, when, why, the
  entry. The shift shows them.
- **Who:** a new permission `retail.correct`: owner and accountant, not the manager. The accountant
  now also reads shifts and their receipts.
- After a count is corrected, the shift points at the open one that started from it. It does not
  change that opening by itself: money may have moved in between.

### Pieces the system does not have

- «قطعة مش موجودة بالسيستم» at the till (after an unknown code, when a search finds nothing, and under
  «المزيد») writes what the piece is into `missing_pieces`. Whoever receives stock sees it on «عمل
  المخزون», enters the piece, and answers; the answer shows at the till. It moves no stock itself.

### Receipt costs

- A size not here yet is compared with its product's average cost at that location, or else its
  category's: under half is asked about, and confirmed with a tick, like the 15 % rule before it. On
  the store's stock of 2026-12-26 it catches all three mistakes and asks about 6 right costs in 467.

### Labels

- The page drew every label twice: a few to look at, all of them hidden for the browser's print. 975
  thobes were 18,000 elements, on every change. They are drawn only while printing now.
- Its stock request is given up after 20 s and asked again, and a failure says so with a button.

## Consequences

- `POST /retail/shifts` is stricter: an opening other than the last count is refused without `note`.
- **Not solved** (solved by ADR-045): a voucher that moves money in or out of the store box during a shift (an exchange
  for dollars, a payment) is in the books and not in what the drawer should hold, so the count is off
  by it. Until shifts know about vouchers, the opening carries it, with the reason.
- A difference already corrected by a voucher must have that voucher reversed, or it counts twice.
  The form says so.
