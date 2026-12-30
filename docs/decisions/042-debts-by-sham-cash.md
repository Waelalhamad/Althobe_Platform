# ADR-042: A customer on account pays by Sham Cash

- Status: **Accepted** · built 2026-12-30
- Date: 2026-12-30
- Builds on: ADR-016 (accounts), ADR-036 (Sham Cash), ADR-038 (debts in dollars)

## Decision

- **Part of a bill on account** may be sent to the shop's wallet, in pounds, or in dollars too for an
  account kept in dollars, beside paying it in cash. The rest is owed, as ADR-038 counts it.
- **Paying a debt:** «المزيد ← زبون عم يسدد دينه بشام كاش» on the till, and «📱 قبض بشام كاش» on the
  customer's page. The shop's QR code, what they owe now, how much arrived, and what is left. Not more than
  they owe.
- `POST /parties/:id/settle` takes `wallet: SYP | USD` in place of a box: 110107 or 110108. The statement
  says «شام كاش». Another currency than the account's is settled at the owner's rate of the day.
- Nothing of it touches the drawer, and it is not in the shift's Sham Cash figure, which is sales only.
- `parties.manage`, as every collection. As in ADR-036, the system cannot see the wallet: the cashier
  confirms after seeing it arrive on the shop's phone.

## Not yet

- Collecting a debt in cash at the till, counted with the drawer.
