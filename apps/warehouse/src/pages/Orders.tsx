import {
  Alert,
  Button,
  Card,
  Chip,
  EmptyState,
  Field,
  Input,
  PageTitle,
  useToast,
} from '@althobe/ui/components';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import {
  api,
  ApiError,
  type OrderAction,
  type OrderStatus,
  type OrderSummary,
  type OrderView,
} from '../api';
import { errorText, formatMoney, ORDER_STATUS, toMinorUnits, toUsdCents } from '../format';
import { PAGES } from '../help';
import { can, meQuery, modeQuery } from '../queries';

// كشخة's online orders (ADR-024), cash on delivery: staff call the customer, confirm, hand the
// parcel to the courier (or ready it at the branch), and record the cash when it is delivered.

const STATUSES: OrderStatus[] = ['NEW', 'CONFIRMED', 'SHIPPED', 'READY', 'DELIVERED', 'CANCELLED'];
const STATUS_TONE: Record<OrderStatus, string> = {
  NEW: 'bg-brand text-white',
  CONFIRMED: 'bg-warn-soft text-warn',
  SHIPPED: 'bg-blush text-brand',
  READY: 'bg-blush text-brand',
  DELIVERED: 'bg-ok-soft text-ok',
  CANCELLED: 'bg-stone/40 text-ink-muted',
};
const textarea =
  'w-full rounded-lg border border-stone bg-white px-3 py-2 outline-none focus:border-brand focus:ring-2 focus:ring-blush';
const dateTime = new Intl.DateTimeFormat('ar-SY-u-nu-latn', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Damascus',
});
const syp = (minor: string) => formatMoney(minor, 'SYP');

function StatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span
      className={`inline-block rounded-full px-3 py-1 text-sm font-semibold whitespace-nowrap ${STATUS_TONE[status]}`}
    >
      {ORDER_STATUS[status]}
    </span>
  );
}

/** 963933123456 → 0933 123 456: how people in Syria read and dial a mobile. */
function localPhone(phone: string): string {
  const local = phone.startsWith('963') ? `0${phone.slice(3)}` : phone;
  return local.length === 10
    ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`
    : local;
}

/** The store's home: its own domain once set, else /shop/ on this server. */
function useStoreHome(): string {
  const { data: mode } = useQuery(modeQuery);
  const base = (mode?.storeUrl ?? '/shop/').replace(/\/$/, '');
  return base.startsWith('/') ? `${window.location.origin}${base}` : base;
}

function StoreLinks() {
  const { data: user } = useQuery(meQuery);
  const home = useStoreHome();
  return (
    <>
      <a href={`${home}/`} target="_blank" rel="noopener" className="text-brand underline">
        المتجر للزبائن ←
      </a>
      {can(user, 'store.publish') && (
        <Link to="/settings/store" className="text-brand underline">
          إعدادات المتجر والتوصيل
        </Link>
      )}
    </>
  );
}

export function OrdersPage() {
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const [q, setQ] = useState('');
  const params = { status, q: q.trim() };
  const { data, isLoading, error } = useQuery({
    queryKey: ['orders', params],
    queryFn: async () => api.orders(params),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const counts = data?.counts;
  const total = counts ? STATUSES.reduce((n, s) => n + counts[s], 0) : 0;
  const orders = data?.orders ?? [];

  return (
    <>
      <PageTitle
        intro={PAGES.orders}
        actions={
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <StoreLinks />
          </div>
        }
      >
        الطلبات
      </PageTitle>

      <div className="mb-3 flex flex-wrap gap-2">
        <Chip selected={status === ''} onClick={() => setStatus('')}>
          الكل <span className="tabular">({total})</span>
        </Chip>
        {STATUSES.map((s) => (
          <Chip key={s} selected={status === s} onClick={() => setStatus(s)}>
            {ORDER_STATUS[s]}{' '}
            <span
              className={`tabular ${s === 'NEW' && counts?.NEW && status !== s ? 'font-bold text-brand' : ''}`}
            >
              ({counts?.[s] ?? 0})
            </span>
          </Chip>
        ))}
      </div>
      <div className="mb-4 max-w-md">
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="ابحث برقم الطلب أو الهاتف أو الاسم"
          aria-label="بحث"
        />
      </div>

      {error && <Alert>{errorText(error)}</Alert>}
      {!isLoading && !error && orders.length === 0 ? (
        <EmptyState title={q.trim() || status ? 'لا توجد طلبات مطابقة' : 'لا توجد طلبات بعد'}>
          تظهر هنا الطلبات التي يرسلها الزبائن من المتجر الإلكتروني، وتتحدّث الصفحة كل نصف دقيقة.
        </EmptyState>
      ) : (
        <>
          {/* Wide screens: a table. */}
          <Card className="hidden overflow-x-auto p-0 md:block">
            <table className="w-full text-start">
              <thead className="border-b border-stone text-sm text-ink-muted">
                <tr>
                  <th className="p-3 text-start">رقم الطلب</th>
                  <th className="p-3 text-start">التاريخ</th>
                  <th className="p-3 text-start">الزبون</th>
                  <th className="p-3 text-start">الهاتف</th>
                  <th className="p-3 text-start">التوصيل</th>
                  <th className="p-3 text-start">القطع</th>
                  <th className="p-3 text-start">الإجمالي</th>
                  <th className="p-3 text-start">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr
                    key={o.id}
                    className={`border-b border-stone/60 last:border-0 hover:bg-blush/40 ${
                      o.status === 'NEW' ? 'bg-blush/50 font-semibold' : ''
                    }`}
                  >
                    <td className="tabular p-3">
                      <Link
                        to="/orders/$orderId"
                        params={{ orderId: o.id }}
                        className="font-bold text-brand hover:underline"
                      >
                        {o.number}
                      </Link>
                    </td>
                    <td className="p-3 text-sm text-ink-muted">
                      {dateTime.format(new Date(o.createdAt))}
                    </td>
                    <td className="p-3">
                      <Link
                        to="/orders/$orderId"
                        params={{ orderId: o.id }}
                        className="hover:underline"
                      >
                        {o.name}
                      </Link>
                    </td>
                    <td className="tabular p-3 whitespace-nowrap" dir="ltr">
                      {localPhone(o.phone)}
                    </td>
                    <td className="p-3">{where(o)}</td>
                    <td className="tabular p-3">{o.pieces}</td>
                    <td className="tabular p-3 whitespace-nowrap">{syp(o.total)}</td>
                    <td className="p-3">
                      <StatusBadge status={o.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {/* Phones: one card per order. */}
          <div className="grid gap-3 md:hidden">
            {orders.map((o) => (
              <Link key={o.id} to="/orders/$orderId" params={{ orderId: o.id }}>
                <Card
                  className={
                    o.status === 'NEW'
                      ? 'border-s-4 border-brand bg-blush/40'
                      : 'hover:border-brand'
                  }
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-bold">
                      طلب <span className="tabular">{o.number}</span> · {o.name}
                    </span>
                    <StatusBadge status={o.status} />
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm text-ink-muted">
                    <span>{where(o)}</span>
                    <span className="tabular" dir="ltr">
                      {localPhone(o.phone)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap justify-between gap-x-4 text-sm">
                    <span className="text-ink-muted">{dateTime.format(new Date(o.createdAt))}</span>
                    <span className="tabular font-semibold">
                      {o.pieces} {o.pieces === 1 ? 'قطعة' : 'قطع'} · {syp(o.total)}
                    </span>
                  </div>
                </Card>
              </Link>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function where(o: Pick<OrderSummary, 'fulfilment' | 'zone'>): string {
  return o.fulfilment === 'PICKUP' ? 'استلام من الفرع' : (o.zone?.name ?? '—');
}

// ─── One order ───────────────────────────────────────────────────────────────────────────────

export function OrderPage() {
  const { orderId } = useParams({ from: '/app/orders/$orderId' });
  const home = useStoreHome();
  const { data: o, error } = useQuery({
    queryKey: ['order', orderId],
    queryFn: async () => api.order(orderId),
    refetchInterval: 30_000,
  });

  if (error) return <Alert>{errorText(error)}</Alert>;
  if (!o) return null;
  return (
    <>
      <Link to="/orders" className="text-sm text-brand">
        → الطلبات
      </Link>
      <PageTitle
        actions={
          <a
            href={`${home}/order/${o.token}`}
            target="_blank"
            rel="noopener"
            className="text-brand underline"
          >
            صفحة الطلب عند الزبون ←
          </a>
        }
      >
        <span className="flex flex-wrap items-center gap-3">
          <span>
            طلب رقم <span className="tabular">{o.number}</span>
          </span>
          <StatusBadge status={o.status} />
        </span>
      </PageTitle>
      <p className="-mt-3 mb-4 text-sm text-ink-muted">
        وصل {dateTime.format(new Date(o.createdAt))}
      </p>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="grid min-w-0 grid-cols-1 content-start gap-4 lg:col-span-2">
          <Lines order={o} />
          <History order={o} />
        </div>
        {/* Phones: what to do and whom to call come first. */}
        <div className="order-first grid min-w-0 grid-cols-1 content-start gap-4 lg:order-none">
          <Actions order={o} />
          <Customer order={o} />
          <Delivery order={o} />
        </div>
      </div>
    </>
  );
}

/** wa.me wants international digits; the order's phone is already 9639XXXXXXXX. */
function whatsappLink(o: OrderView): string {
  const usd = o.currency === 'USD' ? dollars(o.total, o.sypRate) : null;
  const amount =
    syp(o.total) +
    (usd ? ` (${usd})` : '') +
    (o.fulfilment === 'DELIVERY' && o.deliveryFee === null ? ' دون أجرة التوصيل' : '');
  const text =
    `السلام عليكم ${o.name}،\n` +
    `نتواصل معك من متجر كشخة بخصوص طلبك رقم ${o.number}، وإجماليه ${amount}.\n` +
    (o.status === 'NEW' ? 'نرجو تأكيد الطلب ' : 'نود متابعة الطلب معك ') +
    (o.fulfilment === 'PICKUP' ? 'وموعد استلامه من الفرع.' : 'وعنوان التسليم.') +
    '\nشكراً لك.';
  return `https://wa.me/${o.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

function Customer({ order: o }: { order: OrderView }) {
  return (
    <Card>
      <h2 className="mb-3 font-bold">الزبون</h2>
      <p className="text-lg font-semibold">{o.name}</p>
      <p className="tabular mb-3 text-lg" dir="ltr">
        <span className="block text-end">{localPhone(o.phone)}</span>
      </p>
      <div className="grid grid-cols-2 gap-2">
        <a
          href={`tel:+${o.phone}`}
          className="inline-flex min-h-10 items-center justify-center rounded-lg border border-stone px-4 font-semibold hover:bg-blush"
        >
          📞 اتصال
        </a>
        <a
          href={whatsappLink(o)}
          target="_blank"
          rel="noopener"
          className="inline-flex min-h-10 items-center justify-center rounded-lg bg-ok px-4 font-semibold text-white"
        >
          واتساب
        </a>
      </div>
    </Card>
  );
}

function Delivery({ order: o }: { order: OrderView }) {
  return (
    <Card>
      <h2 className="mb-3 font-bold">{o.fulfilment === 'PICKUP' ? 'الاستلام' : 'التوصيل'}</h2>
      <dl className="grid gap-3">
        {o.fulfilment === 'PICKUP' ? (
          <Item label="الطريقة">استلام من الفرع</Item>
        ) : (
          <>
            <Item label="المحافظة">{o.zone?.name}</Item>
            <Item label="العنوان">
              <span className="whitespace-pre-line">{o.address}</span>
            </Item>
          </>
        )}
        {o.notes && (
          <Item label="ملاحظات الزبون">
            <span className="whitespace-pre-line">{o.notes}</span>
          </Item>
        )}
      </dl>
    </Card>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="font-medium">{children ?? '—'}</dd>
    </div>
  );
}

/** Whole dollars at the order's rate, as the store showed the customer. */
function dollars(minor: string, rate: string | null): string | null {
  if (!rate) return null;
  const cents = BigInt(toUsdCents(minor, 'SYP', rate));
  return formatMoney((((cents * 2n + 100n) / 200n) * 100n).toString(), 'USD');
}

function Lines({ order: o }: { order: OrderView }) {
  const open = o.status !== 'DELIVERED' && o.status !== 'CANCELLED';
  const usd = o.currency === 'USD' ? dollars(o.total, o.sypRate) : null;
  return (
    <Card className="p-0">
      <h2 className="p-4 pb-2 font-bold">القطع</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-start">
          <thead className="border-b border-stone text-sm text-ink-muted">
            <tr>
              <th className="p-3 text-start">القطعة</th>
              <th className="hidden p-3 text-start sm:table-cell">الرمز</th>
              <th className="p-3 text-start">العدد</th>
              <th className="hidden p-3 text-start sm:table-cell">السعر</th>
              <th className="p-3 text-start">المجموع</th>
            </tr>
          </thead>
          <tbody>
            {o.lines.map((l) => (
              <tr key={l.lineNo} className="border-b border-stone/60 align-top">
                <td className="p-3">
                  <div className="font-semibold">{l.title}</div>
                  {l.size && <div className="text-sm text-ink-muted">المقاس: {l.size}</div>}
                  <div className="text-xs text-ink-muted sm:hidden">
                    {[l.sku, l.barcode].filter(Boolean).map((c) => (
                      <div key={c} dir="ltr" className="tabular text-end font-mono">
                        {c}
                      </div>
                    ))}
                    {l.quantity > 1 && <div>سعر القطعة: {syp(l.unitPrice)}</div>}
                  </div>
                  {open && l.holds.length > 0 && (
                    <div className="mt-1 text-sm text-warn">
                      محجوز في: {l.holds.map((h) => `${h.locationName} (${h.quantity})`).join('، ')}
                    </div>
                  )}
                </td>
                <td className="hidden p-3 text-sm sm:table-cell">
                  <div dir="ltr" className="tabular text-end font-mono">
                    {l.sku}
                  </div>
                  <div dir="ltr" className="tabular text-end font-mono text-ink-muted">
                    {l.barcode}
                  </div>
                </td>
                <td className="tabular p-3">{l.quantity}</td>
                <td className="tabular hidden p-3 whitespace-nowrap sm:table-cell">
                  {syp(l.unitPrice)}
                </td>
                <td className="tabular p-3 whitespace-nowrap">{syp(l.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="grid gap-1 p-4">
        <Row label="مجموع القطع">{syp(o.subtotal)}</Row>
        <Row label="أجرة التوصيل">
          {o.fulfilment === 'PICKUP' ? (
            'لا يوجد (استلام من الفرع)'
          ) : o.deliveryFee === null ? (
            <span className="text-warn">لم تُحدَّد — تُتفق مع الزبون</span>
          ) : (
            syp(o.deliveryFee)
          )}
        </Row>
        <Row label="الإجمالي" strong>
          {syp(o.total)}
        </Row>
        <Row label="عملة العرض التي اختارها الزبون">
          {o.currency === 'USD'
            ? `الدولار${usd ? ` (رأى الإجمالي ${usd} بسعر ${o.sypRate} ل.س)` : ''}`
            : 'الليرة السورية'}
        </Row>
      </dl>
    </Card>
  );
}

function Row({
  label,
  strong,
  children,
}: {
  label: string;
  strong?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex flex-wrap justify-between gap-x-4 ${strong ? 'border-t border-stone pt-2 text-lg font-bold' : ''}`}
    >
      <dt className={strong ? '' : 'text-ink-muted'}>{label}</dt>
      <dd className="tabular">{children}</dd>
    </div>
  );
}

function History({ order: o }: { order: OrderView }) {
  return (
    <Card>
      <h2 className="mb-3 font-bold">سجل الطلب</h2>
      <ol className="grid gap-3 border-s-2 border-stone ps-4">
        {o.events.map((e, i) => (
          <li key={i} className="relative">
            <span
              className={`absolute -start-[1.4rem] top-1.5 size-3 rounded-full ${
                i === o.events.length - 1 ? 'bg-brand' : 'bg-stone'
              }`}
              aria-hidden
            />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold">{ORDER_STATUS[e.status]}</span>
              <span className="text-sm text-ink-muted">
                {dateTime.format(new Date(e.at))} · {e.by ? e.by.nameAr : 'الزبون من المتجر'}
              </span>
            </div>
            {e.note && <p className="mt-0.5 whitespace-pre-line text-sm">{e.note}</p>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

function Actions({ order: o }: { order: OrderView }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [note, setNote] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [delivering, setDelivering] = useState(false);
  // The fee agreed on the phone, in pounds; empty keeps what the order has.
  const [fee, setFee] = useState('');
  const feeMinor = fee.trim() ? toMinorUnits(fee, 'SYP') : null;
  const feeBad = fee.trim() !== '' && feeMinor === null;
  const act = useMutation({
    mutationFn: async (action: OrderAction) =>
      api.orderAction(
        o.id,
        action,
        action === 'cancel'
          ? { reason: reason.trim() }
          : {
              ...(note.trim() ? { note: note.trim() } : {}),
              ...(action === 'confirm' && feeMinor !== null ? { deliveryFee: feeMinor } : {}),
            },
      ),
    onSuccess: async (next) => {
      queryClient.setQueryData(['order', o.id], next);
      setNote('');
      setCancelling(false);
      setDelivering(false);
      setReason('');
      setFee('');
      await queryClient.invalidateQueries({ queryKey: ['orders'] });
      await queryClient.invalidateQueries({ queryKey: ['orders-new'] });
      toast(`الطلب ${next.number}: ${ORDER_STATUS[next.status]}`);
    },
    onError: () => setDelivering(false),
  });

  const s = o.status;
  if (s === 'DELIVERED' || s === 'CANCELLED') {
    return (
      <Card>
        <h2 className="mb-2 font-bold">{s === 'DELIVERED' ? 'تم التسليم' : 'الطلب ملغى'}</h2>
        {s === 'DELIVERED' ? (
          <>
            <p className="text-ink-muted">قُبض المبلغ وسُجِّل البيع في وردية المتجر.</p>
            {o.saleId && (
              <Link
                to="/pos/receipts/$saleId"
                params={{ saleId: o.saleId }}
                search={{ print: false }}
                className="mt-2 inline-block text-brand underline"
              >
                عرض الفاتورة ←
              </Link>
            )}
          </>
        ) : (
          <p className="text-ink-muted">
            أُعيدت القطع المحجوزة إلى المخزون.
            {o.cancelReason && (
              <>
                <br />
                السبب: {o.cancelReason}
              </>
            )}
          </p>
        )}
      </Card>
    );
  }

  const busy = act.isPending;
  const reasonOk = reason.trim().length >= 2;
  return (
    <Card>
      <h2 className="mb-3 font-bold">الإجراء التالي</h2>
      {!cancelling ? (
        <div className="grid gap-3">
          <Field label="ملاحظة (اختياري)" hint="تظهر في سجل الطلب، ولا يراها الزبون">
            <textarea
              className={textarea}
              rows={2}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          {s === 'NEW' && o.fulfilment === 'DELIVERY' && (
            <Field
              label="أجرة التوصيل المتفق عليها (ل.س)"
              hint={
                o.deliveryFee === null
                  ? 'لم تُحدَّد لهذه المحافظة: اكتب ما اتفقت عليه مع الزبون'
                  : 'اتركه فارغاً لإبقاء أجرة المحافظة'
              }
            >
              <Input
                inputMode="decimal"
                dir="ltr"
                value={fee}
                onChange={(e) => setFee(e.target.value)}
              />
            </Field>
          )}
          {feeBad && <Alert>اكتب الأجرة بالأرقام، مثل 25000.</Alert>}
          {s === 'NEW' && (
            <Button disabled={busy || feeBad} onClick={() => act.mutate('confirm')}>
              تأكيد الطلب
            </Button>
          )}
          {s === 'CONFIRMED' && (
            <Button disabled={busy} onClick={() => act.mutate('dispatch')}>
              {o.fulfilment === 'PICKUP' ? 'جاهز للاستلام' : 'سُلِّم لشركة الشحن'}
            </Button>
          )}
          {s !== 'NEW' && (
            <Button
              variant={s === 'CONFIRMED' ? 'secondary' : 'primary'}
              disabled={busy}
              onClick={() => setDelivering(true)}
            >
              تم التسليم وقبض المبلغ
            </Button>
          )}
          <Button variant="danger" disabled={busy} onClick={() => setCancelling(true)}>
            إلغاء الطلب
          </Button>
        </div>
      ) : (
        <div className="grid gap-3">
          <Field label="سبب الإلغاء" hint="يُحفظ في سجل الطلب، وتعود القطع المحجوزة إلى المخزون">
            <textarea
              className={textarea}
              rows={3}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              disabled={busy || !reasonOk}
              onClick={() => act.mutate('cancel')}
            >
              تأكيد الإلغاء
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setCancelling(false)}>
              تراجع
            </Button>
          </div>
        </div>
      )}
      {act.error && (
        <div className="mt-3">
          <Alert>
            {errorText(act.error)}
            {act.error instanceof ApiError && act.error.code === 'NO_OPEN_SHIFT' && (
              <>
                {' '}
                <Link to="/pos" className="underline">
                  الذهاب إلى نقطة البيع ←
                </Link>
              </>
            )}
          </Alert>
        </div>
      )}
      {delivering && (
        <ConfirmDeliver
          order={o}
          busy={busy}
          onConfirm={() => act.mutate('deliver')}
          onClose={() => setDelivering(false)}
        />
      )}
    </Card>
  );
}

function ConfirmDeliver({
  order: o,
  busy,
  onConfirm,
  onClose,
}: {
  order: OrderView;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="deliver-title"
        className="w-full max-w-md rounded-xl bg-white p-5 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="deliver-title" className="mb-2 text-lg font-bold">
          تسليم الطلب {o.number} وقبض المبلغ
        </h2>
        <p className="mb-2">
          سيُسجَّل بيع القطع بقيمة <strong className="tabular">{syp(o.subtotal)}</strong> في وردية
          المتجر المفتوحة الآن، ويدخل المبلغ في حساب الدرج، وتخرج القطع المحجوزة من المخزون.
        </p>
        {o.deliveryFee !== null && o.deliveryFee !== '0' && (
          <p className="mb-2 text-sm">
            أجرة التوصيل ({syp(o.deliveryFee)}) تبقى لشركة الشحن، فلا تدخل في هذا البيع.
          </p>
        )}
        <p className="mb-4 text-sm text-ink-muted">
          اضغط «تأكيد» فقط بعد أن يصل المبلغ فعلاً. لا يمكن التراجع عن هذا من صفحة الطلب.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={onConfirm}>
            تأكيد: سُلِّم وقُبض المبلغ
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            تراجع
          </Button>
        </div>
      </div>
    </div>
  );
}
