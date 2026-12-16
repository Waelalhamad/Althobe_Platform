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

- **A fixed list of shelves per location** (`shelves`), asked for on 2026-12-16 so a shelf is
  never written two ways. One way of numbering: **aisle-cabinet-shelf(-slot)**, `A-2-3` (aisle A,
  cabinet 2, shelf 3), `A-2-3-1` with slots.
  - «الرفوف» (owner, `admin.locations.write`) numbers a location in one go: how many aisles
    (A…Z), cabinets per aisle, shelves per cabinet and slots per shelf. Running it again with more
    adds only what is missing. At most 2000 at once.
  - A shelf can be added by hand (Latin capitals and digits, `W-1`), given a word for what it
    holds («عطور»), or hidden — only once nothing is on it (`SHELF_NOT_EMPTY`).
  - Codes sort as numbers: `A-1-10` after `A-1-9`.
- **`product_shelves`**: which shelf of the list a product is on at a location, all its sizes
  together. Choosing again moves it; none takes it off. Each change is audited
  (`inventory.shelf.place`).
- It is a **note to find the pieces by, not a count**: stock is still counted per location by the
  ledger. Moving goods to another shelf in the same location changes nothing in the stock.
- **Who:** reading needs `inventory.view`; placing needs `inventory.receive` or
  `inventory.transfer` (whoever puts goods away). A user kept to one branch works only on its
  locations (F-04).
- **Where it shows:**
  - «الأرصدة»: a «الرف» column, chosen from the list in place; a shelf filter by shelf, cabinet
    (`A-2`) or aisle (`A`), and «بدون رف»; and «حط الظاهرين على رف» for everything the filters
    show.
  - The cashier's name search shows the store's shelf next to each piece.
- API: `GET /inventory/shelves?locationId=` · `POST /inventory/shelves/generate` ·
  `POST /inventory/shelves` · `PATCH /inventory/shelves/:id` · `GET /inventory/placements?locationId=`
  · `PUT /inventory/placements { locationId, productIds, shelfId | null }`.

## Consequences

- When goods move shelves, someone must change the shelf by hand; the system cannot know.
- Counted bins stay possible later: the shelf list is already their list; each would get a
  barcode and a count.
