# ADR-037: Selling a piece for more than its price

- Status: **Accepted** · built 2026-12-27
- Date: 2026-12-27
- Builds on: ADR-014 (the till), ADR-027 (dollar prices), ADR-036 (paying in dollars)

## Context

The shop sometimes sells a piece for more than its price. The till had one price for everybody, so the
difference went unrecorded or became a surplus in the drawer. The owner asked for it under «المزيد».

## Decision

- **«⬆ بيع بسعر أعلى»**: choose the piece, and type what each one is sold for, in pounds or dollars, on
  the till's own keypad (a scan there goes on the bill, as everywhere since ADR-035).
- **This bill only.** The price of the piece does not change, nor its label.
- **Never less.** Less than the price is a discount, a manager's (`PRICE_BELOW_LIST`). More than ten times
  the price is refused as a mistake (`PRICE_TOO_HIGH`). A cashier may do it: the shop only gains.
- A dollar amount becomes pounds like any dollar price (up to 100 ل.س), and is exactly those dollars to
  whoever pays in dollars.
- `pos_sale_lines.list_price` keeps what the price was. The shift's receipts show how much above it a sale
  was; **the customer's receipt never does**. A refund gives back what was really paid.
- It works without internet. Such a sale does not keep the original price.
- It covers every piece of its line: two of the same piece at two prices are two bills.

## Consequences

- An exchange still takes the new piece at its own price.

## Addendum (2026-12-28): by a percentage, and the whole bill

- Beside an amount, **«٪ نسبة»** puts a percentage on top of a piece's price, or on the whole bill at once.
- It is worked out on each piece (`withPercent`): on its dollar price, up to a cent, and its pounds follow
  up to 100 ل.س; on its pound price when it has no other. So the bill's pounds may be a little above
  the percentage, and a debt in dollars is the percentage itself (ADR-038).
- Always from the original prices: 10 % twice is 10 %. It is on the pieces then on the bill; one scanned
  later comes at its own price.
- The server did not change: each line carries its own price, checked as before.
