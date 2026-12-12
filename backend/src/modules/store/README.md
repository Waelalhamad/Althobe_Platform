# Store Module

## Responsibility

كشخة's online store in Syria — ADR-024. Owns `store_listings` (which products the store shows,
under what address (`slug`, set once) and title), `store_settings` (contact details, the
announcement, pickup on/off) and `delivery_zones` (the owner's fee and time per governorate; the
governorates themselves are `governorates.ts`). Builds the public catalogue from the other
modules' services; has no copy of products, prices, photos or stock.

## Depends On

- catalogue — `productsWithVariants` (trusted)
- photos — `photosOfProducts`, `publicPhotoLink` (trusted)
- inventory — `freeQuantities` (trusted: on hand − held)
- locations — `allLocations` (the Syrian store and warehouses)
- currency — `listRates` (the SYP rate, for dollar prices)

## Used By

- `apps/store` (public): `GET /store/catalogue`, `GET /store/products/:slug`, `GET /store/photos/:id`,
  `GET /store/info`, `POST /store/cart`
- orders — `pricedPieces`, `deliveryZone`, `pickupOffered`, `sypRate` (trusted)
- the warehouse app, «إعدادات المتجر الإلكتروني» (`/store/settings`, `store.publish`)
- `http/store-pages.ts`: each page's head, `sitemap.xml`
- the warehouse app, the product page's «المتجر الإلكتروني» box (`/products/:id/store`)

## Important Rules

- A product is shown only if published, active (with its category) and with at least one active
  size that has a `RETAIL_SYP` price. Sizes without one are not offered.
- The public side never gets costs, wholesale prices, barcodes, SKUs or stock counts: only
  `IN` / `FEW` (1–2 left) / `OUT`.
- Dollar prices are the SYP price ÷ the owner's rate, rounded to the nearest whole dollar.
- A slug never changes once set; a clash gets `-2`, `-3` ….
