# ADR-033: A simpler till, a piece found without its barcode, and a folder of photos

- Status: **Accepted** · built 2026-12-26
- Date: 2026-12-26
- Builds on: ADR-010 (photos), ADR-014 (the till), ADR-026 (the kept copy), ADR-027 (pounds only)

## Context

The store's staff found the till hard. The worst of it: a piece whose label is gone or peeled could be
found only by typing its name as the system writes it. The store holds 1,724 sizes of 451 products,
none with a photo, and up to 21 thobes share one colour and size.

## Decision

### لاقي القطعة

- **Taps, not typing:** the kind, then questions about what anyone can see on the piece. Only what the
  store holds is offered.
- **The questions are chosen, not fixed** (`find-piece.ts`): the fabric first, then the colours it
  comes in, then the size, as the shop looks for a piece (asked 2026-12-27; the fabric used to be
  last); then whichever leaves the fewest pieces. A question that tells nothing apart is never asked.
  With 6 pieces or fewer it stops and shows them, each named by what makes it different. Zip and
  buttons are one question, «كيف الصدر؟», with drawings.
- On the store's real stock (27/12) every thobe is reached in about 4 taps, with at most 6 cards at
  the end.
- When an answer leaves one piece, it goes on the bill by itself. A notice says which, takes it back
  («مو هي؟ رجّعني») and prints a new barcode label for it.
- Words still work («قطري كحلي 56», with أ/ا, ة/ه and ٥/5 alike), and so does scanning a code there.
- It reads the till's kept copy (ADR-026), so it is instant and works without internet. The copy now
  carries what pieces look like: each option value once, and each piece pointing at its own. A sale
  takes its pieces off the copy at once.
- The exchange page finds the new piece the same way.

### The till

- The bill, what it comes to, and one green button: «دفع المبلغ كامل» records and prints.
- ~~«أعطاني مبلغ تاني» asks one question and shows the change.~~ Removed 2026-12-27, see below. Members, the discount, the last receipt and
  the shift are under «المزيد».
- The scanner's box says in words whether a scan would be heard.
- Key names are gone from the buttons: they confused people. The keys still work (F2, F4, Enter, Esc).

### صور المنتجات دفعة وحدة

- «الإعدادات ← صور المنتجات»: a folder whose files are named by product code
  (`<code>-main-2.jpg`) goes to its products. Shrunk in the browser as always; the first two photos of
  each product, or all. `ref` photos (a white card for the colour) are left out.
- `product_photos.source_name` keeps the file's name, so the same folder sent again adds only what is
  missing. Afterwards each product's main photo can be changed with a tap.

## Consequences

- The kept copy grows by about 50 KB.
- Colours beside their names are a hint only: they are the app's guess at the shop's own words.
- A piece the system does not have at the store cannot be found this way; the page says to call the
  manager. The count is what is wrong then.

## Amendment, 2026-12-27: no «كم أعطاك» before a sale

A scanner's extra Enter on the empty box opened «أعطاني مبلغ تاني», the next piece's barcode was typed
into the amount, and its Enter closed the sale: twice in one evening a receipt said 2,000,000,024,837
ل.س was paid, without that piece on it.

- The amount screen is gone, on the exchange page too. A cash sale is paid with exactly what is due.
- Enter on the empty scanner box does nothing. Only the green button and F4 pay.
- Selling on credit is its own box under «المزيد»: the customer, and optionally some cash, which must be
  less than the bill, so a barcode is refused.
- The server refuses a payment that would give back over 1,000 $ (`PAYMENT_TOO_HIGH`), for tills still
  on an older page.
