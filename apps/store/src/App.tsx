import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import {
  api,
  errorText,
  formatPrice,
  photoSrc,
  type Card,
  type Catalogue,
  type Currency,
  type Product,
  type Size,
} from './api';

// Two screens, so no router: the catalogue (/) and one product (/p/<slug>). Under /shop on the
// system's domain; at / on kashkha.sy (the server maps it).
const BASE = '/shop/';
const underBase = () => /^\/shop(\/|$)/.test(window.location.pathname);
const prefix = () => (underBase() ? '/shop' : '');

function slugFromUrl(): string | null {
  const path = window.location.pathname.slice(prefix().length);
  const match = /^\/p\/([^/]+)\/?$/.exec(path);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

const hrefFor = (slug: string | null) =>
  slug ? `${prefix()}/p/${encodeURIComponent(slug)}` : `${prefix()}/`;

const HOME_TITLE = 'كشخة — الثوب العربي الأصيل في سوريا';

export function App() {
  const [slug, setSlug] = useState(slugFromUrl);
  const [currency, setCurrency] = useState<Currency>(() =>
    localStorage.getItem('kashkha.currency') === 'USD' ? 'USD' : 'SYP',
  );
  const catalogue = useLoad(api.catalogue, 'catalogue');

  useEffect(() => {
    const onPop = () => setSlug(slugFromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = (next: string | null) => {
    window.history.pushState(null, '', hrefFor(next));
    setSlug(next);
    if (!next) document.title = HOME_TITLE;
    window.scrollTo({ top: 0 });
  };
  const pick = (c: Currency) => {
    localStorage.setItem('kashkha.currency', c);
    setCurrency(c);
  };
  const dollars = catalogue.data?.dollars ?? false;
  const shown: Currency = dollars ? currency : 'SYP';

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-10 bg-charcoal text-white shadow">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <a href={hrefFor(null)} onClick={link(() => go(null))} aria-label="كشخة — الرئيسية">
            <img src={`${BASE}kashkha-logo.svg`} alt="كشخة" className="h-11 w-auto" />
          </a>
          {dollars && (
            <div
              className="flex rounded-full bg-white/10 p-1 text-sm font-semibold"
              role="group"
              aria-label="العملة"
            >
              {(['SYP', 'USD'] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => pick(c)}
                  aria-pressed={shown === c}
                  className={`rounded-full px-4 py-1.5 ${
                    shown === c ? 'bg-bronze text-white' : 'text-white/80'
                  }`}
                >
                  {c === 'SYP' ? 'ل.س' : '$ دولار'}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        {catalogue.error !== undefined && <Notice>{errorText(catalogue.error)}</Notice>}
        {slug ? (
          <ProductScreen
            key={slug}
            slug={slug}
            currency={shown}
            whatsapp={catalogue.data?.whatsapp ?? null}
            onBack={() => go(null)}
          />
        ) : (
          <CatalogueScreen catalogue={catalogue.data} currency={shown} onOpen={go} />
        )}
      </main>

      <footer className="bg-charcoal text-white/80">
        <div className="mx-auto grid max-w-6xl gap-2 px-4 py-6 text-sm sm:grid-cols-3">
          <p>🚚 توصيل لكل المحافظات السورية</p>
          <p>💵 الدفع عند الاستلام</p>
          <p>🏬 أو استلم من فرع كشخة</p>
        </div>
        <p className="pb-5 text-center text-xs text-white/50">كشخة · من الثوب العربي</p>
      </footer>
    </div>
  );
}

// ─── The catalogue ─────────────────────────────────────────────────────────────────────────

function CatalogueScreen({
  catalogue,
  currency,
  onOpen,
}: {
  catalogue: Catalogue | undefined;
  currency: Currency;
  onOpen: (slug: string) => void;
}) {
  const [category, setCategory] = useState<string | null>(null);
  const products = useMemo(
    () => catalogue?.products.filter((p) => !category || p.category.id === category) ?? [],
    [catalogue, category],
  );

  return (
    <>
      <section className="mb-6 rounded-3xl bg-charcoal-dark px-6 py-8 text-white">
        <p className="text-sm font-semibold text-bronze">أناقة من الأصل</p>
        <h1 className="mt-2 text-3xl font-bold sm:text-4xl">ثوبك العربي، لعند باب بيتك</h1>
        <p className="mt-3 max-w-2xl text-white/80">
          اختار الموديل والقياس، ومنوصلك لأي محافظة بسوريا. بتدفع لما تستلم.
        </p>
      </section>

      {!catalogue && <p className="text-ink-muted">عم نحمّل الموديلات…</p>}

      {catalogue && catalogue.categories.length > 1 && (
        <nav className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1" aria-label="الأصناف">
          <Chip active={category === null} onClick={() => setCategory(null)}>
            الكل
          </Chip>
          {catalogue.categories.map((c) => (
            <Chip key={c.id} active={category === c.id} onClick={() => setCategory(c.id)}>
              {c.name}
            </Chip>
          ))}
        </nav>
      )}

      {catalogue?.products.length === 0 && (
        <Notice tone="calm">عم نجهّز الموديلات. ارجع زورنا قريباً.</Notice>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
        {products.map((p) => (
          <ProductCard key={p.slug} card={p} currency={currency} onOpen={onOpen} />
        ))}
      </div>
    </>
  );
}

function ProductCard({
  card,
  currency,
  onOpen,
}: {
  card: Card;
  currency: Currency;
  onOpen: (slug: string) => void;
}) {
  return (
    <a
      href={hrefFor(card.slug)}
      onClick={link(() => onOpen(card.slug))}
      className="group overflow-hidden rounded-2xl border border-stone bg-white shadow-sm transition hover:border-bronze hover:shadow-md"
    >
      <div className="relative aspect-[3/4] bg-sand">
        <Photo id={card.photoId} alt={card.title} />
        {!card.available && (
          <span className="absolute top-2 start-2 rounded-full bg-charcoal/85 px-3 py-1 text-xs font-semibold text-white">
            نفد
          </span>
        )}
      </div>
      <div className="p-3">
        <p className="text-xs text-ink-muted">{card.category.name}</p>
        <h2 className="mt-0.5 line-clamp-2 font-bold text-charcoal">{card.title}</h2>
        <p className="mt-1 font-semibold text-bronze-dark">
          {card.priceFrom && <span className="text-xs font-normal text-ink-muted">من </span>}
          {formatPrice(card.price, currency)}
        </p>
      </div>
    </a>
  );
}

// ─── One product ───────────────────────────────────────────────────────────────────────────

function ProductScreen({
  slug,
  currency,
  whatsapp,
  onBack,
}: {
  slug: string;
  currency: Currency;
  whatsapp: string | null;
  onBack: () => void;
}) {
  const { data: product, error } = useLoad(async () => api.product(slug), slug);
  const [photo, setPhoto] = useState(0);
  const [size, setSize] = useState<Size | null>(null);

  useEffect(() => {
    if (!product) return;
    document.title = `${product.title} | كشخة`;
    // One size only: nothing to choose.
    if (product.sizes.length === 1 && product.sizes[0]!.availability !== 'OUT') {
      setSize(product.sizes[0]!);
    }
  }, [product]);

  const back = (
    <a
      href={hrefFor(null)}
      onClick={link(onBack)}
      className="mb-4 inline-block text-bronze-dark hover:underline"
    >
      → كل الموديلات
    </a>
  );
  if (error !== undefined) {
    return (
      <>
        {back}
        <Notice>{errorText(error)}</Notice>
      </>
    );
  }
  if (!product) return <p className="text-ink-muted">عم نحمّل…</p>;

  const current = product.photos[photo] ?? null;
  const soldOut = product.sizes.every((s) => s.availability === 'OUT');

  return (
    <>
      {back}
      <div className="grid gap-6 md:grid-cols-2 md:gap-10">
        <div>
          <div className="aspect-[3/4] overflow-hidden rounded-3xl border border-stone bg-white">
            <Photo id={current?.id ?? null} alt={product.title} size="full" />
          </div>
          {product.photos.length > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto">
              {product.photos.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPhoto(i)}
                  aria-label={`الصورة ${i + 1}`}
                  className={`h-20 w-16 shrink-0 overflow-hidden rounded-xl border-2 ${
                    i === photo ? 'border-bronze' : 'border-transparent'
                  }`}
                >
                  <Photo id={p.id} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <p className="text-sm text-ink-muted">{product.category.name}</p>
          <h1 className="mt-1 text-3xl font-bold text-charcoal">{product.title}</h1>
          <p className="mt-3 text-2xl font-bold text-bronze-dark">
            {formatPrice(size?.price ?? product.price, currency)}
          </p>

          <h2 className="mt-6 font-semibold text-charcoal">اختار القياس</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {product.sizes.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={s.availability === 'OUT'}
                onClick={() => setSize(s)}
                aria-pressed={size?.id === s.id}
                className={`min-w-14 rounded-xl border-2 px-4 py-2 text-lg font-semibold transition ${
                  size?.id === s.id
                    ? 'border-bronze bg-bronze text-white'
                    : 'border-stone bg-white text-charcoal hover:border-bronze'
                } disabled:cursor-not-allowed disabled:border-stone disabled:bg-sand disabled:text-ink-muted/50 disabled:line-through`}
              >
                {s.size ?? 'قياس واحد'}
              </button>
            ))}
          </div>
          {size?.availability === 'FEW' && (
            <p className="mt-2 text-sm font-semibold text-warn">
              {size.left === 1 ? 'آخر قطعة بهالقياس' : 'آخر قطعتين بهالقياس'}
            </p>
          )}
          {soldOut && (
            <p className="mt-2 text-sm font-semibold text-bad">
              هالموديل نفد حالياً. راسلنا ومنخبّرك لما يرجع.
            </p>
          )}

          <OrderButton product={product} size={size} currency={currency} whatsapp={whatsapp} />

          {product.description && (
            <p className="mt-6 whitespace-pre-line leading-8 text-ink">{product.description}</p>
          )}
          {product.options.length > 0 && (
            <dl className="mt-6 divide-y divide-stone rounded-2xl border border-stone bg-white">
              {product.options.map((o) => (
                <div key={o.group} className="flex justify-between gap-4 px-4 py-2.5">
                  <dt className="text-ink-muted">{o.group}</dt>
                  <dd className="font-semibold text-charcoal">{o.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <ul className="mt-6 space-y-1.5 text-sm text-ink-muted">
            <li>🚚 توصيل لكل المحافظات السورية</li>
            <li>💵 الدفع عند الاستلام</li>
            <li>🏬 فيك تستلم من فرع كشخة</li>
          </ul>
        </div>
      </div>
    </>
  );
}

/** Phase 1 (ADR-024): the order goes by WhatsApp, with everything the team needs already typed. */
function OrderButton({
  product,
  size,
  currency,
  whatsapp,
}: {
  product: Product;
  size: Size | null;
  currency: Currency;
  whatsapp: string | null;
}) {
  if (!whatsapp) return null;
  const soldOut = product.sizes.every((s) => s.availability === 'OUT');
  const text = [
    'مرحبا، بدي اطلب من كشخة:',
    product.title,
    size ? `القياس: ${size.size ?? 'قياس واحد'}` : null,
    `السعر: ${formatPrice(size?.price ?? product.price, currency)}`,
    window.location.href,
  ]
    .filter(Boolean)
    .join('\n');
  const href = `https://wa.me/${whatsapp}?text=${encodeURIComponent(text)}`;
  const needsSize = !soldOut && !size;

  return (
    <>
      <a
        href={needsSize ? undefined : href}
        target="_blank"
        rel="noopener"
        aria-disabled={needsSize}
        className={`mt-6 flex w-full items-center justify-center gap-2 rounded-2xl px-6 py-4 text-lg font-bold text-white shadow ${
          needsSize ? 'cursor-not-allowed bg-stone' : 'bg-[#1f9d55] hover:bg-[#178a49]'
        }`}
      >
        {soldOut ? 'اسألنا عن هالموديل على واتساب' : 'اطلب عبر واتساب'}
      </a>
      {needsSize && <p className="mt-2 text-center text-sm text-ink-muted">اختار القياس أولاً</p>}
    </>
  );
}

// ─── Small parts ───────────────────────────────────────────────────────────────────────────

function Photo({
  id,
  alt,
  size = 'thumb',
}: {
  id: string | null;
  alt: string;
  size?: 'full' | 'thumb';
}) {
  if (!id) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <img src={`${BASE}kashkha-emblem.svg`} alt="" className="w-1/3 opacity-30" />
      </div>
    );
  }
  return (
    <img
      src={photoSrc(id, size)}
      alt={alt}
      loading="lazy"
      className="h-full w-full object-cover transition group-hover:scale-[1.02]"
    />
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 rounded-full border px-4 py-2 font-semibold ${
        active
          ? 'border-charcoal bg-charcoal text-white'
          : 'border-stone bg-white text-charcoal hover:border-bronze'
      }`}
    >
      {children}
    </button>
  );
}

function Notice({ children, tone = 'bad' }: { children: ReactNode; tone?: 'bad' | 'calm' }) {
  return (
    <p
      className={`mb-4 rounded-2xl px-5 py-4 ${
        tone === 'bad' ? 'bg-bad-soft text-bad' : 'bg-white text-ink-muted'
      }`}
    >
      {children}
    </p>
  );
}

/** A real link (for opening in a new tab and for search engines) that navigates in place. */
function link(go: () => void) {
  return (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    go();
  };
}

function useLoad<T>(load: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data?: T; error?: unknown }>({});
  useEffect(() => {
    let live = true;
    setState({});
    load().then(
      (data) => live && setState({ data }),
      (error: unknown) => live && setState({ error }),
    );
    return () => {
      live = false;
    };
    // Reloads when the key changes; `load` is a fresh closure each render.
  }, [key]);
  return state;
}
