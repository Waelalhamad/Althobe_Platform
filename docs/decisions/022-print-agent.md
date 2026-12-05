# ADR-022: One print agent for every printer

- Status: **Accepted**
- Date: 2026-12-05
- Replaces: the card-only agent of ADR-021 (phase 2) and, where the agent is installed, the
  kiosk-printing shortcut for the till (2026-11-21)

## Context

The business prints on four kinds of printer:

| Printer | What it prints | Size |
| --- | --- | --- |
| Xprinter XP-T80Q | till receipts | 80 mm roll |
| Xprinter XP-365B | barcode labels | 50 × 30 mm |
| Xprinter XP-480B | waybills | 100 × 150 mm |
| Evolis Primacy 2 | membership cards | CR80, both sides |

Each needed its own setup. A browser in kiosk mode prints only to the default printer, so one
laptop with two printers could not send each paper to its own printer without a dialog.

## Decision

- **One agent per laptop** (`public/printers/althobe-print-agent.ps1`), installed by
  `install-printers.bat`.
  - It is PowerShell, so nothing needs installing, and it needs no administrator.
  - It listens on `localhost:9123` and answers only the system's address. It sends Chrome's
    Private Network Access header.
  - A token, made once per laptop, is pasted once per browser.
  - A repeated `jobId` never prints twice, and every job is logged.
- **Choosing by hand (2026-12-05):** the Xprinter driver may name the receipt printer by its
  class (XP-80C, POS-80) rather than its model. Two things handle this:
  - The receipt pattern is wider.
  - «الطابعات» lists every printer installed on the laptop, so a printer can be picked for each
    role. `POST /config` saves the choice in `printers.json`.
- **Roles, not printer names:** `receipt` · `labels` · `waybill` · `card`. Each role finds its
  printer by model (`T80`, `365`, `480`, `Evolis`). `printers.json` beside the agent can name
  another printer.
- **The app sends images at the printer's own dots:** 203 dpi on the Xprinters, 300 on the Evolis.
  - `print.ts` draws what is on screen with `html-to-image` at exactly the paper's size in dots.
    Even one dot of scaling blurs a barcode.
  - For the thermal heads, the image is made black or white.
  - A waybill longer than 150 mm is cut into labels.
  - A 72 mm receipt is centred on the 80 mm roll.
  - The agent prints each page on a paper of exactly that size, with no margins.
- **Without an agent**, or with no printer for the role, the browser's print dialog is used as
  before. An agent whose printer is there but not ready (no paper, cover open) is an error, not
  a fallback.
- **«الإعدادات ← الطابعات»** shows what this laptop has, holds the token, and prints a test page
  on each printer.
- **New dependency:** `html-to-image` 1.11.13 (MIT, no dependencies). It turns the existing
  HTML layouts into images, so none of them is drawn a second time.

## Consequences

- **Tests:**
  - The agent has `-DryRun`, which saves pages instead of printing. With it,
    `e2e/printers.spec.ts` covers the test pages, a waybill, product labels and a till receipt.
  - The pages came out at the exact dot sizes, 400 × 240 and 799 × 1199, and their barcodes
    decode.
- **Not yet tried on a real Windows laptop and printers.** The Evolis status flags are still a
  best reading.
