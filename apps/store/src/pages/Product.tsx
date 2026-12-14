import { useEffect, useRef, useState } from 'react';
import { api, errorText, formatPrice, type Product, type Size } from '../api';
import { cart, MAX_PER_LINE, useCart } from '../cart';
import {
  CashIcon,
  CheckIcon,
  ChevronIcon,
  StoreIcon,
  TruckIcon,
  WhatsAppIcon,
} from '../components/icons';
import { ProductGrid } from '../components/ProductCard';
import { Link, Money, Notice, Photo, Skeleton, Stepper } from '../components/ui';
import { useLoad, useTitle } from '../hooks';
import { navigate } from '../router';
import { useShop, whatsappLink } from '../shop';
import { newestFirst, Section } from './Home';

export function ProductPage({ slug }: { slug: string }) {
  const { data: product, error } = useLoad(async () => api.product(slug), slug);
  useTitle(product ? product.title : error !== undefined ? 'غير موجود' : null);

  if (error !== undefined) {
    return (
      <div className="shell pt-10">
        <Notice>{errorText(error)}</Notice>
        <Link to="/products" className="btn-primary mt-6">
          تصفّح كل المنتجات
        </Link>
      </div>
    );
  }
  if (!product) return <ProductSkeleton />;
  return (
    <>
      <div className="shell pt-5 sm:pt-8">
        <Breadcrumbs product={product} />
        <div className="mt-5 grid gap-8 md:grid-cols-2 md:gap-10 lg:gap-16">
          <Gallery product={product} />
          <Details product={product} />
        </div>
      </div>
      <Related product={product} />
    </>
  );
}

function Breadcrumbs({ product }: { product: Product }) {
  return (
    <nav aria-label="مسار الصفحة" className="text-sm text-ink-muted">
      <ol className="flex flex-wrap items-center gap-1.5">
        <li>
          <Link to="/" className="hover:text-bronze-dark">
            الرئيسية
          </Link>
        </li>
        <li aria-hidden="true">
          <ChevronIcon className="text-xs" />
        </li>
        <li>
          <Link to={`/products?category=${product.category.id}`} className="hover:text-bronze-dark">
            {product.category.name}
          </Link>
        </li>
        <li aria-hidden="true">
          <ChevronIcon className="text-xs" />
        </li>
        <li aria-current="page" className="line-clamp-1 text-charcoal-dark">
          {product.title}
        </li>
      </ol>
    </nav>
  );
}

function Gallery({ product }: { product: Product }) {
  const [index, setIndex] = useState(0);
  const photos = product.photos;
  const current = photos[index] ?? null;
  const step = (d: number) => setIndex((i) => (i + d + photos.length) % photos.length);

  return (
    <div className="md:sticky md:top-28 md:self-start">
      <div className="relative -mx-4 aspect-[3/4] overflow-hidden bg-sand-deep sm:mx-0 sm:rounded-3xl">
        <Photo
          key={current?.id ?? 'none'}
          id={current?.id ?? null}
          alt={product.title}
          size="full"
          eager
        />
        {photos.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => step(-1)}
              aria-label="الصورة السابقة"
              className="absolute start-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-xl text-charcoal-dark shadow-soft backdrop-blur transition hover:bg-white"
            >
              <ChevronIcon className="rotate-180" />
            </button>
            <button
              type="button"
              onClick={() => step(1)}
              aria-label="الصورة التالية"
              className="absolute end-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-xl text-charcoal-dark shadow-soft backdrop-blur transition hover:bg-white"
            >
              <ChevronIcon />
            </button>
            <span
              dir="ltr"
              className="tabular absolute bottom-3 start-3 rounded-full bg-night/60 px-3 py-1 text-xs text-white backdrop-blur"
            >
              {index + 1} / {photos.length}
            </span>
          </>
        )}
      </div>
      {photos.length > 1 && (
        <div className="mt-2 flex gap-2.5 overflow-x-auto p-1.5">
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`الصورة ${i + 1}`}
              aria-pressed={i === index}
              className={`aspect-[3/4] w-[4.5rem] shrink-0 overflow-hidden rounded-xl bg-sand-deep ring-2 ring-offset-2 ring-offset-sand transition sm:w-20 ${
                i === index ? 'ring-bronze' : 'ring-transparent opacity-70 hover:opacity-100'
              }`}
            >
              <Photo id={p.id} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Details({ product }: { product: Product }) {
  const { currency, whatsapp, info } = useShop();
  const items = useCart();
  const sellable = product.sizes.filter((s) => s.availability !== 'OUT');
  const [size, setSize] = useState<Size | null>(
    product.sizes.length === 1 && sellable.length === 1 ? sellable[0]! : null,
  );
  const [quantity, setQuantity] = useState(1);
  const [needSize, setNeedSize] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const sizesRef = useRef<HTMLDivElement>(null);
  const soldOut = sellable.length === 0;
  const pricesDiffer = new Set(product.sizes.map((s) => s.price.syp)).size > 1;
  const inCart = size ? (items.find((i) => i.variantId === size.id)?.quantity ?? 0) : 0;
  const max = size ? Math.max(Math.min(MAX_PER_LINE, size.left ?? MAX_PER_LINE) - inCart, 0) : 1;

  useEffect(() => {
    setQuantity((q) => Math.max(1, Math.min(q, max)));
  }, [max]);

  const add = (thenCheckout: boolean) => {
    if (!size) {
      setNeedSize(true);
      sizesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (max < 1) {
      if (thenCheckout) navigate('/checkout');
      else setAdded('في سلتك أقصى ما يمكن طلبه من هذا القياس.');
      return;
    }
    if (!cart.add(size.id, quantity)) {
      setAdded('امتلأت السلة: لا يتسع الطلب الواحد لأكثر من 20 قطعة مختلفة.');
      return;
    }
    if (thenCheckout) navigate('/checkout');
    else setAdded('أُضيفت إلى السلة.');
  };

  const sizeName = (s: Size) => s.size ?? 'مقاس واحد';
  const message = [
    'مرحباً، أودّ الاستفسار عن هذا المنتج من كشخة:',
    product.title,
    // A watch or a perfume has no size: the message names none.
    size?.size ? `القياس: ${size.size}` : null,
    `السعر: ${formatPrice(size?.price ?? product.price, currency)}`,
    window.location.href,
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <div className="animate-rise">
      <Link
        to={`/products?category=${product.category.id}`}
        className="eyebrow hover:text-bronze-dark"
      >
        {product.category.name}
      </Link>
      <h1 className="mt-2 text-3xl leading-[1.4] font-bold text-charcoal-dark sm:text-4xl sm:leading-[1.35]">
        {product.title}
      </h1>
      <p className="mt-4 text-2xl font-bold text-charcoal-dark sm:text-3xl">
        {!size && pricesDiffer && <span className="text-lg font-medium text-ink-muted">من </span>}
        <Money price={size?.price ?? product.price} />
      </p>
      {currency === 'USD' && (
        <p className="mt-1 text-sm text-ink-muted">
          يعادل {formatPrice(size?.price ?? product.price, 'SYP')} · يُحسب الطلب بالليرة السورية
        </p>
      )}

      <div className="my-7 border-t border-line" />

      {product.sizes.length > 1 || product.sizes[0]?.size ? (
        <div ref={sizesRef}>
          <div className="flex items-baseline justify-between">
            <h2 className="font-bold text-charcoal-dark">
              القياس{size && <span className="font-medium text-ink-muted">: {sizeName(size)}</span>}
            </h2>
            {needSize && !size && (
              <p className="text-sm font-semibold text-bad" role="alert">
                اختر القياس أولاً
              </p>
            )}
          </div>
          <div
            className={`mt-3 flex flex-wrap gap-2.5 rounded-2xl transition ${
              needSize && !size ? 'ring-2 ring-bad/40 ring-offset-4 ring-offset-sand' : ''
            }`}
            role="group"
            aria-label="القياسات"
          >
            {product.sizes.map((s) => {
              const out = s.availability === 'OUT';
              const chosen = size?.id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={out}
                  onClick={() => {
                    setSize(s);
                    setAdded(null);
                  }}
                  aria-pressed={chosen}
                  aria-label={`${sizeName(s)}${out ? ' — نفد' : s.availability === 'FEW' ? ' — كمية محدودة' : ''}`}
                  className={`tabular relative h-12 min-w-14 rounded-xl border px-4 text-lg font-semibold transition ${
                    chosen
                      ? 'border-charcoal-dark bg-charcoal-dark text-white'
                      : 'border-line bg-white text-charcoal-dark hover:border-charcoal-dark'
                  } disabled:cursor-not-allowed disabled:border-line disabled:bg-transparent disabled:text-ink-muted/40 disabled:line-through`}
                >
                  {sizeName(s)}
                  {s.availability === 'FEW' && !chosen && (
                    <span className="absolute -top-1 -end-1 h-2.5 w-2.5 rounded-full bg-warn ring-2 ring-sand" />
                  )}
                </button>
              );
            })}
          </div>
          {size?.availability === 'FEW' && (
            <p className="mt-3 text-sm font-semibold text-warn">
              {size.left === 1 ? 'آخر قطعة من هذا القياس' : 'آخر قطعتين من هذا القياس'}
            </p>
          )}
          {!soldOut && sellable.some((s) => s.availability === 'FEW') && !size && (
            <p className="mt-3 flex items-center gap-2 text-sm text-ink-muted">
              <span className="h-2 w-2 rounded-full bg-warn" />
              كمية محدودة
            </p>
          )}
        </div>
      ) : null}

      {soldOut ? (
        <Notice tone="warn" className="mt-6">
          نفدت كمية هذا المنتج حالياً. راسلنا لنخبرك حين يتوفر من جديد.
        </Notice>
      ) : (
        <>
          <div className="mt-6 flex items-center gap-4">
            <span className="font-bold text-charcoal-dark">الكمية</span>
            <Stepper
              value={quantity}
              max={Math.max(max, 1)}
              onChange={(n) => {
                setQuantity(n);
                setAdded(null);
              }}
              label="الكمية"
            />
          </div>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <button type="button" className="btn-primary py-4 text-lg" onClick={() => add(false)}>
              أضف إلى السلة
            </button>
            <button type="button" className="btn-bronze py-4 text-lg" onClick={() => add(true)}>
              اشترِ الآن
            </button>
          </div>
          {added && (
            <div
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ok/20 bg-ok-soft px-4 py-3 text-ok"
              role="status"
            >
              <span className="flex items-center gap-2 font-semibold">
                <CheckIcon className="text-xl" />
                {added}
              </span>
              <Link to="/cart" className="font-bold underline underline-offset-4">
                عرض السلة
              </Link>
            </div>
          )}
        </>
      )}

      {whatsapp && (
        <a
          href={whatsappLink(whatsapp, message)}
          target="_blank"
          rel="noopener"
          className="btn mt-3 w-full border border-whatsapp/30 bg-white py-3.5 text-whatsapp hover:border-whatsapp"
        >
          <WhatsAppIcon className="text-xl" />
          {soldOut ? 'اسأل عن توفره عبر واتساب' : 'اسأل عبر واتساب'}
        </a>
      )}

      {product.options.length > 0 && (
        <section className="mt-9">
          <h2 className="mb-3 font-bold text-charcoal-dark">تفاصيل التصميم</h2>
          <dl className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
            {product.options.map((o) => (
              <div key={o.group} className="flex justify-between gap-4 px-5 py-3">
                <dt className="text-ink-muted">{o.group}</dt>
                <dd className="font-semibold text-charcoal-dark">{o.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {product.description && (
        <section className="mt-8">
          <h2 className="mb-3 font-bold text-charcoal-dark">الوصف</h2>
          <p className="leading-8 whitespace-pre-line text-ink-muted">{product.description}</p>
        </section>
      )}

      <ul className="mt-8 space-y-4 rounded-3xl bg-sand-deep p-6">
        <li className="flex gap-3.5">
          <CashIcon className="mt-0.5 shrink-0 text-2xl text-bronze-dark" />
          <span>
            <span className="block font-bold text-charcoal-dark">الدفع عند الاستلام</span>
            <span className="text-sm leading-7 text-ink-muted">
              لا تدفع شيئاً الآن؛ تدفع حين يصلك الطلب.
            </span>
          </span>
        </li>
        <li className="flex gap-3.5">
          <TruckIcon className="mt-0.5 shrink-0 text-2xl text-bronze-dark" />
          <span>
            <span className="block font-bold text-charcoal-dark">التوصيل لكل المحافظات</span>
            <span className="text-sm leading-7 text-ink-muted">
              تظهر رسوم التوصيل لمحافظتك عند إتمام الطلب.{' '}
              <Link
                to="/delivery"
                className="font-semibold text-bronze-dark underline-offset-4 hover:underline"
              >
                تفاصيل التوصيل
              </Link>
            </span>
          </span>
        </li>
        {info?.pickup && (
          <li className="flex gap-3.5">
            <StoreIcon className="mt-0.5 shrink-0 text-2xl text-bronze-dark" />
            <span>
              <span className="block font-bold text-charcoal-dark">الاستلام من الفرع</span>
              <span className="text-sm leading-7 text-ink-muted">
                {info.address
                  ? `من فرعنا: ${info.address}`
                  : 'اختر الاستلام من الفرع عند إتمام الطلب.'}
              </span>
            </span>
          </li>
        )}
      </ul>
    </div>
  );
}

function Related({ product }: { product: Product }) {
  const { catalogue } = useShop();
  if (!catalogue) return null;
  const others = newestFirst(catalogue.products).filter((p) => p.slug !== product.slug);
  const same = others.filter((p) => p.category.id === product.category.id);
  const cards = (same.length ? same : others).slice(0, 4);
  if (!cards.length) return null;
  return (
    <Section
      eyebrow="قد يعجبك أيضاً"
      title={same.length ? `المزيد من ${product.category.name}` : 'منتجات أخرى'}
      more={{ to: `/products?category=${product.category.id}`, label: 'عرض الكل' }}
    >
      <ProductGrid cards={cards} />
    </Section>
  );
}

function ProductSkeleton() {
  return (
    <div className="shell pt-5 sm:pt-8">
      <Skeleton className="h-4 w-48" />
      <div className="mt-5 grid gap-8 md:grid-cols-2 md:gap-10 lg:gap-16">
        <Skeleton className="-mx-4 aspect-[3/4] rounded-none sm:mx-0 sm:rounded-3xl" />
        <div>
          <Skeleton className="h-4 w-20" />
          <Skeleton className="mt-4 h-9 w-3/4" />
          <Skeleton className="mt-5 h-8 w-32" />
          <Skeleton className="mt-10 h-5 w-16" />
          <div className="mt-3 flex gap-2.5">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-14" />
            ))}
          </div>
          <Skeleton className="mt-8 h-14 w-full rounded-full" />
        </div>
      </div>
    </div>
  );
}
