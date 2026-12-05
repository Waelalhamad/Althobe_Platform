# Loyalty Module

## Responsibility

Store members and their points (ADR-021): the member list with a card number, the points
rules, every point earned and spent, and what the points are worth in the books.

## Depends On

- `accounting`: `postLoyalty`, for a hand adjustment or a new point value, posted at once.

## Used By

- `retail`: `salePoints` / `recordSale`, `refundPoints` / `recordRefund`, `shiftPoints` and
  `membersByIds`, all in the till's own transaction.
- the warehouse app: «الأعضاء» (`/members`), «العضوية والنقاط» (`/settings/loyalty`), and the
  member box at the till.

## Important Rules

- **Card:** `KSH-000127`, from `member_no_seq`. The card carries it as a barcode and a QR code. A
  scan of three letters, a dash and digits is a card; a product barcode is digits only.
- **Entries:**
  - `loyalty_entries` is append-only, and a balance is the sum of its points.
  - A sale or refund writes its entries after its receipt exists (`sale_id` is a foreign key).
- **Earning and spending:**
  - Points are earned on what is paid: after the discount, and less the part paid with points.
  - At least the minimum may be spent, at most the balance, and worth less than the bill.
- **Refunds:** use cumulative shares of the sale total, so returning everything reverses
  exactly. The spent points come back as points.
- **Locking:** a sale or refund with a member locks the member row.
- **The books:** 2105 equals the points held × the point value. Sales and refunds post with
  their shift. A new value or a hand adjustment posts at once.
- **Points arithmetic** lives in `loyalty-money.ts`, in whole points and USD cents.

- **The card photo** is optional, in S3 under `members/`. `photo()` returns the bytes rather
  than a link, because the card is drawn on a canvas.

## Main Services

```
getSettings  updateSettings  createMember  updateMember  listMembers  getMember
findByCard  adjustPoints  uploadPhoto  photo  runDaily (expiry and birthdays)
salePoints  recordSale  refundPoints  recordRefund  shiftPoints  membersByIds
```

## Tests

- `loyalty-money.unit.test.ts`: card numbers, card vs barcode, earning, refund shares.
- `loyalty.int.test.ts`:
  - registering and finding members, and the refusals;
  - earning and spending at the till, and the refusals: too many, too few, more than the bill,
    a stopped member, points turned off;
  - a failed sale leaving points untouched, and two tills spending the same points;
  - refunds;
  - the shift entry, a revaluation, and a hand adjustment.
- `apps/warehouse/e2e/membership.spec.ts`: scan a card, earn points, then spend them on the
  next bill.
