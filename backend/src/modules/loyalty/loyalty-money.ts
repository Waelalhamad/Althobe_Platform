// The points arithmetic (ADR-021), in whole points and USD cents. No floats.

/** Card text: KSH-000127. */
export const MEMBER_PREFIX = 'KSH';

export function memberCode(memberNo: number): string {
  return `${MEMBER_PREFIX}-${String(memberNo).padStart(6, '0')}`;
}

/**
 * The member number in a scanned or typed card: "KSH-000127", "ksh000127" or "127". A scanner
 * on an Arabic keyboard layout types other letters for K-S-H, so only the digits after a
 * letter prefix are trusted.
 */
export function memberNoOf(code: string): number | null {
  const m = /^\s*(?:[^\d\s-]{3}-?)?0*(\d{1,9})\s*$/u.exec(code);
  if (!m) return null;
  const no = Number(m[1]);
  return no > 0 ? no : null;
}

/** A card, not a piece: a product barcode is digits only, a card starts with three letters. */
export function isMemberCode(code: string): boolean {
  return /^\s*[^\d\s-]{3}-?\d{1,9}\s*$/u.test(code);
}

/** Whole points for what was paid (USD cents), rounded down. */
export function pointsEarned(paidBase: bigint, pointsPerUsd: number): number {
  if (paidBase <= 0n) return 0;
  return Number((paidBase * BigInt(pointsPerUsd)) / 100n);
}

/** USD cents `points` are worth. */
export function pointsValue(points: number, pointValueCents: number): bigint {
  return BigInt(points) * BigInt(pointValueCents);
}

/**
 * The part of `amount` that goes with refunding `now` more of a sale worth `total`, when
 * `before` was refunded already: cumulative shares, so refunding everything returns `amount`
 * exactly however it was split.
 */
export function refundShare(amount: bigint, total: bigint, before: bigint, now: bigint): bigint {
  if (amount === 0n || total <= 0n) return 0n;
  const upTo = (part: bigint) => (amount * (part > total ? total : part)) / total;
  return upTo(before + now) - upTo(before);
}

/**
 * Points that have expired by `cutoff`, first in first out: what was credited before the
 * cutoff, less everything ever taken out (spent, taken back, already expired). Running it again
 * gives 0, because the expiry it writes counts as taken out.
 */
export function pointsToExpire(creditedBefore: number, takenOut: number): number {
  return Math.max(0, creditedBefore - takenOut);
}

/** `months` before `now`, as a date: credits older than this expire. */
export function expiryCutoff(now: Date, months: number): Date {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}
