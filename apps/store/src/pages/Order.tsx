import { useEffect, type ReactNode } from 'react';
import { api, errorText, formatPrice, localPhone, type Order, type OrderStatus } from '../api';
import { lastOrder } from '../cart';
import { CheckIcon, CloseIcon, WhatsAppIcon } from '../components/icons';
import { Link, Notice, Skeleton } from '../components/ui';
import { useLoad, useTitle } from '../hooks';
import { useShop, whatsappLink } from '../shop';
import { dateTime } from '../words';

const LABEL: Record<OrderStatus, string> = {
  NEW: 'تم استلام الطلب',
  CONFIRMED: 'تم التأكيد',
  SHIPPED: 'تم الشحن',
  READY: 'جاهز للاستلام',
  DELIVERED: 'تم التسليم',
  CANCELLED: 'أُلغي الطلب',
};

const NEXT: Record<OrderStatus, string> = {
  NEW: 'سنتواصل معك عبر الهاتف أو واتساب لتأكيد الطلب. لا تدفع شيئاً الآن.',
  CONFIRMED: 'تأكّد طلبك ونجهّزه الآن.',
  SHIPPED: 'طلبك في الطريق إليك. جهّز المبلغ للدفع عند الاستلام.',
  READY: 'طلبك جاهز في الفرع. تدفع حين تستلمه.',
  DELIVERED: 'استلمت طلبك. شكراً لثقتك بكشخة.',
  CANCELLED: 'أُلغي هذا الطلب. إن كان لديك سؤال فراسلنا.',
};

export function OrderPage({ token }: { token: string }) {
  const { data: order, error } = useLoad(async () => api.order(token), token);
  useTitle(order ? `طلب رقم ${order.number}` : 'طلبك');

  useEffect(() => {
    if (order) lastOrder.set(order.token);
  }, [order]);

  if (error !== undefined) {
    return (
      <div className="shell max-w-3xl pt-12">
        <Notice>{errorText(error)}</Notice>
        <Link to="/track" className="btn-primary mt-6">
          تتبّع طلباً برقمه
        </Link>
      </div>
    );
  }
  if (!order) {
    return (
      <div className="shell max-w-4xl pt-12">
        <Skeleton className="mx-auto h-16 w-16 rounded-full" />
        <Skeleton className="mx-auto mt-5 h-8 w-64" />
        <Skeleton className="mx-auto mt-3 h-5 w-80 max-w-full" />
        <Skeleton className="mt-10 h-40 w-full rounded-3xl" />
        <Skeleton className="mt-6 h-64 w-full rounded-3xl" />
      </div>
    );
  }
  return <OrderView order={order} />;
}

function OrderView({ order }: { order: Order }) {
  const { whatsapp, info } = useShop();
  const cancelled = order.status === 'CANCELLED';
  const money = (p: Order['total']) => formatPrice(p, order.currency);
  const fresh = order.status === 'NEW';

  return (
    <div className="shell max-w-4xl pt-10 sm:pt-14">
      <header className="text-center animate-rise">
        <span
          className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full text-3xl ${
            cancelled ? 'bg-bad-soft text-bad' : 'bg-charcoal-dark text-bronze-light'
          }`}
        >
          {cancelled ? <CloseIcon /> : <CheckIcon />}
        </span>
        <p className="eyebrow mt-5">{fresh ? 'شكراً لطلبك' : 'طلبك من كشخة'}</p>
        <h1 className="mt-1 text-3xl font-bold text-charcoal-dark sm:text-4xl">
          طلب رقم <span className="tabular">{order.number}</span>
        </h1>
        <p className="mx-auto mt-3 max-w-xl leading-8 text-ink-muted">{NEXT[order.status]}</p>
        <p className="mt-1 text-sm text-ink-muted/80">
          احفظ رابط هذه الصفحة لتتابع طلبك، أو تتبّعه برقمه ورقم موبايلك.
        </p>
      </header>

      <Timeline order={order} />

      <div className="mt-6 grid items-start gap-6 md:grid-cols-[1.3fr_1fr]">
        <section className="card p-6">
          <h2 className="text-lg font-bold text-charcoal-dark">القطع</h2>
          <ul className="mt-4 divide-y divide-line">
            {order.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-4 py-3">
                <span>
                  <span className="block font-semibold text-charcoal-dark">{l.title}</span>
                  <span className="block text-sm text-ink-muted">
                    {l.size && <>القياس: {l.size} · </>}
                    الكمية: <span className="tabular">{l.quantity}</span>
                    {l.quantity > 1 && (
                      <>
                        {' '}
                        · <span className="tabular">{money(l.unitPrice)}</span> للقطعة
                      </>
                    )}
                  </span>
                </span>
                <span className="tabular shrink-0 font-semibold">{money(l.total)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-2 space-y-2 border-t border-line pt-4">
            <div className="flex justify-between">
              <dt className="text-ink-muted">المجموع الفرعي</dt>
              <dd className="tabular font-semibold">{money(order.subtotal)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">
                {order.fulfilment === 'PICKUP' ? 'الاستلام من الفرع' : 'التوصيل'}
              </dt>
              <dd className="tabular font-semibold">
                {order.fulfilment === 'PICKUP'
                  ? 'بلا رسوم'
                  : order.deliveryFee
                    ? money(order.deliveryFee)
                    : 'تُحدَّد عند التأكيد'}
              </dd>
            </div>
            <div className="flex items-baseline justify-between border-t border-line pt-3">
              <dt className="font-bold text-charcoal-dark">المجموع عند الاستلام</dt>
              <dd className="tabular text-xl font-bold text-charcoal-dark">{money(order.total)}</dd>
            </div>
            {order.currency === 'USD' && order.total.usd !== null && (
              <p className="text-sm text-ink-muted">
                يعادل {formatPrice(order.total, 'SYP')}. الطلب مسجّل بالليرة السورية.
              </p>
            )}
            {order.fulfilment === 'DELIVERY' && !order.deliveryFee && (
              <p className="text-sm text-ink-muted">يُضاف إليه رسم التوصيل حين نؤكّد الطلب معك.</p>
            )}
          </dl>
        </section>

        <div className="space-y-6">
          <section className="card p-6">
            <h2 className="text-lg font-bold text-charcoal-dark">
              {order.fulfilment === 'PICKUP' ? 'الاستلام من الفرع' : 'التوصيل'}
            </h2>
            <dl className="mt-4 space-y-3 leading-7">
              <Detail label="الاسم">{order.name}</Detail>
              <Detail label="الموبايل">
                <span dir="ltr">{localPhone(order.phone)}</span>
              </Detail>
              {order.fulfilment === 'DELIVERY' ? (
                <>
                  {order.zone && <Detail label="المحافظة">{order.zone.name}</Detail>}
                  {order.address && <Detail label="العنوان">{order.address}</Detail>}
                </>
              ) : (
                <>
                  {info?.address && <Detail label="الفرع">{info.address}</Detail>}
                  {info?.hours && <Detail label="أوقات العمل">{info.hours}</Detail>}
                </>
              )}
              {order.notes && <Detail label="ملاحظات">{order.notes}</Detail>}
              <Detail label="الدفع">عند الاستلام</Detail>
            </dl>
          </section>

          {whatsapp && (
            <section className="card p-6">
              <h2 className="font-bold text-charcoal-dark">لديك سؤال عن طلبك؟</h2>
              <p className="mt-1 text-sm leading-7 text-ink-muted">
                راسلنا وسنرد عليك في أقرب وقت.
              </p>
              <a
                href={whatsappLink(
                  whatsapp,
                  `مرحباً، بخصوص طلبي رقم ${order.number} من متجر كشخة.\n${window.location.href}`,
                )}
                target="_blank"
                rel="noopener"
                className="btn-whatsapp mt-4 w-full"
              >
                <WhatsAppIcon className="text-xl" />
                راسلنا عبر واتساب
              </a>
            </section>
          )}
        </div>
      </div>

      <div className="mt-10 text-center">
        <Link to="/products" className="btn-outline">
          متابعة التسوق
        </Link>
      </div>
    </div>
  );
}

function Timeline({ order }: { order: Order }) {
  const steps: OrderStatus[] = [
    'NEW',
    'CONFIRMED',
    order.fulfilment === 'PICKUP' ? 'READY' : 'SHIPPED',
    'DELIVERED',
  ];
  const at = new Map(order.events.map((e) => [e.status, e.at]));
  const cancelled = order.status === 'CANCELLED';
  // How far the order got: the last step it reached (a cancelled order stops there).
  const reached = steps.reduce((last, s, i) => (at.has(s) || s === order.status ? i : last), 0);
  const shown: { status: OrderStatus; done: boolean; at?: string }[] = cancelled
    ? [
        ...steps.slice(0, reached + 1).map((s) => ({ status: s, done: true, at: at.get(s) })),
        { status: 'CANCELLED', done: true, at: at.get('CANCELLED') },
      ]
    : steps.map((s, i) => ({ status: s, done: i <= reached, at: at.get(s) }));

  return (
    <section className="card mt-10 p-6 sm:p-8" aria-label="حالة الطلب">
      <ol className="grid gap-5 sm:flex sm:gap-0">
        {shown.map((step, i) => {
          const isCancel = step.status === 'CANCELLED';
          const current = !cancelled && i === reached;
          return (
            <li
              key={step.status}
              className="relative flex gap-4 sm:flex-1 sm:flex-col sm:items-center sm:text-center"
            >
              {i < shown.length - 1 && (
                <span
                  className={`absolute top-10 start-[1.1rem] h-[calc(100%-1.25rem)] w-0.5 sm:top-[1.1rem] sm:start-[calc(50%+1.5rem)] sm:h-0.5 sm:w-[calc(100%-3rem)] ${
                    shown[i + 1]!.done && !shown[i + 1]!.status.startsWith('CANCEL')
                      ? 'bg-charcoal-dark'
                      : 'bg-line'
                  }`}
                />
              )}
              <span
                className={`relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg ${
                  isCancel
                    ? 'bg-bad text-white'
                    : step.done
                      ? 'bg-charcoal-dark text-bronze-light'
                      : 'border-2 border-line bg-white text-ink-muted'
                } ${current ? 'ring-4 ring-bronze/25' : ''}`}
              >
                {isCancel ? (
                  <CloseIcon />
                ) : step.done ? (
                  <CheckIcon />
                ) : (
                  <span className="h-2 w-2 rounded-full bg-line" />
                )}
              </span>
              <span className="sm:mt-3">
                <span
                  className={`block font-bold ${
                    isCancel ? 'text-bad' : step.done ? 'text-charcoal-dark' : 'text-ink-muted/70'
                  }`}
                >
                  {LABEL[step.status]}
                </span>
                {step.at && (
                  <span className="tabular block text-sm text-ink-muted">{dateTime(step.at)}</span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-24 shrink-0 text-ink-muted">{label}</dt>
      <dd className="font-semibold text-charcoal-dark">{children}</dd>
    </div>
  );
}
