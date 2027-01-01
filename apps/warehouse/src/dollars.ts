// Paying in dollars (ADR-036): what the till shows. The server decides with the same rules
// (backend/src/modules/retail/pos-money.ts); a difference is refused there, never sold.

import type { PosSale } from './api';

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
export function poundsOwed(
  due: bigint,
  dollars: bigint,
  usd: bigint,
  rate: string,
  /** ADR-048: what dollars over the bill are bought at. */
  buyRate = rate,
): bigint {
  // ADR-044: below zero, dollars were given back for pounds.
  if (usd <= 0n) return due + toPounds(-usd, rate);
  if (usd >= dollars) return -(toPounds(usd - dollars, buyRate) / 1_000n) * 1_000n;
  const rounded = ((toPounds(dollars - usd, rate) + 9_999n) / 10_000n) * 10_000n;
  const exact = due - toPounds(usd, rate);
  if (exact < 0n) return 0n;
  return rounded < exact ? rounded : exact;
}

/** A bill in SYP minor units and in dollar cents, and the pounds an exchange already paid of it. */
export interface Bill {
  due: bigint;
  dollars: bigint;
  rate: string;
  buyRate?: string;
  already?: bigint;
}

/** The fewest dollar cents that settle the bill beside `pounds`; below zero, those it could give back. */
export function dollarsNeeded({ due, dollars, rate }: Bill, pounds: bigint): bigint {
  // `poundsOwed` never rises with the dollars, so the answer is found by halves.
  let short = -toDollars(pounds, rate) - 100n;
  let enough = dollars > 0n ? dollars : 0n;
  while (enough - short > 1n) {
    const half = short + (enough - short) / 2n;
    if (poundsOwed(due, dollars, half, rate) <= pounds) enough = half;
    else short = half;
  }
  return enough;
}

/**
 * ADR-044: where a bill stands after `pounds` and `dollars`, however they were paid: what is left, in
 * either money; or how the rest may go back, all in pounds, or in whole dollars and a few pounds.
 */
export function settle(
  bill: Bill,
  pounds: bigint,
  dollars: bigint,
): { left: { syp: bigint; usd: bigint } | null; back: { usd: bigint; syp: bigint }[] } {
  const paid = pounds + (bill.already ?? 0n);
  const over = (usd: bigint) =>
    paid - poundsOwed(bill.due, bill.dollars, usd, bill.rate, bill.buyRate);
  const syp = over(dollars);
  const needed = dollarsNeeded(bill, paid);
  if (syp < 0n) {
    // Rounded pounds leave 9.87 $ where the pieces differ by 10: whole dollars, when they come out even.
    const least = needed - dollars;
    const whole = ((least + 99n) / 100n) * 100n;
    return { left: { syp: -syp, usd: over(dollars + whole) === 0n ? whole : least }, back: [] };
  }
  if (syp === 0n) return { left: null, back: [] };
  const usd = ((dollars - needed) / 100n) * 100n;
  return {
    left: null,
    back: [{ usd: 0n, syp }, ...(usd > 0n ? [{ usd, syp: over(dollars - usd) }] : [])],
  };
}

/** No sale gives back more than 1,000 $: the server's rule. */
export const tooMuchBack = (syp: bigint, rate: string) => toDollars(syp, rate) > 100_000n;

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

/**
 * ADR-048: each payment of a receipt in pounds, as the customer's paper says it, in minor units (below
 * zero: money that went back). Dollars stand for what the pounds leave of the bill, so the paper adds up
 * though 20 $ settle 2,900 ل.س; of several, each at the sale's rate and the largest takes the rest.
 */
export function inPounds(
  sale: Pick<
    PosSale,
    'kind' | 'total' | 'onAccount' | 'pointsSyp' | 'change' | 'sypRate' | 'payments'
  >,
): { payment: PosSale['payments'][number]; syp: bigint }[] {
  const size = (n: bigint) => (n < 0n ? -n : n);
  const rows = sale.payments.map((payment) => {
    if (payment.currency === 'SYP') return { payment, syp: BigInt(payment.amount) };
    const base = BigInt(payment.base);
    const syp = toPounds(size(base), sale.sypRate);
    return { payment, syp: base < 0n ? -syp : syp };
  });
  const foreign = rows.filter((r) => r.payment.currency !== 'SYP');
  if (foreign.length) {
    const settled = BigInt(sale.total) - BigInt(sale.onAccount) - BigInt(sale.pointsSyp);
    const paid = (sale.kind === 'SALE' ? settled : -settled) + BigInt(sale.change);
    const most = foreign.reduce((a, b) => (size(b.syp) > size(a.syp) ? b : a));
    most.syp += paid - rows.reduce((sum, r) => sum + r.syp, 0n);
  }
  return rows;
}
