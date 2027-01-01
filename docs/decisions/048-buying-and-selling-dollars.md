# ADR-048: The dollar's two rates at the shop, and receipts in pounds

- Status: **Accepted** · built 2027-01-01
- Date: 2027-01-01
- Builds on: ADR-028 (the shop's rate), ADR-036 (dollars at the till), ADR-039 (the invoice), ADR-044

## Context

The shop takes dollars at one rate and gives them at another: its exchanges were at 140 while it priced at
144. The system had the one. And a receipt paid in dollars said so in dollars under a bill in pounds.

## Decision

- **«بيع» and «شراء»** on «الإعدادات ← سعر الدولار», and on «تسعير المحل» (`shop_rate.rate`, `buy_rate`):
  - *Selling* is the shop's rate of ADR-028: what dollar prices become in pounds, and what dollars given
    back for pounds cost.
  - *Buying* is what a customer's dollars are taken at: the pounds given back when they pay more
    dollars than the bill. Until one is set it is the selling rate, and nothing changes.
- **The price does not move:** 20 $ is still 20 $ to whoever pays in dollars (ADR-036). Only what is over
  the bill is bought.
- Buying is at most selling, and not under three quarters of it. When the selling rate alone moves and the
  buying one no longer fits, it goes back to being the same.
- The exchange voucher fills the other side at the right one of the two, in one tap. The till's calculator
  shows both.
- The books keep their own rate (`exchange_rates`), shown below them on the same page.
- **The customer's paper is in pounds**, the till's receipt and the PDF: dollars paid are written as what
  they settled of the bill, so 20 $ for 2,900 ل.س reads 2,900, and the paper adds up. The way is still
  said, «مدفوع (دولار)».
- **But a debt in dollars stays in dollars** on the paper: that is what the customer owes.
- The screens of the shop (the done screen, the shift, the last receipts) still say the dollars: they are
  what is in the drawer.
