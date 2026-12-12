# ADR-024: كشخة's online store in Syria (المتجر الإلكتروني)

- Status: **Accepted** · phases 1 and 2 built (catalogue; cart and orders, 2026-12-12); later
  phases planned
- Date: 2026-12-09
- Builds on: ADR-012 (prices and rates), ADR-010 (photos), ADR-021 (membership), ADR-023 (a
  public كشخة page served by the API)
- Closes, when phase 2 lands: developer report F-12 (online orders)

## Context

The owner wants an online store for **كشخة** that serves **Syria** (2026-12-07). Owner's answers
(2026-12-08), and the choices the owner left to us ("اختار الأنسب", 2026-12-09):

| Question | Answer |
| --- | --- |
| Domain | **kashkha.sy** |
| Where orders are filled from | the Syrian store **or** the Syrian warehouse |
| Payment | **cash on delivery only**, to start |
| Delivery | every Syrian governorate, through a shipping company **not chosen yet** |
| Currency shown | the customer picks **Syrian pound (the new pound) or US dollar**; the rate is the owner's, from Settings |
| Pickup at the store | **yes** |
| Returns | **later**: not designed yet |
| Which location holds an order (our choice) | the **warehouse first**, then the store; a pickup order is held at the **store** |
| Who handles orders (our choice) | anyone given `orders.manage` (phase 2): owner and manager by default |

## Decision

### The same system, one more face

- The store is a **public page of the same server**, like the careers page (ADR-023):
  `apps/store` (Vite + React, Arabic RTL, كشخة's charcoal and bronze), served under `/shop/` on the
  system's domain and at `/` on **kashkha.sy** (`STORE_HOSTS`). One origin, so `/api/v1` needs no
  CORS, and there is one service to deploy.
- **Not Next.js** (the first plan said it): a second service and framework would buy server
  rendering, but the store has tens of products, not thousands. What search engines and WhatsApp
  previews need — a real title, description, image and product data in the HTML — the server
  writes into the page itself for every product address. `sitemap.xml` and `robots.txt` are
  served on the store's domain.
- No database of its own: products, prices, photos and stock are the system's own, so the store
  can never disagree with the till or the warehouse.

### What a product looks like in the store (`store` module, `store_listings`)

- A product (one design, ADR-011) is **hidden until published**. Publishing gives it an address
  (`/p/<slug>`, from its title, never changed afterwards), a **title** (default: the category and
  design, "ثوب سعودي · أبيض") and an optional **description**.
- Only `store.publish` publishes (owner and manager). Each change is audited.
- **Shown only if it can be sold:** published, the product and its category active, and a
  **Syrian retail price** (`RETAIL_SYP`, ADR-012). A size without a price is not offered.
- **Prices:** the price typed for the Syrian store, in pounds. The dollar price is that ÷ the
  owner's SYP rate, **rounded to the nearest whole dollar**. No SYP rate → dollars are not offered.
  The rate and the prices must be in the same pound (the new one) — the owner keeps both.
- **Stock:** what is free (on hand − held) across the Syrian branch's **store and warehouses**,
  shown only as «متوفر» / «آخر قطعة» or «آخر قطعتين» / «نفد». Quantities, costs, wholesale
  prices, barcodes and SKUs never leave the server.
- **Photos:** the product's photos, through `/api/v1/store/photos/:id`, which sends the browser
  on to a signed link of the private bucket (ADR-010) — only for a published product.

### Phase 1 — catalogue (built)

Browse by category, the product page with sizes and stock, the currency switch, and «اطلب عبر
واتساب» (a ready message with the product, size, price and link) to `STORE_WHATSAPP`, so the
store sells from its first day while the order flow is built.

### Phase 2 — cart and order, cash on delivery (built 2026-12-12)

The owner asked for the whole site at once (2026-12-11), so phase 2 shipped with a full redesign
of the store. As built, where it differs from the plan below:

- `orders` module: `online_orders`, `online_order_lines`, `online_order_events`. The `store`
  module owns `store_settings` (contact details, announcement, pickup) and `delivery_zones` (the
  owner's fee and time per governorate; the 14 governorates are a list in code).
- Holds use reservations with `order_id` = the order (inventory's trusted `holdOrder`,
  `releaseOrder`, `sellOrder`). A delivery is held warehouses first; a pickup, the store first.
- Statuses: NEW → CONFIRMED → SHIPPED (delivery) / READY (pickup) → DELIVERED, or CANCELLED.
  Confirming may set the delivery fee agreed with the customer.
- **Delivered = paid:** the held pieces leave as SALE from where they were held, and the goods
  total becomes a cash receipt of the store's **open shift** (`NO_OPEN_SHIFT` otherwise), so the
  drawer and the books get it like any till sale. The **courier keeps the delivery fee**; it is
  not our revenue. Press «تم التسليم» when the cash reaches the store.
- Not yet: the courier as a party, automatic release of stale orders (staff cancel).

The plan, as written before building:

- An `orders` module owns `online_orders`, `online_order_lines` and `online_order_events`
  (append-only), and `delivery_zones` (the 14 governorates, each with a fee and a time, set in
  Settings).
- Placing an order **holds** each piece with `reserveStock` (warehouse first, then store; the
  store for a pickup), so the last piece is never sold twice. An order not confirmed in time is
  released.
  - **Needs a rule change first:** today only warehouses take holds (`inventory.policy.ts`,
    "retail does not reserve", docs/inventory.md). Phase 2 allows holds at the store for online
    orders, and the till must then sell only what is free (on hand − held), so a piece held for
    a customer is not sold over the counter.
- New → confirmed (staff call or WhatsApp the customer) → prepared (pieces scanned, `issueStock`)
  → with the courier (waybill, ADR-022) → delivered and paid. Cancelling releases the hold.
- The shipping company is a **party** (ADR-016) that owes us the cash it collects until it hands
  it over, so any company can be named later with no code change.
- Brute-force and bot protection on the public order endpoint: rate limits, a hidden field, and
  the same phone ordering the same thing twice gets the first order back (as ADR-023).

### Phase 3 — customer and membership (planned)

Sign-in by phone with a code sent on WhatsApp; «طلباتي» with each order's status; a كشخة member
(ADR-021) with the same phone earns and spends points online.

### Later

Electronic payment (Sham Cash / Syriatel Cash), returns (the owner will decide the policy), the
ads pixel, and a Libyan store on the same base.

## Consequences

- The store is down when the system is down: one server. Acceptable at this size; the static
  files are small and the API runs next to the database.
- Search engines get server-written titles and product data, not fully rendered pages. If the
  catalogue grows to hundreds of products and search traffic matters, revisit.
