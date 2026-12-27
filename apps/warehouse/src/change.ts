// الباقي بعد البيع (ADR-035): arithmetic on the screen after a sale, never part of the sale.

/** Pounds, minor units. */
const LIRA = 100n;

/** The new pound's notes in use, largest first (2026). When the 1,000 comes, it is added here. */
const NOTES = [500n, 200n, 100n, 50n, 25n, 10n];

/**
 * What a customer likely hands over for `paid` (SYP minor units): the next amount made of the
 * largest note alone, or a round sum counted out of it.
 */
export function tendersFor(paid: bigint): bigint[] {
  const above = (step: bigint) => (paid / (step * LIRA) + 1n) * step * LIRA;
  const all = [NOTES[0]!, 1_000n, 5_000n].map(above);
  return [...new Set(all)].sort((a, b) => (a < b ? -1 : 1));
}

/** Large notes first, to make `amount`: «200 + 100»; null when no notes make it. */
export function notesFor(amount: bigint): { note: number; count: number }[] | null {
  if (amount % (5n * LIRA) !== 0n) return null;
  const make = (left: bigint, at: number): { note: number; count: number }[] | null => {
    if (left === 0n) return [];
    const note = NOTES[at];
    if (note === undefined) return null;
    // One less of a note when the rest cannot be made: 30 is three tens, not 25 and 5.
    for (let count = left / (note * LIRA); count >= 0n; count--) {
      const rest = make(left - count * note * LIRA, at + 1);
      if (rest) return count > 0n ? [{ note: Number(note), count: Number(count) }, ...rest] : rest;
    }
    return null;
  };
  return make(amount, 0);
}

/** Longer than any amount typed at the till, shorter than any barcode. */
export const MOST_DIGITS = 7;

/**
 * A key pressed while an amount is asked for. Digits are the amount until there are more than an
 * amount has, or something else comes: then all of it was a scan, and goes to the bill whole.
 */
export function keyIntoAmount(typed: string, key: string): { typed: string } | { scan: string } {
  if (!/^\d$/.test(key) || typed.length >= MOST_DIGITS) return { scan: typed + key };
  return { typed: typed + key };
}
