# Orders Module

## Responsibility

كشخة's online orders in Syria — ADR-024. Cash on delivery, delivered to a governorate or
collected at the branch. Owns `online_orders`, `online_order_lines`, `online_order_events`.

## Depends On

- store — `pricedPieces`, `deliveryZone`, `pickupOffered`, `sypRate` (trusted): what is sold,
  at what price, and where it delivers
- inventory — `holdOrder`, `releaseOrder`, `sellOrder`, `orderHolds` (trusted)
- retail — `recordOrderSale` (trusted): the delivered order as a receipt of the store's open shift
- locations — the Syrian store and warehouses
- catalogue — `variantsByIds`, for SKUs and barcodes on the staff page

## Used By

- `apps/store` (public): `POST /store/orders`, `GET /store/orders/:token`, `POST /store/orders/track`
- the warehouse app, «الطلبات» (`/orders`, `orders.manage`)

## Important Rules

- Placing an order holds every piece in the same transaction, or nothing is placed
  (`OUT_OF_STOCK`). A delivery is held warehouses first; a pickup, the store first.
- Prices are the store's at the moment of ordering, kept on the lines. Money is SYP minor units;
  dollars are only shown, at the rate kept on the order.
- NEW → CONFIRMED → SHIPPED / READY → DELIVERED, or CANCELLED from any open state. The order row
  is locked for every change, so it is delivered (sold) once.
- Delivering sells the held pieces from where they are held and records the goods total in the
  store's open shift; the courier keeps the delivery fee. Cancelling releases the holds.
- The customer's link is a random token; tracking needs the number and the phone together.
- The same phone sending the same pieces within 15 minutes gets the first order back.

## Tests

- `orders.int.test.ts`: phone forms, holds and their order, fees, refusals, repeats, a race for
  the last piece, tracking, the whole life of an order through the till, cancelling, the till
  refusing a held piece, search, permissions.
