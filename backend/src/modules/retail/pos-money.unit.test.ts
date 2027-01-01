import { describe, expect, it } from 'vitest';
import {
  dollarsBack,
  netTotals,
  poundsOwed,
  refundValue,
  toSyp,
  leftInDollars,
} from './pos-money.js';

// SYP 122 per dollar, TRY 41 per dollar.
const rates = { SYP: '122', USD: '1', TRY: '41' };

describe('POS money (ADR-014)', () => {
  it('values dollars and Turkish lira in Syrian pounds through the dollar rates', () => {
    expect(toSyp(10_000n, 'USD', rates)).toBe(1_220_000n); // 100.00 $ = 12,200.00 ل.س
    expect(toSyp(4_100n, 'TRY', rates)).toBe(12_200n); // 41.00 ₺ = 1 $ = 122.00 ل.س
    expect(toSyp(500n, 'SYP', rates)).toBe(500n);
  });

  it('rounds a Turkish-lira payment to the nearest Syrian piastre', () => {
    // 1.00 ₺ = 122 / 41 = 2.9756… ل.س
    expect(toSyp(100n, 'TRY', rates)).toBe(298n);
  });

  it('spreads a discount over the lines exactly, by size', () => {
    expect(netTotals([30_000n, 10_000n], 4_000n)).toEqual([27_000n, 9_000n]);
    const nets = netTotals([100n, 100n, 100n], 100n);
    expect(nets.reduce((s, n) => s + n, 0n)).toBe(200n);
    expect(netTotals([5_000n], 0n)).toEqual([5_000n]);
  });

  it('refunds pieces of a line in parts that add up to what the line was sold for', () => {
    // 3 pieces sold for 100 together: refunded one by one, they give back 33 + 33 + 34.
    const parts = [
      refundValue(100n, 3, 0, 1),
      refundValue(100n, 3, 1, 1),
      refundValue(100n, 3, 2, 1),
    ];
    expect(parts.reduce((s, p) => s + p, 0n)).toBe(100n);
    expect(refundValue(100n, 3, 0, 3)).toBe(100n);
  });
});

describe('paying in dollars (ADR-036), at 144 ل.س to the dollar', () => {
  const lira = (n: number) => BigInt(n) * 100n;
  const usd = (n: number) => BigInt(Math.round(n * 100));
  // Pieces of 20 $ and 30 $ are 2,900 and 4,400 ل.س: 7,300 together, which is 50.69 $ at the rate.
  const owed = (paid: number) => poundsOwed(lira(7_300), usd(50), usd(paid), '144');

  it('the dollar prices settle the bill, though the pounds were rounded up', () => {
    expect(owed(50)).toBe(0n);
    expect(owed(0)).toBe(lira(7_300));
  });
  it('part in dollars leaves the rest at the shop price of the rest', () => {
    expect(owed(20)).toBe(lira(4_400)); // 30 $ = 4,320, up to 4,400
    expect(owed(49)).toBe(lira(200)); // 144 up to 200, less than 7,300 − 7,056
  });
  it('more than the bill gives pounds back, in notes there are', () => {
    expect(owed(100)).toBe(-lira(7_200));
    expect(poundsOwed(lira(7_300), usd(49.3), usd(50), '144')).toBe(-lira(100)); // 100.80
  });
  it('what is over is bought at the buying rate; the bill itself is not (ADR-048)', () => {
    const at = (paid: number) => poundsOwed(lira(7_300), usd(50), usd(paid), '144', '140');
    expect(at(100)).toBe(-lira(7_000));
    expect([at(50), at(20), at(0), at(-10)]).toEqual([50, 20, 0, -10].map((paid) => owed(paid)));
  });
  it('dollars given back for pounds cost what they are worth, never less (ADR-044)', () => {
    expect(owed(-10)).toBe(lira(7_300 + 1_440));
    expect(owed(-0.01)).toBe(lira(7_300) + 144n);
  });
  it('gives part of the dollars back whole, and never more than were paid', () => {
    expect(dollarsBack(usd(50), 0n, lira(2_900), lira(7_300))).toBe(usd(20));
    expect(dollarsBack(usd(50), usd(20), lira(4_400), lira(7_300))).toBe(usd(30));
    expect(dollarsBack(usd(50), usd(45), lira(4_400), lira(7_300))).toBe(usd(5));
  });
});

describe('what is left to owe in dollars (ADR-038)', () => {
  const left = (pounds: number, usd: number) => {
    const l = leftInDollars(730_000n, 5_000n, BigInt(pounds) * 100n, BigInt(usd) * 100n);
    return [Number(l.usd) / 100, Number(l.syp) / 100];
  };
  it('is the dollar prices, less dollars paid and the share pounds paid', () => {
    expect(left(0, 0)).toEqual([50, 7_300]);
    expect(left(0, 20)).toEqual([30, 4_380]);
    expect(left(3_650, 0)).toEqual([25, 3_650]);
    expect(left(3_650, 25)).toEqual([0, 0]);
    expect(left(7_300, 0)).toEqual([0, 0]);
    expect(left(0, 60)).toEqual([0, 0]);
  });
});
