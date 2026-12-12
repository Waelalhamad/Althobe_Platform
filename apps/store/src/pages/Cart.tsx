import { useEffect, useState } from 'react';
import {
  addPrices,
  api,
  errorText,
  formatPrice,
  timesPrice,
  ZERO,
  type CartLine,
  type Price,
} from '../api';
import { cart, cartCount, useCart, type CartItem } from '../cart';
import { ArrowIcon, BagIcon, CashIcon, TrashIcon } from '../components/icons';
import {
  Link,
  Money,
  Notice,
  Photo,
  PageHeader,
  Skeleton,
  Stepper,
  productPath,
} from '../components/ui';
import { useLoad, useTitle, type Loaded } from '../hooks';
import { navigate } from '../router';
import { useShop } from '../shop';
import { piecesCount } from '../words';

/**
 * The cart priced by the server now, kept in step with this browser's cart: pieces the store no
 * longer sells are dropped from it (and counted, to say so).
 */
export function usePricedCart(): Loaded<{ lines: CartLine[] }> & {
  items: CartItem[];
  dropped: number;
} {
  const items = useCart();
  const key = JSON.stringify(items);
  const priced = useLoad(async () => (items.length ? api.cart(items) : { lines: [] }), key, true);
  const [dropped, setDropped] = useState(0);

  useEffect(() => {
    if (priced.loading || !priced.data) return;
    const sold = new Set(priced.data.lines.map((l) => l.variantId));
    const gone = items.filter((i) => !sold.has(i.variantId));
    if (gone.length) {
      setDropped((n) => n + gone.length);
      cart.replace(items.filter((i) => sold.has(i.variantId)));
    }
  }, [priced.data, priced.loading]);

  return { ...priced, items, dropped };
}

/** What is wrong with a line before it can be ordered; null when nothing. */
export function lineProblem(line: CartLine): string | null {
  if (line.maxQuantity === 0) return 'نفدت هذه القطعة. احذفها لإتمام الطلب.';
  if (line.quantity > line.maxQuantity) {
    return line.maxQuantity === 1
      ? 'المتوفر قطعة واحدة فقط.'
      : `المتوفر ${line.maxQuantity} قطع فقط.`;
  }
  return null;
}

export const subtotalOf = (lines: CartLine[]): Price =>
  lines.reduce((sum, l) => addPrices(sum, timesPrice(l.price, l.quantity)), ZERO);

export function CartPage() {
  useTitle('السلة');
  const { items, data, error, dropped } = usePricedCart();
  const lines = data?.lines ?? [];
  const problems = lines.filter((l) => lineProblem(l) !== null);
  const count = cartCount(items);

  if (!items.length) {
    return (
      <div className="shell pt-10 sm:pt-14">
        <PageHeader eyebrow="سلة التسوق" title="السلة" />
        {dropped > 0 && <DroppedNotice count={dropped} />}
        <div className="card flex flex-col items-center px-6 py-16 text-center">
          <span className="flex h-20 w-20 items-center justify-center rounded-full bg-sand text-4xl text-bronze-dark">
            <BagIcon />
          </span>
          <h2 className="mt-5 text-xl font-bold text-charcoal-dark">سلتك فارغة</h2>
          <p className="mt-2 text-ink-muted">تصفّح المنتجات واختر ما يعجبك.</p>
          <Link to="/products" className="btn-primary mt-7">
            تسوّق الآن
            <ArrowIcon />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="shell pt-10 sm:pt-14">
      <PageHeader eyebrow="سلة التسوق" title="السلة" intro={`في سلتك ${piecesCount(count)}.`} />
      {dropped > 0 && <DroppedNotice count={dropped} />}
      {error !== undefined && <Notice className="mb-6">{errorText(error)}</Notice>}

      <div className="grid items-start gap-8 lg:grid-cols-[1fr_24rem]">
        <ul className="card divide-y divide-line">
          {!data
            ? items.map((i) => <LineSkeleton key={i.variantId} />)
            : lines.map((line) => <CartRow key={line.variantId} line={line} />)}
        </ul>

        <aside className="card p-6 lg:sticky lg:top-28">
          <h2 className="text-lg font-bold text-charcoal-dark">ملخص الطلب</h2>
          <dl className="mt-5 space-y-3">
            <div className="flex justify-between">
              <dt className="text-ink-muted">المجموع الفرعي</dt>
              <dd className="font-bold">
                {data ? <Money price={subtotalOf(lines)} /> : <Skeleton className="h-5 w-24" />}
              </dd>
            </div>
            <div className="flex justify-between text-sm">
              <dt className="text-ink-muted">التوصيل</dt>
              <dd className="text-ink-muted">يُحسب في الخطوة التالية</dd>
            </div>
          </dl>
          {problems.length > 0 && (
            <div className="mt-5 rounded-2xl bg-warn-soft p-4 text-sm leading-7 text-warn">
              <p className="font-semibold">بعض القطع لم تعد متوفرة بالكمية المطلوبة.</p>
              <button
                type="button"
                className="mt-2 font-bold underline underline-offset-4"
                onClick={() =>
                  cart.replace(
                    lines.map((l) => ({
                      variantId: l.variantId,
                      quantity: Math.min(l.quantity, l.maxQuantity),
                    })),
                  )
                }
              >
                اضبط السلة على المتوفر
              </button>
            </div>
          )}
          <button
            type="button"
            className="btn-primary mt-6 w-full py-4 text-lg"
            disabled={!data || problems.length > 0 || lines.length === 0}
            onClick={() => navigate('/checkout')}
          >
            إتمام الطلب
            <ArrowIcon />
          </button>
          <p className="mt-4 flex items-center justify-center gap-2 text-sm text-ink-muted">
            <CashIcon className="text-lg text-bronze-dark" />
            الدفع عند الاستلام
          </p>
          <Link
            to="/products"
            className="mt-3 block text-center text-sm font-semibold text-bronze-dark hover:underline"
          >
            متابعة التسوق
          </Link>
        </aside>
      </div>
    </div>
  );
}

function CartRow({ line }: { line: CartLine }) {
  const { currency } = useShop();
  const problem = lineProblem(line);
  return (
    <li className="flex gap-4 p-4 sm:p-5">
      <Link
        to={productPath(line.slug)}
        className="block aspect-[3/4] w-24 shrink-0 overflow-hidden rounded-xl bg-sand-deep sm:w-28"
      >
        <Photo id={line.photoId} alt={line.title} />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link
              to={productPath(line.slug)}
              className="line-clamp-2 font-semibold leading-7 text-charcoal-dark hover:text-bronze-dark"
            >
              {line.title}
            </Link>
            {line.size && <p className="mt-0.5 text-sm text-ink-muted">القياس: {line.size}</p>}
            <p className="mt-0.5 text-sm text-ink-muted">
              سعر القطعة: <span className="tabular">{formatPrice(line.price, currency)}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => cart.remove(line.variantId)}
            className="-me-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xl text-ink-muted transition hover:bg-bad-soft hover:text-bad"
            aria-label={`حذف ${line.title} من السلة`}
          >
            <TrashIcon />
          </button>
        </div>
        {problem && <p className="mt-2 text-sm font-semibold text-bad">{problem}</p>}
        <div className="mt-auto flex flex-wrap items-end justify-between gap-3 pt-3">
          {line.maxQuantity > 0 ? (
            <Stepper
              small
              value={line.quantity}
              max={line.maxQuantity}
              onChange={(n) => cart.set(line.variantId, n)}
              label={`كمية ${line.title}`}
            />
          ) : (
            <span />
          )}
          <Money
            price={timesPrice(line.price, line.quantity)}
            className="font-bold text-charcoal-dark"
          />
        </div>
      </div>
    </li>
  );
}

function LineSkeleton() {
  return (
    <li className="flex gap-4 p-4 sm:p-5">
      <Skeleton className="aspect-[3/4] w-24 sm:w-28" />
      <div className="flex-1">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="mt-2 h-4 w-1/3" />
        <Skeleton className="mt-8 h-9 w-28 rounded-full" />
      </div>
    </li>
  );
}

function DroppedNotice({ count }: { count: number }) {
  return (
    <Notice tone="warn" className="mb-6">
      {count === 1
        ? 'أزلنا من سلتك قطعة لم تعد معروضة للبيع.'
        : `أزلنا من سلتك ${piecesCount(count)} لم تعد معروضة للبيع.`}
    </Notice>
  );
}
