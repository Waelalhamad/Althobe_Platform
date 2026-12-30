# ADR-043: Swapping a gifted piece («تبديل هدية»)

- Status: **Accepted** · built 2026-12-31
- Date: 2026-12-31
- Builds on: ADR-018 («تراجع»), ADR-019 (gifts), ADR-032 (exchanges)

## Context

A gift in the wrong size could only be undone («تراجع») and given again: the report then showed a gift
that never was, and a second one.

## Decision

- **«🔁 تبديل» on a gift**, and a link to it from the till's returns page: what came back, why, where, and
  what they took. One piece for one piece, or the same number of both. No money is part of it.
- **Stock moves both ways in one transaction.** The piece comes back at exactly the value it left with;
  the other leaves at the average cost of the place. 5212 then holds what they really have.
- **Where the swap happens** may be another location than the gift's. That is where both pieces move.
- **«عيب بالقطعة»:** what came back is written off as damage, and the same piece may be given again.
- **The gift** shows what they have now, and each swap with its day and reason. The recipient, the
  occasion and the day of the gift do not change.
- **A swap is put right by swapping back.** «تراجع» refuses half of a swap, and refuses a gifted piece
  that was already swapped, so it never comes back twice.
- **Permission:** `admin.gifts`, as giving. No limit of days.

## Consequences

- What comes back is a `GIFT` movement with a positive quantity: the sign check now allows it when
  it carries the swap's id in `transfer_id`. No new table.
