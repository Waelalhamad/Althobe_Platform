# ADR-040: Statements of account to send, and balances agreed on

- Status: **Accepted** · built 2026-12-28
- Date: 2026-12-28
- Builds on: ADR-016 (parties), ADR-030 (bills at the right cost), ADR-039 (documents as PDF)

## Context

Nine suppliers were owed 81,386.50 $ and no payment had ever been written, though some may have been
paid outside the system. The account's own entries could not be sent: 143 lines for one supplier, goods
at a stand-in cost and then corrected, internal notes, and nothing saying what the goods were.

## Decision

- **The statement is not the ledger.** `GET /parties/:id/statement` (`statement.ts`) shows what the other
  side would recognise: goods, a row per day and category, at the cost they are billed at now, read from
  the receipts; payments; and the balance after each. Costs put right, corrected receipts and receipts
  moved from another supplier are inside the goods. Whatever the receipts do not explain is shown as an
  adjustment, so it always ends on the account's balance. The entries stay below it on the page.
- **PDF, A4,** short (to send) or detailed (each design, its count and price). Drawn like the invoice;
  both now share `document-pdf.tsx` and `SendPdf.tsx`.
- **Payments written later.** `POST /parties/:id/settle` takes `paidOn`, the day it was paid, used by the
  statement and the books (never a closed month); and `byOwner`, money through no box, against 3201.
- **A payment written by mistake is undone** (`…/payments/:entryId/undo`, a reason, once): its entry is
  reversed today, and the statement shows neither.
- **«تمت المطابقة»** (`party_confirmations`, append-only): the balance both sides agreed on, through a day.
  Refused if the balance is no longer the one shown (`STATEMENT_CHANGED`). The next statement opens on
  it. What is written later about the days before appears for itself, and a changed cost as one
  adjustment: what was agreed on is never silently different.
- The same statement works for customers.
- Reading needs `parties.read`; paying, undoing and confirming, `parties.manage`.

## Consequences

- A payment's note is printed on the statement; the form says so.
- A payment in another currency is valued at today's rate, whatever day it is dated.
