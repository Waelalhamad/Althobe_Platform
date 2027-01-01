import {
  Alert,
  Button,
  Card,
  ConfirmButton,
  Input,
  PageTitle,
  useToast,
} from '@althobe/ui/components';
import { sound } from '@althobe/ui/sound';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { useRef, useState, type ReactNode } from 'react';
import { api, type Payment, type PosLookup, type PosSale, type PosSaleLine } from '../api';
import { dollarsDue, type Bill } from '../dollars';
import { errorText, formatMoney, payWayName } from '../format';
import { PAGES } from '../help';
import { can, meQuery, shopRateQuery, walletQuery } from '../queries';
import { useWorking } from '../update';
import { FindPiece } from './FindPiece';
import { LastReceipts } from './LastReceipts';
import { MixedPay } from './MixedPay';
import { currentShiftQuery, useStore } from './Pos';

const route = getRouteApi('/app/pos/return');

/** The owner's rules (2026-12-26). The server holds the first; the second is said to the manager. */
const EXCHANGE_DAYS = 7;
const REFUND_DAYS = 3;
const REASONS = ['القياس', 'اللون', 'عيب بالقطعة', 'غيّر رأيه'];

const daysSince = (at: string) => Math.floor((Date.now() - new Date(at).getTime()) / 86_400_000);
/** يوم · يومين · 3 أيام · 11 يوم */
const daysText = (n: number) =>
  n === 1 ? 'يوم' : n === 2 ? 'يومين' : n <= 10 ? `${n} أيام` : `${n} يوم`;
const dateOf = (at: string) => new Date(at).toLocaleString('ar-SY-u-nu-latn');

/** What `quantity` more pieces of a line are worth: what was paid for them (the server's rule). */
function worth(line: PosSaleLine, quantity: number): bigint {
  const upTo = (n: number) => (BigInt(line.netTotal) * BigInt(n)) / BigInt(line.quantity);
  return upTo(line.refunded + quantity) - upTo(line.refunded);
}

/** إرجاع أو استبدال (ADR-032): find the sale, tick what came back, then swap it or pay it back. */
export function ReturnPage() {
  const store = useStore();
  const { data: user } = useQuery(meQuery);
  const { saleId } = route.useSearch();
  const navigate = useNavigate();
  const { data: sale, error } = useQuery({
    queryKey: ['pos', 'sale', saleId],
    queryFn: async () => api.posSale(saleId!),
    enabled: Boolean(saleId),
  });
  const choose = (id: string | undefined) =>
    void navigate({ to: '/pos/return', search: { saleId: id } });

  if (!store) return <p className="text-ink-muted">جارٍ التحميل…</p>;
  return (
    <>
      <PageTitle intro={saleId ? PAGES.posReturn : PAGES.posReceipts}>
        {saleId ? 'إرجاع أو استبدال' : 'آخر الفواتير'}
      </PageTitle>
      {error && <Alert>{errorText(error)}</Alert>}
      {!saleId ? (
        <>
          {can(user, 'admin.gifts') && (
            <Link to="/gifts" className="mb-3 inline-block font-medium text-brand underline">
              🎁 القطعة كانت هدية؟ بدّلها من الهدايا ←
            </Link>
          )}
          <LastReceipts storeId={store.id} onReturn={choose} />
        </>
      ) : sale ? (
        <Return key={sale.id} sale={sale} storeId={store.id} onOther={() => choose(undefined)} />
      ) : (
        !error && <p className="text-ink-muted">جارٍ التحميل…</p>
      )}
    </>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <Card className="mb-4">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
        <span className="tabular flex size-8 items-center justify-center rounded-full bg-brand text-white">
          {n}
        </span>
        {title}
      </h2>
      {children}
    </Card>
  );
}

interface Item {
  lookup: PosLookup;
  quantity: number;
}

function Return({
  sale,
  storeId,
  onOther,
}: {
  sale: PosSale;
  storeId: string;
  onOther: () => void;
}) {
  const { data: user } = useQuery(meQuery);
  const { data: shift, isLoading } = useQuery(currentShiftQuery(storeId));
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const left = sale.lines.filter((l) => l.quantity > l.refunded);
  // One piece sold: that is the one that came back.
  const [counts, setCounts] = useState<Record<number, number>>(() =>
    left.length === 1 && left[0]!.quantity - left[0]!.refunded === 1
      ? { [left[0]!.lineNo]: 1 }
      : {},
  );
  const [damaged, setDamaged] = useState<Record<number, boolean>>({});
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'exchange' | 'refund' | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  // ADR-036: what was paid in dollars or by wallet goes back that way, unless pounds are chosen.
  const [sameWay, setSameWay] = useState(true);
  const [key] = useState(() => crypto.randomUUID());
  useWorking(left.length > 0);

  const manager = can(user, 'retail.manage');
  const days = daysSince(sale.createdAt);
  const lines = left
    .filter((l) => (counts[l.lineNo] ?? 0) > 0)
    .map((l) => ({
      lineNo: l.lineNo,
      quantity: counts[l.lineNo]!,
      damaged: damaged[l.lineNo] ? counts[l.lineNo]! : 0,
    }));
  const back = left.reduce((sum, l) => sum + worth(l, counts[l.lineNo] ?? 0), 0n);
  // What was paid with points comes back as points, not money (ADR-021); rounded up to a pound.
  const pointsBack =
    BigInt(sale.pointsSyp) === 0n ? 0n : (BigInt(sale.pointsSyp) * back) / BigInt(sale.total);
  const taken = items.reduce((sum, i) => sum + BigInt(i.lookup.price!) * BigInt(i.quantity), 0n);
  const difference = taken - (back - pointsBack);
  const due = difference > 0n ? ((difference + 99n) / 100n) * 100n : 0n;
  // ADR-038: bought on an account in dollars: what comes back goes off it, what is taken goes on it,
  // and the drawer has no part in it unless some of the sale was paid.
  const { data: shop } = useQuery(shopRateQuery);
  const { data: wallet } = useQuery(walletQuery);
  // ADR-044: the difference in other ways than pounds in cash.
  const [paying, setPaying] = useState(false);
  const usdAccount = sale.onAccountUsd !== '0';
  const allOwed = sale.onAccount === sale.total;
  const everything =
    left.every((l) => counts[l.lineNo] === l.quantity) && !left.some((l) => l.refunded);
  const offAccount =
    everything && left.length === sale.lines.length
      ? BigInt(sale.onAccountUsd)
      : share(BigInt(sale.onAccountUsd), back, BigInt(sale.total));
  const onAccount = shop?.rate
    ? dollarsDue(
        items.map((i) => ({
          priceUsd: i.lookup.priceUsd,
          price: i.lookup.price!,
          quantity: i.quantity,
        })),
        taken,
        shop.rate,
      )
    : null;
  // The new pieces, less what came back: only when none of it is on an account.
  const bill: Bill | null =
    onAccount !== null && shop?.rate && sale.onAccount === '0' && difference > 0n
      ? {
          due: taken,
          dollars: onAccount,
          rate: shop.rate,
          buyRate: shop.buyRate ?? shop.rate,
          already: back - pointsBack,
        }
      : null;
  const ready = Boolean(shift) && lines.length > 0 && reason.trim().length > 0;
  const late = days > EXCHANGE_DAYS && !manager;

  const done = async (result: PosSale, said: string) => {
    sound.ok();
    toast(said);
    void queryClient.invalidateQueries({ queryKey: ['pos'] });
    void queryClient.invalidateQueries({ queryKey: ['balances'] });
    await navigate({
      to: '/pos/receipts/$saleId',
      params: { saleId: result.id },
      search: { print: true },
    });
  };
  const refund = useMutation({
    mutationFn: async () =>
      api.refund(
        sale.id,
        {
          shiftId: shift!.id,
          lines,
          reason: reason.trim(),
          ...(sale.sameWay && sameWay ? { sameWay: true } : {}),
        },
        key,
      ),
    onSuccess: async (r) => {
      const [p] = r.payments;
      await done(
        r,
        p
          ? `تم الإرجاع — رجّعله ${formatMoney(p.amount.replace('-', ''), p.currency)} (${payWayName(p)})`
          : 'تم الإرجاع',
      );
    },
    onError: () => sound.bad(),
  });
  const exchange = useMutation({
    mutationFn: async (mixed?: { payments: Payment[]; changeUsd: bigint }) =>
      api.exchange(
        sale.id,
        {
          shiftId: shift!.id,
          lines,
          reason: reason.trim(),
          items: items.map((i) => ({ variantId: i.lookup.variant.id, quantity: i.quantity })),
          ...(mixed
            ? { payments: mixed.payments, changeUsd: mixed.changeUsd.toString() }
            : { paid: usdAccount ? '0' : due.toString() }),
        },
        key,
      ),
    onSuccess: async (r) => done(r, 'تم الاستبدال'),
    onError: () => sound.bad(),
  });

  if (left.length === 0) {
    return (
      <Card>
        <p className="mb-3 text-lg font-bold">
          {sale.cancelled ? 'هالفاتورة ملغاة.' : 'كل قطع هالفاتورة رجعت قبل.'}
        </p>
        <Button onClick={onOther}>فاتورة تانية</Button>
      </Card>
    );
  }

  return (
    <div className="max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="tabular text-lg font-bold">
          فاتورة {sale.receiptYear}/{sale.receiptNo}
        </span>
        <span className="tabular text-ink-muted">
          {dateOf(sale.createdAt)}
          {days > 0 && ` · قبل ${daysText(days)}`}
        </span>
        <Button variant="ghost" onClick={onOther}>
          فاتورة تانية
        </Button>
      </div>
      {!isLoading && !shift && (
        <div className="mb-4">
          <Alert tone="warn">
            افتح وردية من «نقطة البيع» أولاً: المصاري بتدخل وبتطلع من درجها.
          </Alert>
        </div>
      )}

      <Step n={2} title="شو رجع؟">
        <div className="flex flex-col gap-3">
          {left.map((l) => {
            const most = l.quantity - l.refunded;
            const count = counts[l.lineNo] ?? 0;
            const set = (n: number) =>
              setCounts({ ...counts, [l.lineNo]: Math.max(0, Math.min(most, n)) });
            const name = `${l.variant.productName} · ${l.variant.title}`;
            return (
              <div
                key={l.lineNo}
                className={`rounded-xl border-2 p-3 ${count > 0 ? 'border-brand bg-blush' : 'border-stone'}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-bold">{name}</div>
                    <div className="tabular text-sm text-ink-muted">
                      اشترى {l.quantity} · دفع {formatMoney(l.netTotal, 'SYP')}
                      {l.refunded > 0 && ` · رجع قبل ${l.refunded}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      disabled={count === 0}
                      aria-label={`أقل: ${name}`}
                      onClick={() => set(count - 1)}
                    >
                      −
                    </Button>
                    <span className="tabular w-8 text-center text-2xl font-bold">{count}</span>
                    <Button
                      variant="secondary"
                      disabled={count === most}
                      aria-label={`أكتر: ${name}`}
                      onClick={() => set(count + 1)}
                    >
                      +
                    </Button>
                  </div>
                </div>
                {count > 0 && (
                  <label className="mt-2 flex min-h-10 items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-5 accent-brand"
                      checked={damaged[l.lineNo] ?? false}
                      onChange={(e) => setDamaged({ ...damaged, [l.lineNo]: e.target.checked })}
                    />
                    رجعت معيوبة — سجّلها تالف وما تنباع مرة تانية
                  </label>
                )}
              </div>
            );
          })}
        </div>
        <div className="mt-4 mb-2 font-semibold">ليش؟</div>
        <div className="flex flex-wrap gap-2">
          {REASONS.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reason === r}
              onClick={() => setReason(r)}
              className={`min-h-11 rounded-full border px-4 font-medium ${
                reason === r ? 'border-brand bg-brand text-white' : 'border-stone bg-white'
              }`}
            >
              {r}
            </button>
          ))}
          <div className="min-w-48 flex-1">
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="أو اكتب السبب"
              aria-label="السبب"
              className="min-h-11"
            />
          </div>
        </div>
      </Step>

      {lines.length > 0 && (
        <Step n={3} title="شو بدو الزبون؟">
          <p className="tabular mb-3 text-ink-muted">
            قيمة يلي رجع: <b className="text-ink">{formatMoney(back.toString(), 'SYP')}</b>
            {pointsBack > 0n && ` (منها ${formatMoney(pointsBack.toString(), 'SYP')} بترجع نقاط)`}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Choice
              on={mode === 'exchange'}
              disabled={late}
              title="🔁 استبدال"
              text={late ? 'مرّ أكتر من أسبوع — عند المدير' : 'ياخد قطعة تانية بدالها'}
              onClick={() => setMode('exchange')}
            />
            <Choice
              on={mode === 'refund'}
              disabled={!manager}
              title="💵 إرجاع المصاري"
              text={manager ? 'منرجّعله يلي دفعه' : 'عند المدير بس'}
              onClick={() => setMode('refund')}
            />
          </div>
          {mode === 'exchange' && days > EXCHANGE_DAYS && (
            <div className="mt-3">
              <Alert tone="warn">
                مرّ {daysText(days)} على البيع، والاستبدال خلال {EXCHANGE_DAYS} أيام. إنت مدير،
                فبتقدر تكمّل.
              </Alert>
            </div>
          )}
          {mode === 'refund' && days > REFUND_DAYS && (
            <div className="mt-3">
              <Alert tone="warn">
                مرّ {daysText(days)} على البيع، والإرجاع خلال {REFUND_DAYS} أيام. إنت مدير، فبتقدر
                تكمّل.
              </Alert>
            </div>
          )}
        </Step>
      )}

      {lines.length > 0 && mode === 'exchange' && (
        <Step n={4} title="امسح القطعة الجديدة">
          <TakeItems locationId={storeId} items={items} onChange={setItems} />
          {items.length > 0 && (
            <>
              <div
                className={`my-4 rounded-xl p-4 text-center ${difference > 0n ? 'bg-warn-soft text-warn' : 'bg-ok-soft text-ok'}`}
              >
                <div className="tabular text-sm">
                  الجديد {formatMoney(taken.toString(), 'SYP')} − الراجع{' '}
                  {formatMoney((back - pointsBack).toString(), 'SYP')}
                </div>
                <div className="tabular text-3xl font-bold">
                  {usdAccount
                    ? 'على حسابه بالدولار'
                    : difference === 0n
                      ? 'بدون فرق'
                      : difference > 0n
                        ? `الزبون بيدفع ${formatMoney(due.toString(), 'SYP')}`
                        : sale.onAccount === '0'
                          ? `رجّعله ${formatMoney((-difference).toString(), 'SYP')}`
                          : `إله ${formatMoney((-difference).toString(), 'SYP')}`}
                </div>
                {usdAccount && (
                  <div className="tabular text-lg">
                    {allOwed
                      ? `بينزل ${formatMoney(offAccount.toString(), 'USD')} ثمن الراجع`
                      : 'بينزل ثمن الراجع أولاً'}
                    {onAccount !== null &&
                      `، وبينكتب ${formatMoney(onAccount.toString(), 'USD')} ثمن الجديد`}
                    {!allOwed && '، ويلي دفعه كاش بينحسبله. النتيجة عالورقة'}
                  </div>
                )}
                {!usdAccount && difference < 0n && sale.onAccount !== '0' && (
                  <div>بتنقص من حسابه أولاً، والباقي كاش متل المكتوب عالورقة.</div>
                )}
              </div>
              {exchange.isError && (
                <div className="mb-3">
                  <Alert>{errorText(exchange.error)}</Alert>
                </div>
              )}
              <ConfirmButton
                size="lg"
                className="min-h-16 w-full text-xl"
                disabled={!ready || exchange.isPending}
                onConfirm={() => exchange.mutate(undefined)}
              >
                {bill ? 'تأكيد الاستبدال — الفرق كاش ليرة' : 'تأكيد الاستبدال وطباعة الورقة'}
              </ConfirmButton>
              {bill && (
                <Button
                  size="lg"
                  variant="secondary"
                  className="mt-2 min-h-16 w-full text-xl"
                  disabled={!ready || exchange.isPending}
                  onClick={() => {
                    exchange.reset();
                    setPaying(true);
                  }}
                >
                  🔀 بيدفع الفرق بطريقة تانية (دولار، شام كاش…)
                </Button>
              )}
              {paying && bill && (
                <MixedPay
                  bill={bill}
                  wallet={wallet?.isActive ? wallet : null}
                  busy={exchange.isPending}
                  error={exchange.isError ? errorText(exchange.error) : null}
                  onPay={(payments, changeUsd) => exchange.mutate({ payments, changeUsd })}
                  onScan={() => setPaying(false)}
                  onClose={() => setPaying(false)}
                />
              )}
            </>
          )}
        </Step>
      )}

      {lines.length > 0 && mode === 'refund' && (
        <Step n={4} title="رجّع المصاري">
          {sale.sameWay && (
            <div className="mb-3 grid gap-2 sm:grid-cols-2">
              <Choice
                on={sameWay}
                title={payWayName(sale.sameWay)}
                text={
                  sale.sameWay.method === 'SHAM_CASH'
                    ? 'متل ما دفع: حوّله من تطبيق المحل'
                    : 'متل ما دفع: من الدرج'
                }
                disabled={false}
                onClick={() => setSameWay(true)}
              />
              <Choice
                on={!sameWay}
                title="كاش ليرة"
                text="من الدرج"
                disabled={false}
                onClick={() => setSameWay(false)}
              />
            </div>
          )}
          <div className="tabular mb-4 rounded-xl bg-warn-soft p-4 text-center text-3xl font-bold text-warn">
            {sale.sameWay?.currency === 'USD' && sameWay
              ? `رجّعله ${formatMoney(dollarsShare(sale, back).toString(), 'USD')}`
              : sale.onAccount === '0'
                ? `رجّعله ${formatMoney((back - pointsBack).toString(), 'SYP')}`
                : usdAccount && allOwed
                  ? `بينقص ${formatMoney(offAccount.toString(), 'USD')} من حساب ${sale.party?.nameAr ?? 'الزبون'}`
                  : `بينقص من حساب ${sale.party?.nameAr ?? 'الزبون'} أولاً`}
          </div>
          {refund.isError && (
            <div className="mb-3">
              <Alert>{errorText(refund.error)}</Alert>
            </div>
          )}
          <ConfirmButton
            size="lg"
            variant="danger"
            className="min-h-16 w-full text-xl"
            disabled={!ready || refund.isPending}
            onConfirm={() => refund.mutate()}
          >
            تأكيد الإرجاع وطباعة الورقة
          </ConfirmButton>
        </Step>
      )}
      {lines.length > 0 && mode && !reason.trim() && (
        <p className="font-bold text-bad">اختار السبب بالخطوة 2 لتقدر تكمّل.</p>
      )}
    </div>
  );
}

/** The dollars this part of the sale was: the server's share, to the nearest whole dollar (ADR-036). */
const dollarsShare = (sale: PosSale, part: bigint) =>
  share(BigInt(sale.payments[0]!.amount), part, BigInt(sale.total));

function share(paid: bigint, part: bigint, whole: bigint): bigint {
  const d = whole * 100n;
  const dollars = ((paid * part * 2n + d) / (2n * d)) * 100n;
  return dollars < paid ? dollars : paid;
}

function Choice({
  on,
  title,
  text,
  disabled,
  onClick,
}: {
  on: boolean;
  title: string;
  text: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={`min-h-20 rounded-xl border-2 p-3 text-start disabled:opacity-50 ${
        on ? 'border-brand bg-blush' : 'border-stone bg-white enabled:hover:border-brand'
      }`}
    >
      <div className="text-xl font-bold">{title}</div>
      <div className="text-ink-muted">{text}</div>
    </button>
  );
}

/** The new pieces: scanned like a sale, at today's price. */
function TakeItems({
  locationId,
  items,
  onChange,
}: {
  locationId: string;
  items: Item[];
  onChange: (items: Item[]) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [searching, setSearching] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const lookup = useMutation({
    mutationFn: async (barcode: string) => api.posLookup(barcode, locationId),
    onSuccess: (found) => {
      if (found.price === null) {
        sound.bad();
        setProblem('هالقطعة ما إلها سعر — اطلب من المدير يحط سعرها');
        return;
      }
      sound.ok();
      setProblem(null);
      const at = items.findIndex((i) => i.lookup.variant.id === found.variant.id);
      onChange(
        at === -1
          ? [...items, { lookup: found, quantity: 1 }]
          : items.map((i, n) => (n === at ? { ...i, quantity: i.quantity + 1 } : i)),
      );
    },
    onError: (error) => {
      sound.bad();
      setProblem(errorText(error));
    },
  });
  return (
    <>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) lookup.mutate(code.trim());
          setCode('');
        }}
      >
        <Input
          ref={ref}
          autoFocus
          dir="ltr"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="امسح الباركود…"
          aria-label="باركود القطعة الجديدة"
          className="min-h-14 text-xl"
        />
        <Button
          size="lg"
          variant="secondary"
          className="whitespace-nowrap"
          onClick={() => setSearching(true)}
        >
          الباركود رايح؟
        </Button>
      </form>
      {problem && <p className="mt-2 font-bold text-bad">{problem}</p>}
      {items.map((i) => (
        <div
          key={i.lookup.variant.id}
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone p-3"
        >
          <span className="font-bold">
            {i.lookup.variant.product.nameAr} · {i.lookup.variant.title}
          </span>
          <span className="tabular">
            {i.quantity} × {formatMoney(i.lookup.price, 'SYP')}
          </span>
          <Button
            variant="ghost"
            onClick={() =>
              onChange(items.filter((x) => x.lookup.variant.id !== i.lookup.variant.id))
            }
          >
            شيلها
          </Button>
        </div>
      ))}
      {searching && (
        <FindPiece
          locationId={locationId}
          onPick={(piece) => {
            setSearching(false);
            lookup.mutate(piece.barcode);
          }}
          onClose={() => setSearching(false)}
        />
      )}
    </>
  );
}
