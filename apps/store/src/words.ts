// Arabic counted nouns: one, two, three-to-ten and eleven-up each take a different form.

export function countOf(n: number, forms: [one: string, two: string, few: string, many: string]) {
  if (n === 1) return forms[0];
  if (n === 2) return forms[1];
  const tail = n % 100;
  return tail >= 3 && tail <= 10 ? `${n} ${forms[2]}` : `${n} ${forms[3]}`;
}

export const productsCount = (n: number) => countOf(n, ['منتج واحد', 'منتجان', 'منتجات', 'منتجاً']);

export const piecesCount = (n: number) => countOf(n, ['قطعة واحدة', 'قطعتان', 'قطع', 'قطعة']);

/** Arabic text folded for search: no vowel marks, one alef, ه for ة, ي for ى. */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
}

const dateFormat = new Intl.DateTimeFormat('ar-SY-u-nu-latn', {
  day: 'numeric',
  month: 'long',
  hour: 'numeric',
  minute: '2-digit',
});

export const dateTime = (iso: string) => dateFormat.format(new Date(iso));
