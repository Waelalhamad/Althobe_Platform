import { describe, expect, it } from 'vitest';
import { shopSypPrice, type Prices } from './catalogue.types.js';

// ADR-027: the store charges the dollar price in pounds, rounded up to 100 ل.س.

const prices = (p: Partial<Record<keyof Prices, bigint>>): Prices => ({
  retailUsd: p.retailUsd === undefined ? null : { amount: p.retailUsd, currency: 'USD' },
  retailSyp: p.retailSyp === undefined ? null : { amount: p.retailSyp, currency: 'SYP' },
  retailLyd: null,
  wholesale: null,
});

describe('the store’s pound price (ADR-027)', () => {
  it('converts the dollar price at the rate and rounds up to 100 ل.س', () => {
    // 35 $ × 144 = 5,040 → 5,100 ل.س
    expect(shopSypPrice(prices({ retailUsd: 3_500n }), '144')).toBe(510_000n);
    // Exactly on a hundred stays: 25 $ × 144 = 3,600
    expect(shopSypPrice(prices({ retailUsd: 2_500n }), '144')).toBe(360_000n);
    // A cent over still goes up: 25.01 $ × 144 = 3,601.44 → 3,700
    expect(shopSypPrice(prices({ retailUsd: 2_501n }), '144')).toBe(370_000n);
    // A rate with decimals: 10 $ × 143.5 = 1,435 → 1,500
    expect(shopSypPrice(prices({ retailUsd: 1_000n }), '143.5')).toBe(150_000n);
  });

  it('a pound price typed by hand wins; no price or no rate is no price', () => {
    expect(shopSypPrice(prices({ retailUsd: 3_500n, retailSyp: 499_900n }), '144')).toBe(499_900n);
    expect(shopSypPrice(prices({ retailSyp: 499_900n }), null)).toBe(499_900n);
    expect(shopSypPrice(prices({ retailUsd: 3_500n }), null)).toBeNull();
    expect(shopSypPrice(prices({}), '144')).toBeNull();
  });
});
