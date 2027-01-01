# ADR-047: An expense out of the drawer («مصروف من الدرج»)

- Status: **Accepted** · built 2027-01-01
- Date: 2027-01-01
- Builds on: ADR-013 (the books), ADR-045 (vouchers in the drawer)

## Context

Money is taken out of the till for the shop's small expenses. Recording it meant a payment voucher on the
finance side, which a cashier cannot open. By 2027-01-01 no expense had been recorded at all.

## Decision

- **«💸 مصروف من الدرج»** on the till, under «المزيد», and on the shift's page: how much, pounds or
  dollars, on what, and why. **The reason is required.**
- It is a payment voucher on the store box against an account of its own kind: electricity 5203,
  hospitality 5209, transport 5204, maintenance 5207, internet 5206, rent 5201, marketing 5210, other 5299.
  The profit and what the drawer should hold follow by themselves.
- **«المالك أخدهن»** goes on the owner's account (3201): it is not an expense and does not lower the
  profit. A manager records it (`retail.manage`).
- **A cashier may record one** (`retail.sell`): whoever pays from the drawer writes it at once. The shift
  lists each with who wrote it, and the audit log keeps it.
- **No more than the drawer should hold** (`DRAWER_SHORT`): a typing mistake, a scan, or money in that
  was never recorded.
- **A mistake** is undone by reversing the voucher, from the finance side. Nobody undoes one at the till.
- Salaries, advances and suppliers are not here: they are paid on their own pages, which know who.
- It needs internet, like all but sales in cash.
