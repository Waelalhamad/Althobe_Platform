# ADR-036: Paying in dollars, and by Sham Cash

- Status: **Accepted** · built 2026-12-28
- Date: 2026-12-28
- Changes: ADR-027 (the till took pounds only)
- Builds on: ADR-014 (the till), ADR-028 (the shop's rate), ADR-033 and ADR-035 (nothing scanned is money)

## Context

The owner asked for dollars back at the till, and for Sham Cash (شام كاش), a Syrian wallet app: the
customer scans the shop's QR code and sends from their balance, in pounds or dollars. Its official API
needs a verified commercial account, and its site does not answer from outside Syria. The shop has a
personal wallet today.

## Decision

### Dollars

- **Whoever pays in dollars pays the dollar price.** A piece at 20 $ is 2,900 ل.س in pounds (2,880
  rounded up), and 20 $ in dollars, not 20.14. One rule, `poundsOwed` (`pos-money.ts`): dollars that
  cover the bill's dollar prices settle it; with fewer, the rest is the smaller of what is left at
  the shop price and what is left of the pounds; with more, the pounds to give back, down to 10 ل.س.
  Pieces with a pound price typed by hand, discounts and points are converted at the shop's rate.
- The receipt's total stays in pounds. `total_base` of a sale paid whole in dollars is those dollars,
  so the books take exactly what came in, and nothing goes to exchange differences.
- **«💵 دولار»** asks how many dollars were handed over, because the drawer must know: dollars and
  pounds are counted apart. More than the bill: the cashier says whether the rest went back in dollars
  or in pounds.

### Sham Cash

- `pos_payments.method`: `CASH` or `SHAM_CASH` (pounds or dollars). Part may be sent and the rest paid in
  cash.
- **«📱 شام كاش»** shows the shop's QR code, whose it is, and the amount. The cashier confirms only after
  seeing it arrive on the shop's phone: the system cannot see the wallet. The screen says a customer's
  screenshot is not enough.
- The wallet has its own accounts, 110107 (SYP) and 110108 (USD), and is **not counted with the drawer**.
  The shift shows what it took, to compare with the app. Withdrawing it is a transfer voucher.
- **The address is set by the owner only** (`admin.wallet.write`), on «الإعدادات ← شام كاش», with every
  change in the audit log: it decides where customers' money goes. It is data, not code.

### Giving back

- A sale paid whole in one of these ways can go back the same way (`sameWay`), a part of dollars to
  the nearest whole dollar. A sale paid in more than one way goes back in pounds from the drawer.
- An exchange is settled in pounds, as before.

### Safe from the scanner

- Neither screen has a text box. A piece scanned while one is open closes it and goes on the bill.
- Neither works without internet: only pounds in cash do.

## Not yet

- The official API: a QR code with the amount in it, and the sale confirming itself when paid. Needs a
  commercial account, and an answer on whether they accept a server outside Syria.
- Sham Cash on the online store, and as a customer's payment of a debt.
- Vouchers on the store box are still not in what the drawer should hold (ADR-034).
