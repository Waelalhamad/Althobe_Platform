# ADR-021: Membership and points (العضوية والنقاط)

- Status: **Accepted**
- Date: 2026-12-05
- Builds on: ADR-013 (the ledger), ADR-014 (point of sale), ADR-016 (customers)

## Context

The owner wants a membership card for any store customer who asks for one: a number, a card
that the till scans, and points earned on every purchase and spent as a discount on a later
one. Owner's choices (2026-12-05):

- **Points now.** The rules are set on a settings page, not fixed in code.
- **One tier** («العضوية الذهبية» for everyone).
- **A card for any customer who asks.**
- **The Syrian store only.**
- **The card carries the number as a barcode and as a QR code.** The till's scanner reads both.

## Decision

### Members

- A new module, `loyalty`, owns `members`, `loyalty_entries` and `loyalty_settings`.
- A member is not a `party` (ADR-016). A party is a customer who owes money; a member collects
  points. They are kept apart.
- **Member number:** `KSH-000127` (Kashkha, the store's name on the card), from a sequence. It
  never changes or repeats.
- **The card's barcode (Code128) and QR code carry that text exactly.** Product barcodes are 13
  digits, so a scan beginning `KSH` is always a member.
- **Fields:**
  - **Required:** the Arabic name and a phone.
  - **Optional:** an English name, a birth date and notes.
  - The phone is kept as digits only and is unique.
- **Stopping a member:** a stopped member keeps their history. They can no longer earn or spend
  points.
- **Photo and printing:** the photo comes with the card in phase 2.

### Points

- **Settings (`loyalty_settings`, one row):**
  - **Enabled:** points on or off.
  - **Points per 1 $:** how many points each dollar paid earns.
  - **Point value:** USD cents per point.
  - **Minimum to spend:** the fewest points that can be spent at once.
- **Starting values:** 1 point per dollar, and a point worth 5 cents. That gives back 5%.
- **Earning:**
  - Points come from what the customer pays: the total after the discount, less the part paid
    with points. Cash and on account both count.
  - The count is rounded down to whole points.
- **Spending:**
  - Only with the member present, and only if points are enabled.
  - At least the minimum, at most their balance, and less than the invoice.
  - The points' value is taken off the invoice in SYP, at the sale's rate.
- **Refunds:**
  - Points earned on the returned part are taken back.
  - Points spent on the returned part come back as points, not cash.
  - Both use cumulative shares of the sale total, so returning everything reverses exactly.
  - A balance may go below zero this way. Points cannot be spent until it is positive again.
- **`loyalty_entries` is append-only:** `EARN · REDEEM · REVERSE · RETURN · ADJUST · REVALUE`.
  Each row carries:
  - the points and their USD value at that moment;
  - the sale, when there is one;
  - who made it.
- **Concurrency:** a sale with a member locks the member row. Two tills cannot spend the same
  points.

### The books

- **New accounts:** `2105` نقاط عضوية الزبائن (`LOYALTY_POINTS`, a liability) and `5216` تكلفة نقاط
  العضوية (`LOYALTY_EXPENSE`).
- **Sales and refunds post with the shift's entry** (ADR-014):
  - Points earned (net of those taken back): debit 5216, credit 2105.
  - Points spent (net of those given back): debit 2105. The sale still credits 4101 at its full
    price; the drawer holds only the cash part.
- **A manual adjustment or a change of point value posts at once:**
  - An adjustment posts its value between 5216 and 2105.
  - A new point value revalues every outstanding point: balance × (new − old).
  - So 2105 always equals the points held × the current point value.

### Permissions

- `members.manage`: register and edit members, and look them up. It goes to the store staff, the
  manager and the owner.
- `loyalty.settings`: change the rules and adjust a member's points by hand. It goes to the
  owner and the manager.
- Spending points at the till is part of `retail.sell`.

### The card and its printer (phase 2, 2026-12-05)

- **Drawn in the browser** (`apps/warehouse/src/card.ts`): both faces on a canvas at exactly
  1017 × 648 px, which is 85.6 × 54 mm at 300 dpi, one pixel per printer dot.
  - It follows the design sent with the Evolis files, using Kashkha's logo, emblem and Sadu band
    from the visual identity pack.
  - Every fixed text lives in `CARD_TEXT`: changing the design changes this file only.
  - The server renders nothing, and there is no headless Chrome on Railway.
- **The number is on the back twice:** a QR code and a Code128 barcode, both from `bwip-js`,
  which the label page already uses. Both were decoded from a rendered card (`zbarimg`) as
  `KSH-000002`.
- **The member's photo** is optional and stored in S3 under `members/`. The API serves the bytes
  itself, because an S3 link would taint the canvas and block exporting the card.
- **The name font:** HSDream, the design's face, is not in the app yet. The name is set in Somar
  Bold until the font file and its licence arrive.
- **The print agent** (`public/card-agent/card-agent.ps1`; since ADR-022 one agent serves every printer) is PowerShell, so nothing needs
  installing on the Windows PC beside the printer.
  - It listens on `localhost:9123` and answers only the system's address. Chrome's Private
    Network Access header is set.
  - `/print` needs a token that the PC makes once.
  - A repeated `jobId` never prints twice, and every job is logged.
  - It prints with the settings that worked in `print.ps1`.
  - `install-card-agent.bat` downloads it, makes the token and starts it at every log-on. It
    needs no administrator.
- **Not yet tried on the real printer:** the `evocom -status` flag names are a best reading of
  Evolis's names.

### Expiry and birthdays (phase 3, 2026-12-05)

Owner's choices: points expire after a year; birthday gift points; member offers and Libya later.

- **Expiry** (`expiry_months`, 12; 0 = never):
  - **First in, first out:** what was credited before the cutoff, less everything ever taken out
    (spent, taken back, expired), expires as an `EXPIRE` entry.
  - Running it again finds nothing more.
  - The value leaves 2105 back into 5216 in one entry per run.
  - The member page shows what expires within 30 days.
- **Birthday** (`birthday_points`, 100 = 5 $; 0 = none):
  - Active members whose birth month it is (Damascus time) get a `BIRTHDAY` entry, once a calendar
    year.
  - It posts 5216 → 2105 in one entry per run.
- **When:** both run by themselves (`runDaily`) a minute after start and every 6 hours after.
  - An advisory lock keeps runs one at a time, and each run is idempotent.
  - The entries are written in the name of whoever last set the points rules, else the first
    owner, because `created_by` is required and there is no system user.

## Consequences

- **The till scans a card like a piece:** `KSH…` opens the member.
- **The receipt shows:** the member, the points spent, the points earned and the new balance.
- **Not in phase 1:**
  - the card template and printing on the Evolis printer (phase 2);
  - points expiry, birthdays, member offers and Libya (phase 3).
