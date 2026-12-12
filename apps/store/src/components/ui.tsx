import { useState, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { formatPrice, photoSrc, type Price } from '../api';
import { BASE, href, linkClick } from '../router';
import { useShop } from '../shop';
import { MinusIcon, PlusIcon } from './icons';

/** A link inside the store: a real address, opened in place. */
export function Link({
  to,
  onNavigate,
  ...props
}: { to: string; onNavigate?: () => void } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a href={href(to)} onClick={linkClick(to, onNavigate)} {...props} />;
}

export const productPath = (slug: string) => `/p/${encodeURIComponent(slug)}`;

/** A product photo, or the emblem on sand while there is none; fades in when it arrives. */
export function Photo({
  id,
  alt,
  size = 'thumb',
  eager = false,
  className = '',
}: {
  id: string | null;
  alt: string;
  size?: 'full' | 'thumb';
  eager?: boolean;
  className?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  if (!id) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-sand-deep">
        <img src={`${BASE}kashkha-emblem.svg`} alt="" className="w-1/3 opacity-25" />
      </div>
    );
  }
  return (
    <img
      src={photoSrc(id, size)}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onLoad={() => setLoaded(true)}
      className={`h-full w-full object-cover transition duration-500 ${
        loaded ? 'opacity-100' : 'opacity-0'
      } ${className}`}
    />
  );
}

/** A price in the customer's currency. */
export function Money({ price, className = '' }: { price: Price; className?: string }) {
  const { currency } = useShop();
  return (
    <span className={`tabular whitespace-nowrap ${className}`}>{formatPrice(price, currency)}</span>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export function Notice({
  children,
  tone = 'bad',
  className = '',
}: {
  children: ReactNode;
  tone?: 'bad' | 'warn' | 'calm' | 'ok';
  className?: string;
}) {
  const tones = {
    bad: 'border-bad/20 bg-bad-soft text-bad',
    warn: 'border-warn/20 bg-warn-soft text-warn',
    calm: 'border-line bg-white text-ink-muted',
    ok: 'border-ok/20 bg-ok-soft text-ok',
  };
  return (
    <div
      role={tone === 'bad' ? 'alert' : undefined}
      className={`rounded-2xl border px-5 py-4 leading-7 ${tones[tone]} ${className}`}
    >
      {children}
    </div>
  );
}

/** − 2 + : how many, from 1 to `max`. */
export function Stepper({
  value,
  max,
  onChange,
  label,
  small = false,
}: {
  value: number;
  max: number;
  onChange: (n: number) => void;
  label: string;
  small?: boolean;
}) {
  const box = small ? 'h-9 w-9' : 'h-12 w-12';
  return (
    <div
      className="inline-flex items-center rounded-full border border-line bg-white"
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        className={`${box} flex items-center justify-center rounded-full text-lg text-charcoal transition hover:bg-sand disabled:opacity-30`}
        onClick={() => onChange(value + 1)}
        disabled={value >= max}
        aria-label="زيادة الكمية"
      >
        <PlusIcon />
      </button>
      <span
        className={`tabular min-w-8 text-center font-bold ${small ? 'text-base' : 'text-lg'}`}
        aria-live="polite"
      >
        {value}
      </span>
      <button
        type="button"
        className={`${box} flex items-center justify-center rounded-full text-lg text-charcoal transition hover:bg-sand disabled:opacity-30`}
        onClick={() => onChange(value - 1)}
        disabled={value <= 1}
        aria-label="إنقاص الكمية"
      >
        <MinusIcon />
      </button>
    </div>
  );
}

/** A page's title block: a small line above, the title, and one sentence. */
export function PageHeader({
  eyebrow,
  title,
  intro,
}: {
  eyebrow?: string;
  title: string;
  intro?: ReactNode;
}) {
  return (
    <header className="mb-8 sm:mb-10">
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h1 className="mt-1 text-3xl font-bold text-charcoal-dark sm:text-4xl">{title}</h1>
      {intro && <p className="mt-3 max-w-2xl leading-8 text-ink-muted">{intro}</p>}
    </header>
  );
}
