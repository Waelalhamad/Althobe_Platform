# ADR-026: The till sells without internet

- Status: **Accepted** · built 2026-12-21
- Date: 2026-12-21
- Builds on: ADR-014 (point of sale), ADR-022 (print agent), ADR-024 (online orders hold pieces)

## Context

The store loses its internet for hours at a time. The till needs the server for every scan and
every sale, so a customer at the counter cannot pay. The owner asked (2026-12-21) for the system to
keep working through an outage and to send everything when the internet is back, losing nothing.
Answers: **the store's till only** (receiving, transfers, counts and the books wait for the
internet); outages of **a few hours**; **no sales on account** offline.

A server in the store (a local database synchronised with Neon) was considered and refused: two
copies of the stock and the books to reconcile, a second machine to keep running.

## Decision

- **The page opens without internet.** A service worker (`apps/warehouse/public/sw.js`, no new
  dependency) keeps the app's page, its built files and the logo. The API is never cached.
  Who is logged in, the stores, the rates and the store's open shift are kept in `localStorage`
  (network first, the kept answer only when there is no internet; cleared on logout).
- **The store's pieces are kept on the till.** `GET /retail/offline-pack?locationId=` (`retail.sell`)
  gives every piece free at the store with a retail price: barcodes (own, external, SKU), name,
  price, how many; and today's rates. Kept in IndexedDB, refreshed every 5 minutes and when the
  till opens. Offline, a scan or the name search reads it; the pieces taken by sales still waiting
  are subtracted, so the till cannot sell what is not there.
- **Every sale has the till's own id** (`clientRef`, = the Idempotency-Key). Sent again — its
  answer was lost, or it was kept during an outage — the server returns the same receipt
  (`pos_sales.client_ref`, unique). This holds beyond the 24 h idempotency window.
- **Offline, the sale is kept first and sent later.** When a sale gets no answer (fetch fails), it
  is kept in IndexedDB with `offline: { soldAt, prices, rates }` and its receipt prints at once
  through the print agent (localhost) with a temporary number «م-1». Kept sales are sent oldest
  first when the `online` event fires and every 20 s.
- **What the server does with an offline sale:** the customer paid what the till showed, so it
  records the till's prices and rates and the moment it was sold (within its shift, never ahead),
  marked `offline`. Checks that stay: the shift is open, the stock is there (the ledger never goes
  below zero), payment covers the total. A rate more than a quarter off today's is refused
  (`OFFLINE_RATE_OFF`): a mistake, not a change. Cash only: no member, no account.
- **A sale the server refuses** (stock held by an online order meanwhile, the shift closed from
  another device) stays on the till, shown to a manager with the reason: send it again after
  fixing the cause, or drop it. The shift cannot be closed on that till while any of its sales is
  still kept.

## Consequences

- An outage costs the store nothing at the counter; the drawer and the books catch up on their own.
- Prices and rates of an offline sale are the till's: a price changed during the outage applies
  from the next online sale.
- Not offline: opening a shift, refunds, members' points, sales on account, everything outside the
  till. A till that never opened `/pos` online has nothing kept and cannot sell offline.
- The only rule that can stop an offline sale is the stock: the online store may hold the store's
  pieces during the outage. A manager resolves it (release the hold, or receive the piece).
