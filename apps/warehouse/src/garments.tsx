import type { ReactNode } from 'react';

// Small drawings of what the shop sells, so a piece is chosen by looking, not by reading. A kind
// with no drawing of its own shows a plain tag. Colours come from the brand's tokens.

const THOBE = 'M31 8Q40 14 49 8L68 20 62 40 55 36 58 74H22L25 36 18 40 12 20Z';

const DRAWINGS: [RegExp, ReactNode][] = [
  [
    /طقم/,
    <>
      <path d={THOBE} />
      <path d="M31 9L24 42Q31 46 37 42V14ZM49 9L56 42Q49 46 43 42V14Z" className="fill-brand" />
    </>,
  ],
  [
    /ثوب|كلابية|جلابية/,
    <>
      <path d={THOBE} />
      <path d="M40 12V36" />
    </>,
  ],
  [
    /يلك|سديري|صدرية/,
    <>
      <path d="M28 10L20 16Q24 30 16 36V68Q28 74 37 68V30ZM52 10L60 16Q56 30 64 36V68Q52 74 43 68V30Z" />
      <path d="M22 52H31M49 52H58" />
    </>,
  ],
  [
    /فروة|جاكيت|كاط/,
    <>
      <path d="M30 8L10 22 6 62H18L20 44V74H60V44L62 62H74L70 22 50 8 40 30Z" />
      <path d="M30 8L38 34V74M50 8L42 34V74" strokeWidth="6" />
    </>,
  ],
  [
    /بشت|عباية/,
    <>
      <path d="M32 8L8 26 12 74H36V30ZM48 8L72 26 68 74H44V30Z" />
      <path d="M32 8L37 32V74M48 8L43 32V74" strokeWidth="5" className="stroke-warn" />
    </>,
  ],
  [
    /شال|شماغ|غترة|مطبوع/,
    <>
      <path d="M40 10L70 62 40 72 10 62Z" />
      <path d="M26 36H54M20 48H60M33 24L52 66M47 24L28 66" strokeWidth="2" />
    </>,
  ],
  [
    /عقال/,
    <g fill="none" strokeWidth="7">
      <ellipse cx="40" cy="34" rx="28" ry="12" />
      <ellipse cx="40" cy="48" rx="28" ry="12" />
    </g>,
  ],
  [
    /عطر|بخور/,
    <>
      <rect x="22" y="32" width="36" height="40" rx="7" />
      <path d="M34 32V22H46V32M32 14H48V22H32Z" />
    </>,
  ],
  [
    /ساعة/,
    <>
      <path d="M30 6H50L52 24H28ZM30 74H50L52 56H28Z" />
      <circle cx="40" cy="40" r="19" />
      <path d="M40 29V40L48 44" />
    </>,
  ],
  [/عكاز/, <path key="c" d="M30 24Q30 10 42 10 54 10 54 22V72" fill="none" strokeWidth="6" />],
  [
    /سيف/,
    <>
      <path d="M18 62Q50 54 64 10 70 46 26 70Z" />
      <path d="M12 54L30 74" strokeWidth="6" />
    </>,
  ],
  [/غمد/, <path key="g" d="M60 8Q66 44 26 72L18 62Q50 46 48 10Z" />],
];

export function KindDrawing({ kind, size = 64 }: { kind: string; size?: number }) {
  const drawing = DRAWINGS.find(([name]) => name.test(kind))?.[1] ?? (
    <>
      <path d="M12 40L40 12H66V38L38 66Z" />
      <circle cx="56" cy="22" r="4" />
    </>
  );
  return (
    <svg
      viewBox="0 0 80 80"
      width={size}
      height={size}
      aria-hidden
      className="shrink-0 fill-blush stroke-brand"
      strokeWidth="3"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {drawing}
    </svg>
  );
}

export const hasFrontDrawing = (value: string) => /^(سحاب (مدفون|ظاهر)|زر)/.test(value);

/** How a thobe closes, drawn from the front; null for a way with no drawing. */
export function FrontDrawing({ value }: { value: string }) {
  const placket = <path d="M33 22V66H47V22" />;
  const inside =
    value === 'سحاب مدفون' ? (
      <path d="M40 22V66" />
    ) : value === 'سحاب ظاهر' ? (
      <path d="M36 22V66M44 22V66M36 28H44M36 34H44M36 40H44M36 46H44M36 52H44M36 58H44" />
    ) : value === 'زر ملكي' ? (
      placket
    ) : /^زر/.test(value) ? (
      <>
        {placket}
        <circle cx="40" cy="32" r="3" />
        <circle cx="40" cy="44" r="3" />
        <circle cx="40" cy="56" r="3" />
      </>
    ) : null;
  if (!inside) return null;
  return (
    <svg
      viewBox="0 0 80 80"
      width="64"
      height="64"
      aria-hidden
      className="fill-none stroke-ink"
      strokeWidth="3"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d="M22 14Q40 26 58 14M22 14L8 30M58 14L72 30" />
      {inside}
    </svg>
  );
}

// The shop's own colour names. Only a hint beside the name, never instead of it: cloth differs from
// a screen. These are goods, not the app's look, so they are not brand tokens.
const TONES: [RegExp, string][] = [
  [/أوفوايت|اوفوايت/, '#efe9dc'],
  [/أسود|اسود/, '#1b1b1b'],
  [/أبيض|ابيض/, '#ffffff'],
  [/سكري/, '#f3ead7'],
  [/كحلي/, '#1f2a44'],
  [/نيلي|أزرق/, '#23408e'],
  [/سماوي/, '#9cc3dd'],
  [/بترولي/, '#33505e'],
  [/جوزي/, '#6b4a34'],
  [/شوكو/, '#3f2618'],
  [/بني/, '#5a3a24'],
  [/فضي/, '#b9bcc0'],
  [/حديدي/, '#4b5158'],
  [/رصاصي|رمادي/, '#7d8186'],
  [/زيتي/, '#4b5230'],
  [/عفني/, '#6f7350'],
  [/كموني/, '#8a6b3f'],
  [/عسلي|عسي/, '#b5762f'],
  [/جملي/, '#b98d5a'],
  [/ترابي/, '#a08a6b'],
  [/بيج/, '#d8c3a0'],
  [/قرميدي/, '#a4492f'],
  [/عنابي/, '#6d1a2b'],
  [/أحمر|احمر/, '#b3202a'],
  [/موزي/, '#e9d37a'],
  [/أصفر|اصفر/, '#e8c531'],
  [/ريشي/, '#8d9a9c'],
];

function toneOf(name: string): string | null {
  const tone = TONES.find(([word]) => word.test(name))?.[1];
  if (!tone) return null;
  // «سماوي رمادي»: one colour greyed, not two.
  if (/رمادي/.test(name) && !/^رمادي/.test(name)) return `color-mix(in srgb, ${tone} 55%, #7d8186)`;
  if (/غامق/.test(name)) return `color-mix(in srgb, ${tone} 72%, black)`;
  if (/كاشف|كشف|فاتح/.test(name)) return `color-mix(in srgb, ${tone} 65%, white)`;
  return tone;
}

/** One colour, or two side by side: «كحلي-جملي», «أسود_أحمر». Unknown names get none. */
export function Swatch({ name, className = '' }: { name: string; className?: string }) {
  const tones = name
    .split(/[-_/]/)
    .map(toneOf)
    .filter((t): t is string => t !== null);
  if (tones.length === 0) return null;
  const background =
    tones.length === 1 ? tones[0] : `linear-gradient(90deg, ${tones[0]} 50%, ${tones[1]} 50%)`;
  return (
    <span
      aria-hidden
      className={`block rounded-lg border border-stone ${className}`}
      style={{ background }}
    />
  );
}
