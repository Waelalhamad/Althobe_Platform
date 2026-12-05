import { describe, expect, it } from 'vitest';
import {
  expiryCutoff,
  isMemberCode,
  memberCode,
  memberNoOf,
  pointsEarned,
  pointsToExpire,
  pointsValue,
  refundShare,
} from './loyalty-money.js';

describe('the card number (ADR-021)', () => {
  it('reads KSH-000127 however the scanner or the clerk typed it', () => {
    expect(memberCode(127)).toBe('KSH-000127');
    expect(memberNoOf('KSH-000127')).toBe(127);
    expect(memberNoOf('ksh000127')).toBe(127);
    expect(memberNoOf('نسا-000127')).toBe(127); // Arabic keyboard layout
    expect(memberNoOf('127')).toBe(127);
    expect(memberNoOf('KSH-000000')).toBeNull();
    expect(memberNoOf('KSH-12a')).toBeNull();
  });

  it('tells a card from a product barcode', () => {
    expect(isMemberCode('KSH-000127')).toBe(true);
    expect(isMemberCode('نسا-000127')).toBe(true);
    expect(isMemberCode('2000000000017')).toBe(false);
    expect(isMemberCode('127')).toBe(false);
  });
});

describe('points arithmetic (ADR-021)', () => {
  it('earns whole points on what was paid, rounded down', () => {
    expect(pointsEarned(2_000n, 1)).toBe(20);
    expect(pointsEarned(1_999n, 1)).toBe(19);
    expect(pointsEarned(1_050n, 2)).toBe(21);
    expect(pointsEarned(0n, 1)).toBe(0);
    expect(pointsEarned(-500n, 1)).toBe(0);
    expect(pointsValue(20, 5)).toBe(100n);
  });

  it('splits a refund in cumulative shares that add up exactly', () => {
    // 19 points earned on a sale of 3 equal parts, returned one part at a time.
    const parts = [1n, 1n, 1n];
    let before = 0n;
    const shares = parts.map((p) => {
      const s = refundShare(19n, 3n, before, p);
      before += p;
      return s;
    });
    expect(shares).toEqual([6n, 6n, 7n]);
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(19n);
    expect(refundShare(0n, 3n, 0n, 1n)).toBe(0n);
  });
});

describe('expiry (ADR-021, phase 3)', () => {
  it('expires what was credited before the cutoff and not yet taken out, once', () => {
    // 29 credited long ago, 20 spent: 9 expire. Once written, they count as taken out.
    expect(pointsToExpire(29, 20)).toBe(9);
    expect(pointsToExpire(29, 29)).toBe(0);
    // Spent more than the old credits (out of newer ones): nothing old is left.
    expect(pointsToExpire(10, 25)).toBe(0);
  });

  it('counts the period back from now in months', () => {
    expect(expiryCutoff(new Date('2027-12-05T10:00:00Z'), 12).toISOString()).toBe(
      '2026-12-05T10:00:00.000Z',
    );
  });
});
