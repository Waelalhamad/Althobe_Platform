// Paying in dollars (ADR-036): what the till shows. The server decides with the same rules
// (backend/src/modules/retail/pos-money.ts); a difference is refused there, never sold.

/** «144» → 144,000,000 millionths. */
function micros(rate: string): bigint {
  const [whole = '0', fraction = ''] = rate.split('.');
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0').slice(0, 6));
}
const half = (n: bigint, d: bigint) => (n * 2n + d) / (2n * d);
/** Dollar cents in SYP minor units, and back, at the shop's rate. */
export const toPounds = (cents: bigint, rate: string) => half(cents * micros(rate), 1_000_000n);
const toDollars = (syp: bigint, rate: string) => half(syp * 1_000_000n, micros(rate));

/** What a dollar price is in pounds at the shop: rounded up to 100 ل.س (ADR-027). */
export const shopPounds = (cents: bigint, rate: string) =>
  ((cents * micros(rate) + 9_999_999_999n) / 10_000_000_000n) * 10_000n;

/**
 * A price with `percent` on top, rounded up: to a cent in dollars, to 100 ل.س in pounds (ADR-037).
 * The dollar price when there is one, so the pounds follow it as they always do.
 */
export function withPercent(
  listed: { price: string | null; priceUsd: string | null },
  percent: number,
): { currency: 'SYP' | 'USD'; amount: string } {
  const up = (amount: string, step: bigint) => {
    const d = 100n * step;
    return (((BigInt(amount) * BigInt(100 + percent) + d - 1n) / d) * step).toString();
  };
  return listed.priceUsd
    ? { currency: 'USD', amount: up(listed.priceUsd, 1n) }
    : { currency: 'SYP', amount: up(listed.price!, 10_000n) };
}

/** The bill in dollar cents: the dollar prices, less a discount or points taken off its pounds. */
export function dollarsDue(
  lines: readonly { priceUsd: string | null; price: string; quantity: number }[],
  due: bigint,
  rate: string,
): bigint {
  let dollars = 0n;
  let pounds = 0n;
  for (const l of lines) {
    const n = BigInt(l.quantity);
    pounds += BigInt(l.price) * n;
    dollars += l.priceUsd ? BigInt(l.priceUsd) * n : toDollars(BigInt(l.price) * n, rate);
  }
  return dollars - toDollars(pounds - due, rate);
}

/** Pounds still owed once `usd` cents are paid; below zero, the pounds to give back. */
export function poundsOwed(due: bigint, dollars: bigint, usd: bigint, rate: string): bigint {
  if (usd === 0n) return due;
  if (usd >= dollars) return -(toPounds(usd - dollars, rate) / 1_000n) * 1_000n;
  const rounded = ((toPounds(dollars - usd, rate) + 9_999n) / 10_000n) * 10_000n;
  const exact = due - toPounds(usd, rate);
  if (exact < 0n) return 0n;
  return rounded < exact ? rounded : exact;
}

/**
 * ADR-038: the dollars left to owe on a bill of `due` pounds, or `dollars` cents, after `pounds` and
 * `usd` are paid. Pounds pay their share of the bill. Zero or less: nothing is left.
 */
export function leftInDollars(due: bigint, dollars: bigint, pounds: bigint, usd: bigint): bigint {
  if (due <= 0n || pounds >= due) return 0n;
  return dollars - usd - half(dollars * pounds, due);
}

/** Whole dollars likely handed over for more than `dollars` cents: the notes of 10, 50 and 100. */
export function dollarTenders(dollars: bigint): bigint[] {
  const above = [1_000n, 5_000n, 10_000n].map((step) => (dollars / step + 1n) * step);
  return [...new Set(above)].sort((a, b) => (a < b ? -1 : 1));
}
