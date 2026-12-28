# ADR-038: Selling on an account kept in dollars

- Status: **Accepted** · built 2026-12-28
- Date: 2026-12-28
- Changes: ADR-016 (the till sold on account in pounds only)
- Builds on: ADR-032 (exchange), ADR-036 (dollar prices at the till)

## Context

A customer added in dollars could not be found at the till. The prices are in dollars, and a debt
written in pounds loses when the pound falls. The owner asked for debts in dollars.

## Decision

- **The customer's account decides.** Kept in dollars, they owe dollars; in pounds, pounds, as before.
- **They owe the dollar prices, to the cent:** a piece at 20 $ is a debt of 20 $, not its rounded pounds
  at a rate (`leftInDollars`, `pos-money.ts`). Discounts and points come off at the shop's rate.
- **Part paid now** in dollars or pounds. Dollars count as they are; pounds pay their share of the bill's
  pounds (half of them leaves half the dollars).
- `account: { partyId, currency: 'USD', amount }`: the server works out what the payments leave, and
  refuses any other amount (`ACCOUNT_AMOUNT_CHANGED`): the cashier confirmed what the screen said.
- The receipt stays in pounds. `pos_sales.on_account` is the part of its pounds that is owed, and
  `on_account_usd` the debt. 1103 takes the dollars, so nothing reaches exchange differences.
- **Brought back:** the account is cleared first, in dollars, to the nearest whole dollar (as ADR-036
  gives dollars back); the last piece takes what is left. Today's rate has no part in it.
- **Swapped:** what comes back goes off the account and what is taken goes on it, at the dollar prices.
  Nothing moves in the drawer, unless some of the sale had been paid in cash: that pays first.
- Needs the internet, like every sale on account.

## Not yet

- Collecting a debt at the till: it is still «قبض منه» on the customer's page.
