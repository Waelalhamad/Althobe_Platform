# ADR-041: Cancelling a sale made by mistake, and putting one right

- Status: **Accepted** · built 2026-12-30
- Date: 2026-12-30
- Builds on: ADR-014 (the till), ADR-032 (returns), ADR-036, ADR-038

## Context

Of the first 15 refunds, 6 were whole receipts made by mistake and one was a wrong piece: training, a
duplicate, a barcode read as money. They were written as refunds, by a path of four steps, and counted
as sold and as returned. The owner: «الإرجاع شي والإلغاء شي».

## Decision

- **Cancelling is not a refund.** `POST /retail/sales/:id/cancel` writes a `VOID` row that undoes the
  whole sale: the pieces are back at the cost they left with, each payment goes back as it came (dollars,
  the wallet, the change), and the customer's account and points are as they were. The receipt keeps its
  number, marked «ملغاة», with who, when and why. Receipts are never deleted.
- **It counts nowhere.** In its own shift the sale and its undoing leave every number: sales, returns, the
  drawer, the wallet, «اليوم». Cancelled in a later shift, it is less sold in that one, never a return,
  and its money leaves that shift's drawer.
- **Correcting (تعديل)** opens the sale's pieces on the till. The right sale is made and the wrong one
  cancelled **in one step** (`replaces` on `POST /retail/sales`), so its only piece can be sold again, and
  leaving before paying changes nothing. Both receipts name each other. Prices are today's; a piece sold
  above its price keeps that price.
- **«آخر الفواتير»**, from «🧾 الفواتير والإرجاع» on the till: the last 40, or by number or by scanning a
  piece; on each: «إلغاء», «تعديل», «الزبون رجّع قطعة» (ADR-032, unchanged). A reason is always asked,
  with the usual ones a tap away.
- **Who:** a cashier corrects a receipt of the open shift; cancelling, and anything of an earlier shift,
  is a manager's (`retail.manage`), as giving money back is.
- Refused (`SALE_NOT_CANCELLABLE`) once a piece came back, for the new half of an exchange, and twice.
- Needs the internet.

## Consequences

- The seven earlier mistakes stay as the refunds they were written as: receipts are append-only.
- The wallet is only a record: money that did arrive by Sham Cash is sent back from the shop's app.
- Cancelling the receipt of a delivered online order does not change the order.
