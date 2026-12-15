# ADR-025: Where pieces sit inside a location (الرف)

- Status: **Accepted** · built 2026-12-15
- Date: 2026-12-15
- Builds on: ADR-011 (category → product → variant), F-04 (branches)

## Context

The owner asked for a way to know exactly where the pieces are (2026-12-15). The balances already
say how many of each size are at each location (two warehouses and the store); they do not say on
which shelf. Two ways were offered:

- **a shelf per product per location**, typed by staff: «رف 3 - خانة B»;
- **counted bins**: every shelf a sub-location with its own barcode, scanned on every receipt and
  move, with stock counted per shelf.

The owner chose the first, for the warehouses and the store both.

## Decision

- **`product_shelves`** (inventory module): one shelf per product per location, up to 40
  characters, for all its sizes; who set it and when. Setting it again moves it; an empty shelf
  takes it off. Each change is audited (`inventory.shelf.set`).
- It is a **note to find the pieces by, not a count**: stock is still counted per location by the
  ledger. Moving goods to another shelf in the same location changes nothing in the stock.
- **Who:** reading needs `inventory.view`; writing needs `inventory.receive` or
  `inventory.transfer` (whoever puts goods away). A user kept to one branch works only on its
  locations (F-04).
- **Where it shows:**
  - «الأرصدة»: a «الرف» column, changed in place; a shelf filter, with «بدون رف»; and «حط الظاهرين
    على رف» to put everything the filters show on one shelf at once.
  - The cashier's name search shows the store's shelf next to each piece.
- `GET /inventory/shelves?locationId=` · `PUT /inventory/shelves { locationId, productIds, shelf }`.

## Consequences

- When goods move shelves, someone must change the shelf by hand; the system cannot know.
- Counted bins stay possible later: the word «Bin» stays reserved (docs/domain.md), and shelves
  typed now can become their names.
