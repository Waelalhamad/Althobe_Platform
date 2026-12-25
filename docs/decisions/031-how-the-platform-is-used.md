# ADR-031: Recording how the platform is used («استخدام المنصة»)

- Status: **Accepted** · built 2026-12-25
- Date: 2026-12-25

## Context

The owner wants to improve the platform from how people really use it, over time. What the database
already knew (sessions left open, corrections by hand) says where work goes wrong, but not which
pages are used, which messages people meet, or what does not print. Nearly everyone works in the
owner's account, so the account alone does not tell people apart.

## Decision

- **The app reports its own use:** a page opened, active time on it (nothing after a minute without a
  tap or a key), a refused request, a print that did not come out, a search that found nothing. It
  sends a batch every 30 seconds. A report never delays or fails the work itself.
- **Nothing typed is recorded.** Only names the app made: a page's route without ids, an error's code,
  a request without ids or query. The server refuses anything else by pattern, so a mistake in the
  app cannot leak a name, a phone or a barcode. No screenshots, no recording of keys.
- **By account and by computer.** Each browser keeps a random number, and the report shows it as
  «Edge · Windows», so three laptops in one account can be told apart.
- **Said to the staff:** «حسابي» tells everyone what is recorded and what is not. It serves to improve the
  platform, not to judge people.
- **Our own database, no outside service.** `usage_events` is kept 90 days. `usage_weeks` keeps each
  finished week's numbers for good, written three days after it ends.
- **A week is Saturday to Friday**, in Damascus.
- **Three suggestions a week**, from fixed rules with a floor each (`usage-summary.ts`): one account on
  three computers or more comes first; then what costs most, by how often it happened.
- Stock work comes from the inventory module's own services (`usageStats`, `countCorrections`), so weeks
  before the recording began show it too.
- **Who reads it:** `admin.usage`, the owner only.

## Consequences

- Until each person has an account, the report speaks of computers, not people.
- What a closing page had not sent waits in the browser for its next opening, and is dropped after
  three days. The numbers are for improving the platform; they are not accounts.
