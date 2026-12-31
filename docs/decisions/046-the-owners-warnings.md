# ADR-046: The owner's warnings («تنبيهات»)

- Status: **Accepted** · built 2027-01-01
- Date: 2027-01-01
- Builds on: ADR-034 and ADR-045 (the drawer), ADR-036 (Sham Cash), F-04 (shipments), F-07 (costs)

## Context

Things that were wrong were found by reading the database: money by Sham Cash posted on the drawer, a
shift open for days, a shipment on the road for two months, goods in at 1 $. The owner asked that they
be said as soon as the system is opened. «ماذا يحتاج انتباهي؟» on «اليوم» had some, in a small card.

## Decision

- **Said at once:** the warnings open over the first page of the day, and again when there is a new one.
  They stay on top of «اليوم», and «⚠ 5» in the header leads there from every page.
- **Never over the till** (`/pos`): the cashier works in the same account, with a customer waiting. The
  count in the header shows there too.
- **One list, made by the server** (`GET /alerts`, module `alerts`): it asks each module's service, with
  the reader's permissions. For whoever reads the books (`accounting.view`).
- **What it finds:** money noted «شام كاش» on the drawer · a box below zero · a shift open since another
  day · a shift closed over 10 $ off, for two weeks · books that do not match · pieces at 1.50 $ or less ·
  a shipment over 14 days on the road · scans with pieces left a day · pieces without a price · a
  missing rate · adjustments that wait · goods without a supplier · pay not made.
- **Answered in place** (`accounting.post`, in the audit log):
  - *For good*, when only a person knows if it is wrong: «المصاري بالدرج، صح».
  - *For a week*, when it is wrong and may wait. It stays in the list, folded.
  - *Not at all:* a shift left open, books that do not match, adjustments that wait. They go when done.
- Money on the wrong box is moved to the wallet with one button: a transfer voucher that names it.
- **«كم معنا؟»** on «اليوم» shows the store's boxes as the open shift has them. The books take a shift when
  it closes, and showed a drawer below zero until then.

## Consequences

- A new table, `alert_dismissals`: one row per warning answered.
- The browser tests close the warnings by themselves (`e2e/setup.ts`), except the test of them.
