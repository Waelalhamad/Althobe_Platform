# ADR-035: What to give back, after the sale

- Status: **Accepted** · built 2026-12-27
- Date: 2026-12-27
- Builds on: ADR-026 (offline till), ADR-033 (the simple till, and its amendment of the same day)

## Context

The till asked «كم أعطاك الزبون؟» before a sale. On 2026-12-27 a barcode was scanned into it twice, and the
sale closed as paid with 2,000,000,024,837 ل.س. Of the store's first 47 sales nobody had used it for
real change: customers pay the round price. It was removed the same evening; the owner asked for the
help back, done safely.

## Decision

- **After the sale, not before it.** The green button saves and prints as always. The green screen that
  says so asks «أعطاك أكتر؟» under it. One tap on an amount shows «رجّعله 300 ل.س», large.
- **Shown only.** Nothing of it is saved or sent: the receipt, the drawer and the books hold what was due.
  It works without internet.
- **Notes there are.** The new pound comes in 10, 25, 50, 100, 200 and 500; the 1,000 is announced and
  not out. So the amounts offered are the next multiple of 500, of 1,000 and of 5,000, and the change is
  also said in notes («200 + 100»). The list is `NOTES` in `src/change.ts`.
- **A scan is never an amount.** There is no text box. The screen has its own keypad; digits from a
  keyboard count only while «مبلغ تاني» is open, and past seven digits, or with a letter, all of them
  are a scan and go to the next bill whole.
- The screen stays 20 s, or as long as the change is being counted. The next scan closes it.

## Consequences

- What the customer handed over is not on the receipt.
- The exchange page has no such help: its difference is shown, and paid exactly.
- When the 1,000 note is out, it is added to `NOTES`.
