import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { errorText } from '../api';
import { CloseIcon, SearchIcon } from '../components/icons';
import { ProductGrid, ProductGridSkeleton } from '../components/ProductCard';
import { Notice } from '../components/ui';
import { useTitle } from '../hooks';
import { navigate, useLocation } from '../router';
import { useShop } from '../shop';
import { fold, productsCount } from '../words';
import { newestFirst } from './Home';

type Sort = 'new' | 'low' | 'high';

const SORTS: { value: Sort; label: string }[] = [
  { value: 'new', label: 'الأحدث' },
  { value: 'low', label: 'السعر: من الأقل' },
  { value: 'high', label: 'السعر: من الأعلى' },
];

export function ProductsPage() {
  const { catalogue, catalogueError } = useShop();
  const { query } = useLocation();
  const category = query.get('category');
  const q = query.get('q')?.trim() ?? '';
  const sort: Sort = (['low', 'high'] as const).find((s) => s === query.get('sort')) ?? 'new';
  const availableOnly = query.get('available') === '1';
  const current = catalogue?.categories.find((c) => c.id === category) ?? null;
  useTitle(current?.name ?? 'كل المنتجات');

  /** Changes one filter, in the address, so a filtered list can be shared or reloaded. */
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(query);
    if (value === null) next.delete(key);
    else next.set(key, value);
    const s = next.toString();
    navigate(`/products${s ? `?${s}` : ''}`, { replace: true, keepScroll: true });
  };

  const cards = useMemo(() => {
    if (!catalogue) return [];
    const words = fold(q).split(/\s+/).filter(Boolean);
    const list = catalogue.products.filter(
      (p) =>
        (!current || p.category.id === current.id) &&
        (!availableOnly || p.available) &&
        words.every((w) => fold(`${p.title} ${p.category.name}`).includes(w)),
    );
    if (sort === 'new') return newestFirst(list);
    const price = (s: string) => BigInt(s);
    return [...list].sort((a, b) => {
      const d = price(a.price.syp) - price(b.price.syp);
      const order = d === 0n ? 0 : d < 0n ? -1 : 1;
      return sort === 'low' ? order : -order;
    });
  }, [catalogue, current, q, sort, availableOnly]);

  return (
    <div className="shell pt-8 sm:pt-12">
      <header className="mb-6">
        <p className="eyebrow">المتجر</p>
        <h1 className="mt-1 text-3xl font-bold text-charcoal-dark sm:text-4xl">
          {q ? `نتائج البحث عن «${q}»` : (current?.name ?? 'كل المنتجات')}
        </h1>
        {catalogue && (
          <p className="mt-2 text-ink-muted">
            {cards.length ? productsCount(cards.length) : 'لا منتجات'}
          </p>
        )}
      </header>

      <SearchField key={q} initial={q} onSearch={(text) => setParam('q', text.trim() || null)} />

      {catalogue && catalogue.categories.length > 1 && (
        <nav
          className="-mx-4 mt-5 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]"
          aria-label="الأصناف"
        >
          <Chip active={!current} onClick={() => setParam('category', null)}>
            الكل
          </Chip>
          {catalogue.categories.map((c) => (
            <Chip
              key={c.id}
              active={current?.id === c.id}
              onClick={() => setParam('category', c.id)}
            >
              {c.name}
            </Chip>
          ))}
        </nav>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
        <label className="flex cursor-pointer items-center gap-3 select-none">
          <input
            type="checkbox"
            checked={availableOnly}
            onChange={(e) => setParam('available', e.target.checked ? '1' : null)}
            className="peer sr-only"
          />
          <span className="relative h-7 w-12 rounded-full bg-stone transition peer-checked:bg-bronze peer-focus-visible:ring-2 peer-focus-visible:ring-bronze peer-focus-visible:ring-offset-2 after:absolute after:start-1 after:top-1 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:-translate-x-5" />
          <span className="font-medium text-charcoal-dark">المتوفر فقط</span>
        </label>
        <label className="flex items-center gap-2 text-ink-muted">
          <span className="text-sm">ترتيب حسب</span>
          <select
            value={sort}
            onChange={(e) => setParam('sort', e.target.value === 'new' ? null : e.target.value)}
            className="rounded-full border border-line bg-white px-4 py-2 font-semibold text-charcoal-dark outline-none focus:border-bronze"
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-8">
        {catalogueError !== undefined ? (
          <Notice>{errorText(catalogueError)}</Notice>
        ) : !catalogue ? (
          <ProductGridSkeleton />
        ) : cards.length ? (
          <ProductGrid cards={cards} eagerCount={4} />
        ) : (
          <div className="card flex flex-col items-center px-6 py-14 text-center">
            <SearchIcon className="text-4xl text-bronze" />
            <h2 className="mt-4 text-xl font-bold text-charcoal-dark">لم نجد ما تبحث عنه</h2>
            <p className="mt-2 max-w-md leading-8 text-ink-muted">
              {catalogue.products.length
                ? 'جرّب كلمة أخرى أو صنفاً آخر، أو اعرض كل المنتجات.'
                : 'نجهّز التشكيلة الأولى الآن. عُد إلينا قريباً.'}
            </p>
            {catalogue.products.length > 0 && (
              <button
                type="button"
                className="btn-primary mt-6"
                onClick={() => navigate('/products')}
              >
                عرض كل المنتجات
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function SearchField({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const [text, setText] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSearch(text);
  };
  return (
    <form role="search" onSubmit={submit} className="relative max-w-xl">
      <label htmlFor="products-search" className="sr-only">
        ابحث في المنتجات
      </label>
      <input
        id="products-search"
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="ابحث باسم المنتج أو لونه…"
        className="field rounded-full ps-12 pe-12"
      />
      <SearchIcon className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-xl text-ink-muted/60" />
      {text && (
        <button
          type="button"
          onClick={() => {
            setText('');
            onSearch('');
          }}
          className="absolute end-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-lg text-ink-muted hover:bg-sand"
          aria-label="مسح البحث"
        >
          <CloseIcon />
        </button>
      )}
    </form>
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
      className={`shrink-0 rounded-full border px-5 py-2 font-semibold transition ${
        active
          ? 'border-charcoal-dark bg-charcoal-dark text-white'
          : 'border-line bg-white text-charcoal hover:border-bronze'
      }`}
    >
      {children}
    </button>
  );
}
