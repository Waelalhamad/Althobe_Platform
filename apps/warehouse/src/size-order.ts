const LETTER_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'XXXXL', 'XXXXXL'];

/** 52 before 54, S before M before XL; «3XL» with XXXL. Numbers first. */
export function bySize(a: string, b: string): number {
  const rank = (size: string) => {
    const s = size.trim().toUpperCase();
    if (/^\d+$/.test(s)) return Number(s);
    const n = /^([2-9])XL$/.exec(s);
    const at = LETTER_SIZES.indexOf(n ? `${'X'.repeat(Number(n[1]))}L` : s);
    return at < 0 ? 100_000 : 10_000 + at;
  };
  return rank(a) - rank(b) || a.localeCompare(b, 'ar', { numeric: true });
}
