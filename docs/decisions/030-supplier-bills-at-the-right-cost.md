# ADR-030: Supplier bills at the cost put right later, and receipts on the wrong supplier

- Status: **Accepted** · built 2026-12-23
- Date: 2026-12-23
- Builds on: ADR-016 (parties), ADR-017 (receipt corrections), ADR-029 («تعديل الكلفة»)

## Context

Receipts were confirmed at a stand-in 1 $ a piece. ADR-029 put the stock at its real cost against
3902 and left what suppliers are owed, so each was owed the number of their pieces. The receipt's
cost can no longer be corrected (`RECEIPT_COST_ADJUSTED`). And 107 يلك were on the wrong supplier.

## Decision

**«عدّل الدين حسب الكلفة»** (`POST /parties/:id/recost-bills`, on the supplier's page):

- Each receipt's bill becomes pieces received × what they cost now, **gone since or not**.
- A size takes the last cost someone set on it since the receipt. If none of it was in stock then, it
  takes its product's, when all sizes agree. Otherwise the receipt's cost stands.
- One `BILL_RECOST` row per receipt (`party_entries.receipt_id`), and one entry per supplier:
  3902 تسوية كلفة البضاعة ↔ 2101. The stock's difference went to 3902, so nothing counts twice.
- Run again, it adds only what changed. A receipt corrected afterwards brings its bill along.
- Dollar suppliers only. Payments are not touched.

**Moving receipts** (`POST /parties/:id/move-receipts`): the bill leaves one supplier and goes on the
other (two `BILL_MOVED` rows). 2101, the stock and costs do not move; payments stay with whoever
was paid.

Both need `parties.manage`, and are audited.

## Consequences

- What remains on 3902 is the real cost of billed pieces that left stock before their cost was put
  right (they left at 1 $), less stock re-costed that no supplier is owed for.
