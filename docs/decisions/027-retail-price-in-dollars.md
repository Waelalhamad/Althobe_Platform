# ADR-027: The retail price is set in dollars; the store charges pounds

- Status: **Accepted** · built 2026-12-21 · converted at the shop's own rate since ADR-028
- Date: 2026-12-21
- Changed by ADR-036: the till takes dollars again, at the dollar price
- Changes: ADR-012 (Syrian retail was typed by hand in pounds), ADR-014 (the till took SYP, USD
  and TRY)

## Context

On 2026-12-21 none of the 1,657 sizes at the store had a selling price, so the till could sell
nothing. The owner said the price is the dollar, from the system; inside the store customers pay
in Syrian pounds only; the pound price must be a round number. Chosen: **round up to 100 ل.س**,
and **the till takes pounds only**.

## Decision

- **A new price list `RETAIL_USD`** (`retailUsd`, US cents): the retail price in Syria, set like
  every other price (per product, per size, or a filtered list at once; on a receipt's «+ صنف
  جديد»). Migration `20261221020000_retail_usd_price`.
- **One rule, `shopSypPrice`** (`catalogue.types.ts`): the store's pound price is
  - the pound price typed by hand (`retailSyp`), if there is one — an exception that wins;
  - else the dollar price × the owner's SYP rate, **rounded up to 100 ل.س** (never under the
    dollar price);
  - else none («ما إلها سعر»).
- The till (scan, sale, the offline copy of ADR-026) and the online store (listings, orders) all
  use it, so a price is the same everywhere. A change of rate changes every price at once; a sale
  keeps the price it was sold at.
- **The till takes Syrian pounds only:** the dollar and lira buttons are gone. The total shows
  its dollars for reference, and «🧮 حاسبة» converts dollars and pounds at the rate (exactly; the
  note says the shop price rounds up). The server still accepts other currencies (refunds of
  old sales, and the drawer counts, are unchanged).

## Consequences

- The owner prices in dollars once; the pound price follows the rate with no retyping.
- A pound price typed earlier keeps winning over the dollar price: remove it to follow the dollar.
- Libya (`retailLyd`) and wholesale (USD) are unchanged.
