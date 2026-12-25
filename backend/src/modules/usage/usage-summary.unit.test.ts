import { describe, expect, it } from 'vitest';
import {
  addWeeks,
  deviceLabel,
  suggestionsFor,
  weekOf,
  weekRange,
  type UsageSummary,
} from './usage-summary.js';

const quiet: UsageSummary = {
  week: '2026-12-19',
  recorded: true,
  views: 0,
  minutes: 0,
  pages: [],
  errors: [],
  prints: [],
  noResults: [],
  people: [],
  devices: [],
  sessions: [],
  scans: 0,
  typed: 0,
  corrections: 0,
};
const receive = (opened: number, left: number) => ({
  kind: 'RECEIVE',
  opened,
  done: opened - left,
  cancelled: 0,
  left,
  leftEmpty: left,
});

describe('weeks run Saturday to Friday in Damascus', () => {
  it('starts a week at midnight in Damascus, not in UTC', () => {
    expect(weekOf(new Date('2026-12-25T20:59:59Z'))).toBe('2026-12-19'); // Friday 23:59
    expect(weekOf(new Date('2026-12-25T21:00:00Z'))).toBe('2026-12-26'); // Saturday 00:00
  });

  it('gives a week its own range, and the next week begins where it ends', () => {
    const { from, to } = weekRange('2026-12-19');
    expect(from.toISOString()).toBe('2026-12-18T21:00:00.000Z');
    expect(to).toEqual(weekRange(addWeeks('2026-12-19', 1)).from);
  });
});

describe('deviceLabel', () => {
  it('names the browser and the system only', () => {
    expect(
      deviceLabel(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0',
      ),
    ).toBe('Edge · Windows');
    expect(deviceLabel(undefined)).toBe('متصفح · جهاز');
  });
});

describe('suggestionsFor', () => {
  it('suggests nothing in a quiet week', () => {
    expect(suggestionsFor(quiet)).toEqual([]);
    expect(suggestionsFor({ ...quiet, sessions: [receive(100, 4)], corrections: 4 })).toEqual([]);
  });

  it('puts one account on many computers first, then the costliest, three at most', () => {
    const list = suggestionsFor({
      ...quiet,
      people: [{ name: 'المالك', views: 9, minutes: 1, errors: 0, devices: 3 }],
      sessions: [receive(40, 10)],
      corrections: 20,
      errors: [
        { code: 'BARCODE_NOT_FOUND', page: '/pos', action: null, count: 4 },
        { code: 'BARCODE_NOT_FOUND', page: '/sessions/$sessionId', action: null, count: 4 },
      ],
    });
    expect(list).toEqual([
      { key: 'SHARED_ACCOUNT', count: 3, about: 'المالك' },
      { key: 'CORRECTIONS', count: 20 },
      { key: 'LEFT_OPEN', count: 10, of: 40 },
    ]);
  });

  it('adds up one error over the pages it came from', () => {
    const [first] = suggestionsFor({
      ...quiet,
      errors: [
        { code: 'NO_RETAIL_PRICE', page: '/pos', action: null, count: 3 },
        { code: 'BARCODE_NOT_FOUND', page: '/pos', action: null, count: 2 },
        { code: 'BARCODE_NOT_FOUND', page: '/balances', action: null, count: 2 },
      ],
    });
    expect(first).toEqual({ key: 'ERROR', count: 4, about: 'BARCODE_NOT_FOUND' });
  });
});
