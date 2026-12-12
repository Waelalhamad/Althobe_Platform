import { useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import {
  addPrices,
  api,
  ApiError,
  errorText,
  formatPrice,
  isSyrianMobile,
  timesPrice,
  type CartLine,
  type Fulfilment,
} from '../api';
import { cart, lastOrder } from '../cart';
import { CashIcon, CheckIcon, StoreIcon, TruckIcon } from '../components/icons';
import { Link, Money, Notice, Photo, Skeleton } from '../components/ui';
import { useTitle } from '../hooks';
import { navigate } from '../router';
import { useShop } from '../shop';
import { lineProblem, subtotalOf, usePricedCart } from './Cart';

type Field = 'name' | 'phone' | 'zone' | 'address' | 'notes';
type Errors = Partial<Record<Field, string>>;

/** The server's field messages, in the customer's words. */
const SERVER_FIELD: Record<string, Field> = {
  name: 'name',
  phone: 'phone',
  zone: 'zone',
  address: 'address',
  notes: 'notes',
};
const FIELD_TEXT: Record<Field, string> = {
  name: 'اكتب اسمك (حرفان على الأقل).',
  phone: 'اكتب رقم موبايل سورياً صحيحاً، مثل 0933123456.',
  zone: 'اختر المحافظة.',
  address: 'اكتب العنوان بالتفصيل: المنطقة والشارع وأقرب معلم.',
  notes: 'الملاحظات طويلة جداً.',
};

export function CheckoutPage() {
  useTitle('إتمام الطلب');
  const { info, currency } = useShop();
  const { items, data, error, reload } = usePricedCart();
  const [form, setForm] = useState({
    name: '',
    phone: '',
    fulfilment: 'DELIVERY' as Fulfilment,
    zone: '',
    address: '',
    notes: '',
    website: '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<ReactNode>(null);
  const [outIds, setOutIds] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);

  const lines = data?.lines ?? [];
  const blocked = lines.some((l) => lineProblem(l) !== null);
  const pickup = info?.pickup ?? false;
  const fulfilment: Fulfilment = pickup ? form.fulfilment : 'DELIVERY';
  const zone = info?.zones.find((z) => z.code === form.zone) ?? null;

  const set = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (key in errors) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  if (!items.length) {
    return (
      <div className="shell pt-12">
        <h1 className="text-3xl font-bold text-charcoal-dark">إتمام الطلب</h1>
        <Notice tone="calm" className="mt-6">
          سلتك فارغة. أضف ما يعجبك من المنتجات ثم عُد إلى هنا.
        </Notice>
        <Link to="/products" className="btn-primary mt-6">
          تصفّح المنتجات
        </Link>
      </div>
    );
  }

  const validate = (): Errors => {
    const e: Errors = {};
    if (form.name.trim().length < 2) e.name = FIELD_TEXT.name;
    if (!isSyrianMobile(form.phone)) e.phone = FIELD_TEXT.phone;
    if (fulfilment === 'DELIVERY') {
      if (!form.zone) e.zone = FIELD_TEXT.zone;
      if (form.address.trim().length < 5) e.address = FIELD_TEXT.address;
    }
    return e;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy.current || !data) return;
    setFailure(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(`f-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    if (blocked) {
      setFailure('بعض القطع في سلتك لم تعد متوفرة بالكمية المطلوبة. عدّل السلة ثم أكمل الطلب.');
      return;
    }
    busy.current = true;
    setSending(true);
    try {
      const placed = await api.placeOrder({
        name: form.name.trim(),
        phone: form.phone,
        fulfilment,
        ...(fulfilment === 'DELIVERY' ? { zone: form.zone, address: form.address.trim() } : {}),
        ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        currency,
        lines: items,
        website: form.website,
      });
      lastOrder.set(placed.token);
      cart.clear();
      navigate(`/order/${encodeURIComponent(placed.token)}`, { replace: true });
    } catch (err) {
      busy.current = false;
      setSending(false);
      if (err instanceof ApiError && err.code === 'VALIDATION_FAILED') {
        const issues = (err.details.issues ?? []) as { path: string }[];
        const fields: Errors = {};
        for (const issue of issues) {
          const field = SERVER_FIELD[issue.path.split('.')[0] ?? ''];
          if (field) fields[field] = FIELD_TEXT[field];
        }
        setErrors(fields);
        setFailure(
          Object.keys(fields).length
            ? 'راجع الحقول المشار إليها ثم أرسل الطلب.'
            : 'تعذّر إرسال الطلب. راجع السلة والبيانات ثم حاول مرة أخرى.',
        );
        return;
      }
      if (
        err instanceof ApiError &&
        (err.code === 'OUT_OF_STOCK' || err.code === 'PIECE_NOT_SOLD')
      ) {
        setOutIds((err.details.variantIds ?? []) as string[]);
        reload();
        setFailure(
          <>
            {errorText(err)}{' '}
            <Link to="/cart" className="font-bold underline underline-offset-4">
              العودة إلى السلة
            </Link>
          </>,
        );
        return;
      }
      if (err instanceof ApiError && err.code === 'ZONE_NOT_SERVED') {
        setErrors({ zone: errorText(err) });
      }
      setFailure(errorText(err));
    }
  };

  const fee = fulfilment === 'PICKUP' ? null : (zone?.fee ?? null);
  const subtotal = subtotalOf(lines);
  const total = fee ? addPrices(subtotal, fee) : subtotal;
  const feeKnown = fulfilment === 'PICKUP' || (zone !== null && zone.fee !== null);

  return (
    <div className="shell pt-8 sm:pt-12">
      <header className="mb-8">
        <Link to="/cart" className="text-sm font-semibold text-bronze-dark hover:underline">
          → العودة إلى السلة
        </Link>
        <h1 className="mt-3 text-3xl font-bold text-charcoal-dark sm:text-4xl">إتمام الطلب</h1>
        <p className="mt-2 text-ink-muted">
          لا حاجة إلى حساب. نتصل بك لتأكيد الطلب قبل إرساله، وتدفع عند الاستلام.
        </p>
      </header>

      <form
        noValidate
        onSubmit={(e) => void submit(e)}
        className="grid items-start gap-8 lg:grid-cols-[1fr_26rem]"
      >
        <div className="space-y-6">
          <Step n={1} title="بياناتك">
            <div className="grid gap-5 sm:grid-cols-2">
              <Input
                id="f-name"
                label="الاسم الكامل"
                value={form.name}
                onChange={(v) => set('name', v)}
                error={errors.name}
                autoComplete="name"
                maxLength={80}
              />
              <Input
                id="f-phone"
                label="رقم الموبايل"
                value={form.phone}
                onChange={(v) => set('phone', v)}
                error={errors.phone}
                hint="سنتصل بك أو نراسلك عبر واتساب على هذا الرقم."
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="09xx xxx xxx"
                dir="ltr"
                maxLength={30}
              />
            </div>
          </Step>

          <Step n={2} title="طريقة الاستلام">
            {pickup && (
              <div
                className="grid gap-3 sm:grid-cols-2"
                role="radiogroup"
                aria-label="طريقة الاستلام"
              >
                <Choice
                  checked={fulfilment === 'DELIVERY'}
                  onChange={() => set('fulfilment', 'DELIVERY')}
                  icon={<TruckIcon />}
                  title="توصيل إلى العنوان"
                  text="إلى باب بيتك في أي محافظة"
                />
                <Choice
                  checked={fulfilment === 'PICKUP'}
                  onChange={() => set('fulfilment', 'PICKUP')}
                  icon={<StoreIcon />}
                  title="استلام من الفرع"
                  text="بلا رسوم توصيل"
                />
              </div>
            )}

            {fulfilment === 'PICKUP' ? (
              <div className="mt-5 rounded-2xl bg-sand p-5 leading-8">
                <p className="font-bold text-charcoal-dark">
                  نجهّز طلبك في الفرع ونخبرك حين يكون جاهزاً.
                </p>
                {info?.address && <p className="text-ink-muted">العنوان: {info.address}</p>}
                {info?.hours && <p className="text-ink-muted">أوقات العمل: {info.hours}</p>}
              </div>
            ) : (
              <div className={`grid gap-5 ${pickup ? 'mt-6' : ''}`}>
                <div>
                  <label htmlFor="f-zone" className="label">
                    المحافظة
                  </label>
                  <select
                    id="f-zone"
                    value={form.zone}
                    onChange={(e) => set('zone', e.target.value)}
                    aria-invalid={!!errors.zone}
                    aria-describedby={errors.zone ? 'f-zone-error' : undefined}
                    className={`field ${errors.zone ? 'field-bad' : ''}`}
                  >
                    <option value="">اختر المحافظة…</option>
                    {info?.zones.map((z) => (
                      <option key={z.code} value={z.code}>
                        {z.name}
                        {z.fee ? ` — ${formatPrice(z.fee, currency)}` : ''}
                      </option>
                    ))}
                  </select>
                  {errors.zone && <FieldError id="f-zone-error">{errors.zone}</FieldError>}
                  {zone && (
                    <p className="mt-2 text-sm leading-7 text-ink-muted">
                      {zone.fee
                        ? `رسوم التوصيل إلى ${zone.name}: ${formatPrice(zone.fee, currency)}`
                        : 'تُحدَّد رسوم التوصيل عند تأكيد الطلب.'}
                      {zone.days ? ` · مدة التوصيل: ${zone.days}` : ''}
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="f-address" className="label">
                    العنوان التفصيلي
                  </label>
                  <textarea
                    id="f-address"
                    value={form.address}
                    onChange={(e) => set('address', e.target.value)}
                    rows={3}
                    maxLength={300}
                    autoComplete="street-address"
                    placeholder="المدينة أو المنطقة، الشارع، البناء، أقرب معلم"
                    aria-invalid={!!errors.address}
                    aria-describedby={errors.address ? 'f-address-error' : undefined}
                    className={`field resize-none ${errors.address ? 'field-bad' : ''}`}
                  />
                  {errors.address && <FieldError id="f-address-error">{errors.address}</FieldError>}
                </div>
              </div>
            )}

            <div className="mt-5">
              <label htmlFor="f-notes" className="label">
                ملاحظات <span className="font-normal text-ink-muted">(اختياري)</span>
              </label>
              <textarea
                id="f-notes"
                value={form.notes}
                onChange={(e) => set('notes', e.target.value)}
                rows={2}
                maxLength={500}
                placeholder="وقت مناسب للاتصال، أو أي تفصيل يهمّك"
                className="field resize-none"
              />
            </div>
          </Step>

          <Step n={3} title="طريقة الدفع">
            <div className="flex items-start gap-4 rounded-2xl border-2 border-bronze bg-sand/60 p-5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-2xl text-bronze-dark">
                <CashIcon />
              </span>
              <span className="flex-1">
                <span className="block font-bold text-charcoal-dark">الدفع عند الاستلام</span>
                <span className="text-sm leading-7 text-ink-muted">
                  تدفع نقداً حين تستلم طلبك. لا دفع إلكتروني ولا دفعات مسبقة.
                </span>
              </span>
              <CheckIcon className="text-2xl text-bronze-dark" />
            </div>
          </Step>

          {/* Never shown: a bot that fills every field fills this one too. */}
          <div aria-hidden="true" className="absolute -start-[9999px] h-px w-px overflow-hidden">
            <label htmlFor="f-website">الموقع الإلكتروني</label>
            <input
              id="f-website"
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={form.website}
              onChange={(e) => set('website', e.target.value)}
            />
          </div>
        </div>

        <aside className="card p-6 lg:sticky lg:top-28">
          <h2 className="text-lg font-bold text-charcoal-dark">ملخص الطلب</h2>
          {error !== undefined && <Notice className="mt-4">{errorText(error)}</Notice>}
          <ul className="mt-5 divide-y divide-line">
            {!data
              ? items.map((i) => (
                  <li key={i.variantId} className="flex gap-3 py-3">
                    <Skeleton className="h-16 w-12" />
                    <div className="flex-1">
                      <Skeleton className="h-4 w-3/4" />
                      <Skeleton className="mt-2 h-4 w-1/3" />
                    </div>
                  </li>
                ))
              : lines.map((l) => (
                  <SummaryLine
                    key={l.variantId}
                    line={l}
                    flagged={outIds.includes(l.variantId) || lineProblem(l) !== null}
                  />
                ))}
          </ul>
          <dl className="mt-4 space-y-2.5 border-t border-line pt-4">
            <Row label="المجموع الفرعي">{data ? <Money price={subtotal} /> : '…'}</Row>
            <Row label={fulfilment === 'PICKUP' ? 'الاستلام من الفرع' : 'التوصيل'}>
              {fulfilment === 'PICKUP' ? (
                'بلا رسوم'
              ) : !zone ? (
                <span className="text-sm text-ink-muted">اختر المحافظة</span>
              ) : fee ? (
                <Money price={fee} />
              ) : (
                <span className="text-sm text-ink-muted">تُحدَّد عند التأكيد</span>
              )}
            </Row>
            <div className="flex items-baseline justify-between border-t border-line pt-3">
              <dt className="font-bold text-charcoal-dark">
                {feeKnown ? 'المجموع' : 'المجموع دون التوصيل'}
              </dt>
              <dd className="text-xl font-bold text-charcoal-dark">
                {data ? <Money price={total} /> : '…'}
              </dd>
            </div>
            {currency === 'USD' && data && (
              <p className="text-start text-sm text-ink-muted">
                يعادل {formatPrice(total, 'SYP')}. يُسجَّل الطلب بالليرة السورية.
              </p>
            )}
          </dl>

          {failure && (
            <Notice className="mt-5 text-sm">
              <span>{failure}</span>
            </Notice>
          )}
          {blocked && !failure && (
            <Notice tone="warn" className="mt-5 text-sm">
              بعض القطع لم تعد متوفرة بالكمية المطلوبة.{' '}
              <Link to="/cart" className="font-bold underline underline-offset-4">
                عدّل السلة
              </Link>
            </Notice>
          )}

          <button
            type="submit"
            disabled={sending || !data || blocked || lines.length === 0}
            className="btn-bronze mt-6 w-full py-4 text-lg"
          >
            {sending ? 'جارٍ إرسال الطلب…' : 'تأكيد الطلب'}
          </button>
          <p className="mt-3 text-center text-sm leading-6 text-ink-muted">
            بالضغط على «تأكيد الطلب» نحجز القطع لك، ونتصل بك لتأكيده.
          </p>
        </aside>
      </form>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="card p-5 sm:p-7">
      <h2 className="mb-5 flex items-center gap-3 text-lg font-bold text-charcoal-dark">
        <span className="tabular flex h-8 w-8 items-center justify-center rounded-full bg-charcoal-dark text-sm text-white">
          {n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Input({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  ...rest
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error: string | undefined;
  hint?: string;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) {
  const describedBy = [error ? `${id}-error` : null, hint ? `${id}-hint` : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        aria-describedby={describedBy || undefined}
        className={`field ${rest.dir === 'ltr' ? 'text-right' : ''} ${error ? 'field-bad' : ''}`}
        {...rest}
      />
      {error ? (
        <FieldError id={`${id}-error`}>{error}</FieldError>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="mt-1.5 text-sm text-ink-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1.5 text-sm font-semibold text-bad">
      {children}
    </p>
  );
}

function Choice({
  checked,
  onChange,
  icon,
  title,
  text,
}: {
  checked: boolean;
  onChange: () => void;
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <label
      className={`flex cursor-pointer items-center gap-4 rounded-2xl border-2 p-4 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-bronze ${
        checked
          ? 'border-charcoal-dark bg-sand/60'
          : 'border-line bg-white hover:border-charcoal/40'
      }`}
    >
      <input
        type="radio"
        name="fulfilment"
        checked={checked}
        onChange={onChange}
        className="sr-only"
      />
      <span
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl ${
          checked ? 'bg-charcoal-dark text-white' : 'bg-sand text-bronze-dark'
        }`}
      >
        {icon}
      </span>
      <span className="flex-1">
        <span className="block font-bold text-charcoal-dark">{title}</span>
        <span className="text-sm text-ink-muted">{text}</span>
      </span>
      <span
        className={`h-5 w-5 shrink-0 rounded-full border-2 ${
          checked
            ? 'border-charcoal-dark bg-charcoal-dark ring-4 ring-inset ring-white'
            : 'border-stone'
        }`}
      />
    </label>
  );
}

function SummaryLine({ line, flagged }: { line: CartLine; flagged: boolean }) {
  return (
    <li className="flex gap-3 py-3">
      <span className="relative block h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-sand-deep">
        <Photo id={line.photoId} alt="" />
        <span className="tabular absolute top-0 end-0 flex h-5 min-w-5 items-center justify-center rounded-es-lg bg-charcoal-dark px-1 text-[0.7rem] font-bold text-white">
          {line.quantity}
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-1 font-semibold text-charcoal-dark">{line.title}</span>
        {line.size && <span className="block text-sm text-ink-muted">القياس: {line.size}</span>}
        {flagged && (
          <span className="block text-sm font-semibold text-bad">
            {lineProblem(line) ?? 'لم تعد متوفرة بهذه الكمية.'}
          </span>
        )}
      </span>
      <Money price={timesPrice(line.price, line.quantity)} className="text-sm font-semibold" />
    </li>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}
