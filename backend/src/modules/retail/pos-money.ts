import { divRoundHalfUp, EXPONENT, rateToMicros, type Currency } from '../../shared/money.js';

/** What the store drawer holds and is paid in (ADR-014). Change is always given in SYP. */
export const DRAWER_CURRENCIES = ['SYP', 'USD', 'TRY'] as const;
export type DrawerCurrency = (typeof DRAWER_CURRENCIES)[number];

/** Units of each currency per 1 USD; USD is 1. */
export type Rates = Partial<Record<Currency, string>>;

/**
 * `amount` (minor units of `currency`) in SYP minor units, through the dollar rates:
 * syp = amount × (SYP per USD ÷ currency per USD), rounded half away from zero.
 */
export function toSyp(amount: bigint, currency: DrawerCurrency, rates: Rates): bigint {
  if (currency === 'SYP') return amount;
  const syp = rateToMicros(rates.SYP!);
  const own = currency === 'USD' ? 1_000_000n : rateToMicros(rates[currency]!);
  return divRoundHalfUp(
    amount * syp * 10n ** BigInt(EXPONENT.SYP),
    own * 10n ** BigInt(EXPONENT[currency]),
  );
}

/** How a customer pays: notes into the drawer, or the shop's Sham Cash wallet (ADR-036). */
export const PAY_METHODS = ['CASH', 'SHAM_CASH'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

/** SYP minor units in USD cents at `rate`, rounded half away from zero. */
export function toDollars(syp: bigint, rate: string): bigint {
  return divRoundHalfUp(syp * 1_000_000n, rateToMicros(rate));
}

/** ل.س 100 and ل.س 10 in minor units: what a price rounds to, and the smallest note. */
const PRICE_STEP = 100_00n;
const SMALLEST_NOTE = 10_00n;

/**
 * ADR-036: the pounds still owed on a bill of `due` pounds, or `dollarsDue` dollars, once `usd` cents
 * were paid; below zero, the pounds to give back. A piece at 20 $ is 20 $ to whoever pays in dollars,
 * though its pound price was rounded up to 2,900: so what is left is the smaller of the two ways to
 * count it, and what is over is given back in notes there are.
 */
export function poundsOwed(
  due: bigint,
  dollarsDue: bigint,
  usd: bigint,
  rate: string,
  buyRate = rate,
): bigint {
  const pounds = (cents: bigint) => toSyp(cents, 'USD', { SYP: rate });
  // ADR-044: below zero, dollars were given back for pounds: they cost what they are worth.
  if (usd <= 0n) return due + pounds(-usd);
  if (usd >= dollarsDue) {
    // ADR-048: dollars over the bill are bought from the customer, at the buying rate.
    return -(toSyp(usd - dollarsDue, 'USD', { SYP: buyRate }) / SMALLEST_NOTE) * SMALLEST_NOTE;
  }
  const left = pounds(dollarsDue - usd);
  const rounded = ((left + PRICE_STEP - 1n) / PRICE_STEP) * PRICE_STEP;
  const exact = due - pounds(usd);
  if (exact < 0n) return 0n;
  return rounded < exact ? rounded : exact;
}

/**
 * ADR-038: a bill of `due` pounds, or `dollarsDue` dollars, on the account of a customer kept in
 * dollars, after `pounds` and `usd` were paid: the dollars left to owe, and the part of the bill's
 * pounds they stand for. Pounds pay their share of the bill, so half of it paid leaves half its
 * dollars, whatever its pound price was rounded to. Nothing left: both are zero.
 */
export function leftInDollars(
  due: bigint,
  dollarsDue: bigint,
  pounds: bigint,
  usd: bigint,
): { usd: bigint; syp: bigint } {
  const none = { usd: 0n, syp: 0n };
  if (due <= 0n || dollarsDue <= 0n || pounds >= due) return none;
  const left = dollarsDue - usd - divRoundHalfUp(dollarsDue * pounds, due);
  if (left <= 0n) return none;
  const syp = due - pounds - divRoundHalfUp(due * usd, dollarsDue);
  return { usd: left, syp: syp > 0n ? syp : 1n };
}

/**
 * Dollars to give back for part of a sale paid in dollars: its share to the nearest whole dollar,
 * never more than is left of what was paid.
 */
export function dollarsBack(paid: bigint, back: bigint, part: bigint, whole: bigint): bigint {
  const share = divRoundHalfUp(paid * part, whole * 100n) * 100n;
  const left = paid - back;
  return share < left ? share : left;
}

/**
 * Spreads an invoice discount over its lines in proportion to their totals, so each line knows
 * what it was really sold for (a refund gives back that, not the list price). The shares sum to
 * the discount exactly: the cents left by rounding down go to the largest remainders.
 */
export function netTotals(lineTotals: bigint[], discount: bigint): bigint[] {
  const subtotal = lineTotals.reduce((s, t) => s + t, 0n);
  if (discount === 0n || subtotal === 0n) return [...lineTotals];
  const shares = lineTotals.map((t) => (t * discount) / subtotal);
  const remainders = lineTotals.map((t, i) => ({ i, r: (t * discount) % subtotal }));
  let left = discount - shares.reduce((s, x) => s + x, 0n);
  remainders.sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i));
  for (const { i } of remainders) {
    if (left === 0n) break;
    shares[i]! += 1n;
    left -= 1n;
  }
  return lineTotals.map((t, i) => t - shares[i]!);
}

/**
 * What refunding `quantity` more pieces of a line gives back, when `already` were refunded
 * before: cumulative shares, so refunding every piece returns the line's net total exactly.
 */
export function refundValue(
  netTotal: bigint,
  sold: number,
  already: number,
  quantity: number,
): bigint {
  const upTo = (n: number) => (netTotal * BigInt(n)) / BigInt(sold);
  return upTo(already + quantity) - upTo(already);
}
