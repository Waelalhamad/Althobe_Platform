# ADR-044: One bill, several ways to pay it

- Status: **Accepted** · built 2026-12-31
- Date: 2026-12-31
- Builds on: ADR-032 (exchanges), ADR-035 (nothing scanned is money), ADR-036 (dollars and Sham Cash),
  ADR-038 (accounts in dollars)

## Context

Customers pay some of a bill in dollars and some in pounds, some by Sham Cash and some in cash, or hand
over dollars and take pounds back. The till had two dialogs, dollars and Sham Cash, each completed by
pounds in cash only.

## Decision

- **«🔀 أكتر من طريقة»** beside the two: dollars and pounds in cash, pounds and dollars by Sham Cash, each
  with its own amount. The screen says what is left in both moneys; «الباقي» puts all of it in one way.
  The two dialogs stay for the usual case, with «بيكمّل بطريقة تانية» to go on here.
- **The change goes back in either money**, as the cashier says: all in pounds, or in whole dollars and a
  few pounds. Also when the wallet was sent more than the bill: it goes back from the drawer.
- `changeUsd` on a sale: dollars that leave the drawer. They are taken off the dollars that came in,
  or stand as a payment below zero when none did. The shift shows those as change, not as a return.
- **The same rule of price** (`poundsOwed`): dollars pay the dollar prices. Dollars given back for pounds
  cost what they are worth at the shop's rate.
- **`total_base` of a sale with dollars in it is what came in**, less what went back. The rounding of
  pound prices no longer leaves a difference in exchange gains.
- **An exchange:** its difference may be paid the same ways, when none of the sale was on account.
- **On account:** what is paid now may be several ways together, for an account kept in dollars.
- Nothing scanned is money: there is no text box, and a piece scanned goes on the bill.
- Without internet: pounds in cash only, as before.

## Not yet

- A sale paid in several ways and returned goes back in pounds from the drawer. Cancelling it
  (ADR-041) gives each part back as it came.
- A debt collected at the till is one way at a time.
