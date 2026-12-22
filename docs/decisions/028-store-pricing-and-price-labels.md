# ADR-028: Store pricing, the shop's own rate, and price labels

- Status: **Accepted** · built 2026-12-22
- Date: 2026-12-22
- Changes: ADR-027 (the store converted at the owner's rate for the books)

## Context

The owner wants to price the store's goods and print price labels (2026-12-22): a **separate price
label with the dimensions of the barcode label**, in Syrian pounds. Prices are set in dollars
(ADR-027) and follow the rate, but a printed label does not: 35 $ is 5,100 ل.س at 144 and 5,200 at 147.

## Decision

- **The shop's own rate** (`shop_rate`, one row, `admin.rates.write`): the till, its offline copy and
  the online store turn dollars into pounds at it. The books keep `exchange_rates`. Until the owner
  sets one, the store follows the books' rate. Before saving, the page says how many products
  change price and how many labels that is.
- **«تسعير المحل»** (`/pricing`, under «المتجر»): what the store holds, by product, with sizes below.
  Dollar price in place, for one size, or for many at once (one price, or average cost + a
  percentage). Products costing exactly 1 $ are skipped by the percentage: receipts use that while
  the cost is unknown. A dollar price set here clears a pound price typed by hand. A price under
  cost is flagged.
- **Filtered to one size, prices are that size's alone** (its own price; the product's other sizes
  keep theirs): what is on the screen is what is priced.
- **The price label** has the name, design, size and the price, large; no barcode. It uses the roll
  and size chosen on «الملصقات» and the same printer (`label-sheets.tsx`). The barcode label is
  unchanged and still carries no price.
- **What needs a label** (`price_labels`: price last printed per size and store): never printed,
  the price changed, or pieces arrived since (only those are printed). Labels are marked when the
  print agent takes them; after the browser's own print, when the user says they came out. Printing
  fewer than needed leaves the size on the list.

## Consequences

- If the dollar rises and the shop rate is not moved, the store sells below its dollar price until
  it is. That is the owner's trade for not relabelling on every change.
- A changed price is charged at the till at once; the label on the piece is old until reprinted.
