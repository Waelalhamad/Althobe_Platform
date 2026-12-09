import { describe, expect, it } from 'vitest';
import { slugify } from './store.schema.js';

describe('slugify', () => {
  it('joins Arabic words with hyphens and drops punctuation', () => {
    expect(slugify('ثوب سعودي · أبيض')).toBe('ثوب-سعودي-أبيض');
  });

  it('turns Arabic digits into 0–9 and drops vowel marks and the tatweel', () => {
    expect(slugify('طقم ٣ قِطَـع')).toBe('طقم-3-قطع');
  });

  it('lowercases Latin and never ends on a hyphen', () => {
    expect(slugify('  Kashkha Classic!! ')).toBe('kashkha-classic');
    expect(slugify('a '.repeat(60)).endsWith('-')).toBe(false);
  });

  it('falls back when nothing usable is left', () => {
    expect(slugify('···')).toBe('product');
  });
});
