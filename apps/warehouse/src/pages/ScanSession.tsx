import {
  Alert,
  Button,
  Card,
  Code,
  ConfirmButton,
  Field,
  Input,
  PageTitle,
  Select,
  useToast,
} from '@althobe/ui/components';
import { newScanId, useScanInput } from '@althobe/ui/scanner';
import { sound } from '@althobe/ui/sound';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { isTransient, sendScan } from '../scan-retry';
import {
  api,
  ApiError,
  type Balance,
  type Currency,
  type ReceiptSource,
  type ScanLine,
  type ScanSession,
  type Variant,
} from '../api';
import {
  errorText,
  formatMoney,
  normalizeDigits,
  CURRENCY_SYMBOL,
  formatPrice,
  formatRetail,
  formatQuantity,
  fromMinorUnits,
  SESSION_KIND,
  toMinorUnits,
  toUsdCents,
} from '../format';
import { PhotoThumb } from '../photo';
import { useVariantFilters } from '../stock-filters';
import { ShipmentExpected, ShipmentSendNote } from './Shipments';
import { GiftCard, GiftDone, giftBody, giftReady, NO_GIFT, type GiftDraft } from './GiftForm';
import {
  balancesQuery,
  boxesQuery,
  can,
  categoriesQuery,
  optionGroupsQuery,
  locationsQuery,
  meQuery,
  partiesQuery,
  ratesQuery,
  sessionQuery,
} from '../queries';

const route = getRouteApi('/app/sessions/$sessionId');
// Keyed so the page can hold "confirm" while a typed quantity or cost is still saving.
const lineSaveKey = (id: string) => ['line-save', id];

/**
 * The terms a receipt or goods out is confirmed with (ADR-016). A receipt always says where the
 * goods came from (developer report F-01): a supplier on credit, a cash purchase, stock owned
 * before the system, or the owner's own goods. Goods out may go on a wholesale customer.
 */
interface Terms {
  source: ReceiptSource | '';
  partyId: string;
  invoiceNo: string;
  /** Part or all of it paid from a box now. */
  paidNow: boolean;
  boxId: string;
  /** Box currency (a receipt's cash) or the customer's minor units (goods out). */
  amount: string;
  /** The receiver looked at the costs that stand out (F-07). */
  costChecked: boolean;
}
const NO_TERMS: Terms = {
  source: '',
  partyId: '',
  invoiceNo: '',
  paidNow: false,
  boxId: '',
  amount: '',
  costChecked: false,
};

const SOURCES: { key: ReceiptSource; label: string; hint: string; money?: boolean }[] = [
  { key: 'SUPPLIER', label: 'من مورد', hint: 'بالدين، أو جزء كاش' },
  { key: 'CASH', label: 'شراء نقدي', hint: 'دفعت من صندوق', money: true },
  { key: 'OPENING', label: 'بضاعة موجودة من قبل', hint: 'رصيد افتتاحي — ما حدا إله شي' },
  { key: 'OWNER', label: 'من المالك / إنتاج داخلي', hint: 'على جاري المالك' },
];

/**
 * Lines whose cost is more than 15% away from the other sizes of the same product in this
 * receipt, or from what the same size already costs in this warehouse (F-07): a typo in a cost
 * goes straight into the stock's value. `inStock`: average cost per variant, USD cents.
 */
function costOutliers(session: ScanSession, inStock?: Map<string, bigint>): string[] {
  const usd = session.lines.map((l) =>
    l.unitCost
      ? BigInt(toUsdCents(l.unitCost.amount, l.unitCost.currency, l.unitCost.rateToBase))
      : null,
  );
  const out: string[] = [];
  session.lines.forEach((l, i) => {
    const mine = usd[i];
    if (mine === null || mine === undefined) return;
    const others = usd.filter(
      (c, j): c is bigint =>
        j !== i && c !== null && session.lines[j]!.variant.product.id === l.variant.product.id,
    );
    const before = inStock?.get(l.variant.id);
    if (before && before > 0n) {
      const gap = mine - before;
      if ((gap < 0n ? -gap : gap) * 100n > 15n * before) {
        out.push(
          `${l.variant.title}: ${formatMoney(mine.toString())} والموجود منو بالمخزن بـ ${formatMoney(before.toString())}`,
        );
        return;
      }
    }
    if (others.length === 0) return;
    const n = BigInt(others.length);
    const sum = others.reduce((a, b) => a + b, 0n);
    const gap = mine * n - sum;
    // |mine − average| > 15% of the average, without dividing.
    if (sum > 0n && (gap < 0n ? -gap : gap) * 100n > 15n * sum) {
      out.push(
        `${l.variant.title}: ${formatMoney(mine.toString())} والباقي حوالي ${formatMoney((sum / n).toString())}`,
      );
    }
  });
  return out;
}

type LastScan =
  { status: 'ok' | 'dup'; line: ScanLine } | { status: 'bad'; code: string; message: string };

/**
 * docs/inventory.md → "Barcode workflow — scan sessions". A draft: scanning changes nothing in
 * stock until the session is confirmed, and then everything posts at once.
 */
export function ScanSessionPage() {
  const { sessionId } = route.useParams();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: session, error: loadError } = useQuery(sessionQuery(sessionId));
  const { data: locations = [] } = useQuery(locationsQuery);
  const { data: user } = useQuery(meQuery);

  const [last, setLast] = useState<LastScan | null>(null);
  const [pending, setPending] = useState(0);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const open = session?.status === 'OPEN';
  const savingLines = useIsMutating({ mutationKey: lineSaveKey(sessionId) });
  const costed = session?.kind === 'OPENING' || session?.kind === 'RECEIVE';
  // Outgoing sessions take stock away from the source: show what is available there, so an
  // over-scan is visible before confirming rather than refused after.
  const outgoing =
    session?.kind === 'TRANSFER' ||
    session?.kind === 'DAMAGE' ||
    session?.kind === 'SALE' ||
    session?.kind === 'GIFT';
  const { data: sourceBalances } = useQuery({
    ...balancesQuery(session?.locationId ?? ''),
    // A receipt checks its costs against what the same sizes already cost here (F-07).
    enabled: Boolean(open && (outgoing || session?.kind === 'RECEIVE') && session?.locationId),
  });

  const updateLine = (line: ScanLine) =>
    queryClient.setQueryData<ScanSession>(sessionQuery(sessionId).queryKey, (old) => {
      if (!old) return old;
      const exists = old.lines.some((l) => l.variant.id === line.variant.id);
      const lines = exists
        ? old.lines.map((l) => (l.variant.id === line.variant.id ? line : l))
        : [...old.lines, line];
      return { ...old, lines, totalQuantity: lines.reduce((sum, l) => sum + l.quantity, 0) };
    });

  // Scans are queued, never awaited by the input: the next scan is accepted immediately.
  const handleScan = (code: string) => {
    const scanId = newScanId();
    setPending((n) => n + 1);
    queue.current = queue.current.then(async () => {
      try {
        // Resent while the connection fails; the scanId makes a resend count once.
        const { result, resent } = await sendScan(async () => api.scan(sessionId, code, scanId));
        // A resend that finds its own first attempt already counted is not a double scan.
        const duplicate = result.duplicate && !resent;
        updateLine(result.line);
        if (duplicate) sound.dup();
        else sound.ok();
        setLast({ status: duplicate ? 'dup' : 'ok', line: result.line });
      } catch (error) {
        sound.bad();
        setLast({
          status: 'bad',
          code,
          // Still no connection after every resend: say so, so the piece is scanned again.
          message: isTransient(error)
            ? 'لم تُرسل هذه المسحة (لا اتصال) — امسح القطعة مرة أخرى'
            : errorText(error),
        });
      } finally {
        setPending((n) => n - 1);
      }
    });
  };

  const scanner = useScanInput(handleScan, { enabled: open });

  const toast = useToast();
  const [terms, setTerms] = useState<Terms>(NO_TERMS);
  const [gift, setGift] = useState<GiftDraft>(NO_GIFT);
  const { data: boxes = [] } = useQuery({
    ...boxesQuery,
    enabled: Boolean(open && session?.kind === 'RECEIVE' && terms.paidNow),
  });
  const termsCurrency: Currency | null =
    session?.kind === 'RECEIVE'
      ? (boxes.find((b) => b.account.id === terms.boxId)?.account.currency ?? null)
      : null;
  const commit = useMutation({
    mutationFn: async () => {
      if (session?.kind === 'RECEIVE') {
        const paid =
          terms.paidNow && termsCurrency
            ? { boxId: terms.boxId, amount: toMinorUnits(terms.amount, termsCurrency)! }
            : undefined;
        return api.commitReceipt(sessionId, {
          source: terms.source as ReceiptSource,
          ...(terms.partyId && terms.source !== 'OPENING' && terms.source !== 'OWNER'
            ? { partyId: terms.partyId }
            : {}),
          ...(terms.invoiceNo.trim() ? { invoiceNo: terms.invoiceNo.trim() } : {}),
          ...(paid ? { paid } : {}),
        });
      }
      if (session?.kind === 'GIFT') return api.confirmGift(sessionId, giftBody(gift));
      if (session?.kind === 'SALE' && terms.partyId) {
        return api.commitGoodsOut(sessionId, { partyId: terms.partyId, amount: terms.amount });
      }
      return api.commit(sessionId);
    },
    onSuccess: async () => {
      toast(
        session?.kind === 'GIFT'
          ? 'انسجّلت الهدية وطلعت القطع من المخزون'
          : 'تم الحفظ في المخزون — الأرصدة محدّثة',
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['session', sessionId] }),
        queryClient.invalidateQueries({ queryKey: ['balances'] }),
        queryClient.invalidateQueries({ queryKey: ['open-sessions'] }),
        queryClient.invalidateQueries({ queryKey: ['gift-recipients'] }),
        queryClient.invalidateQueries({ queryKey: ['gifts'] }),
        queryClient.invalidateQueries({ queryKey: ['shipments'] }),
      ]);
    },
  });

  const cancel = useMutation({
    mutationFn: async () => api.cancel(sessionId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['open-sessions'] });
      await navigate({ to: '/stock' });
    },
  });

  if (loadError) return <Alert>{errorText(loadError)}</Alert>;
  if (!session) return <p className="text-ink-muted">جارٍ التحميل…</p>;

  const locationName = (id: string | null) => locations.find((l) => l.id === id)?.nameAr ?? '';
  // F-04: a transfer to the other branch is a shipment, sent to the road.
  const branchOf = (id: string | null) => locations.find((l) => l.id === id)?.branch;
  const shipping =
    session.kind === 'TRANSFER' &&
    session.toLocationId !== null &&
    branchOf(session.toLocationId) !== branchOf(session.locationId);
  const missingCost =
    commit.error instanceof ApiError && commit.error.code === 'SCAN_SESSION_MISSING_COST'
      ? new Set(commit.error.details.variantIds as string[])
      : new Set<string>();
  const refusedVariant =
    commit.error instanceof ApiError && typeof commit.error.details.variantId === 'string'
      ? commit.error.details.variantId
      : null;
  const available = new Map(
    (sourceBalances ?? []).map((r) => [r.variant.id, r.balance.availableQuantity]),
  );
  const averages = new Map(
    (sourceBalances ?? []).flatMap((r) =>
      r.balance.averageCostBaseAmount && r.balance.quantity > 0
        ? [[r.variant.id, BigInt(r.balance.averageCostBaseAmount)] as const]
        : [],
    ),
  );
  const availableOf = (variantId: string) =>
    outgoing && open ? (available.get(variantId) ?? 0) : undefined;
  const overScanned =
    outgoing && open && sourceBalances
      ? session.lines.filter((l) => l.quantity > (available.get(l.variant.id) ?? 0))
      : [];

  return (
    <>
      <PageTitle>
        {SESSION_KIND[session.kind]} — {locationName(session.locationId)}
        {session.toLocationId && ` ← ${locationName(session.toLocationId)}`}
      </PageTitle>
      {session.reason && <p className="-mt-2 mb-4 text-ink-muted">السبب: {session.reason}</p>}
      {session.note && session.kind !== 'SHIPMENT_IN' && (
        <p className="-mt-2 mb-4 text-ink-muted">العميل / ملاحظة: {session.note}</p>
      )}
      {open && shipping && <ShipmentSendNote destination={locationName(session.toLocationId)} />}
      {session.status === 'COMMITTED' && session.kind === 'TRANSFER' && session.shipment && (
        <div className="mb-4">
          <Alert tone="warn">
            شحنة رقم {session.shipment.number}:{' '}
            {session.shipment.status === 'RECEIVED'
              ? 'وصلت وانستلمت.'
              : `بالطريق لـ ${locationName(session.shipment.toLocationId)} — بتدخل مخزونهم لما يأكدوا شو وصل.`}{' '}
            <Link to="/shipments" className="underline">
              الشحنات
            </Link>
          </Alert>
        </div>
      )}
      {open && session.kind === 'SALE' && (
        <div className="mb-4">
          <Alert tone="warn">أكّد بعد كل زبون أو فاتورة ليبقى الرصيد صحيحاً طوال اليوم.</Alert>
        </div>
      )}

      {session.status === 'COMMITTED' && session.kind === 'TRANSFER' && (
        <div className="mb-4">
          <Link to="/sessions/$sessionId/waybill" params={{ sessionId: session.id }}>
            <Button size="lg">🖨 اطبع البوليصة</Button>
          </Link>
        </div>
      )}
      {session.status === 'COMMITTED' && (
        <div className="mb-4">
          <Alert tone="ok">
            تم الحفظ في المخزون: {formatQuantity(session.totalQuantity)} قطعة في{' '}
            {session.lines.length} صنف.{' '}
            <Link to="/stock" className="underline">
              العودة لعمل المخزون
            </Link>
          </Alert>
        </div>
      )}
      {session.status === 'COMMITTED' && session.kind === 'GIFT' && (
        <GiftDone sessionId={sessionId} />
      )}
      {session.status === 'COMMITTED' &&
        session.kind === 'RECEIVE' &&
        can(user, 'inventory.receive') && (
          <div className="mb-4">
            <Link
              to="/labels"
              search={{ sessionId }}
              className="inline-flex min-h-12 items-center rounded-lg bg-brand px-5 font-semibold text-white hover:bg-brand-dark"
            >
              🏷️ اطبع ملصقات هالاستلام
            </Link>
          </div>
        )}
      {session.status === 'COMMITTED' && session.kind === 'RECEIVE' && session.received && (
        <CorrectReceipt session={session} />
      )}
      {session.status === 'CANCELLED' && (
        <div className="mb-4">
          <Alert tone="warn">هذه الجلسة ملغاة ولم تؤثر على المخزون.</Alert>
        </div>
      )}

      {open && (
        <Card className="mb-4 flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-ink-muted">
              امسح الباركود (أو اكتبه ثم Enter)
            </span>
            <input
              {...scanner.inputProps}
              className="tabular min-h-14 rounded-lg border-2 border-brand bg-white px-4 text-2xl outline-none focus:ring-4 focus:ring-blush"
              placeholder="2000000000015"
            />
          </label>
          <LastScanPanel last={last} pending={pending} />
        </Card>
      )}
      {open && outgoing && sourceBalances && (
        <PickFromStock
          sessionId={sessionId}
          session={session}
          rows={sourceBalances}
          from={locationName(session.locationId)}
          onLine={updateLine}
        />
      )}

      {open && session.kind === 'RECEIVE' && (
        <NewItem sessionId={sessionId} session={session} onLine={updateLine} />
      )}
      {open && costed && session.lines.length > 0 && (
        <CostForAll sessionId={sessionId} session={session} onLine={updateLine} />
      )}
      <Card className="overflow-x-auto p-0">
        <table className="w-full">
          <thead className="bg-blush text-sm text-ink-muted">
            <tr>
              <th className="p-3 text-start">الصنف</th>
              <th className="p-3 text-start">SKU</th>
              <th className="w-28 p-3 text-start">الكمية</th>
              {outgoing && open && <th className="w-24 p-3 text-start">المتوفر</th>}
              {costed && <th className="p-3 text-start">تكلفة القطعة</th>}
              {open && <th className="w-12 p-3" />}
            </tr>
          </thead>
          <tbody>
            {session.lines.map((line) => (
              <LineRow
                key={line.variant.id}
                sessionId={sessionId}
                line={line}
                editable={open}
                costed={costed}
                available={availableOf(line.variant.id)}
                highlight={
                  missingCost.has(line.variant.id) ||
                  refusedVariant === line.variant.id ||
                  overScanned.some((l) => l.variant.id === line.variant.id)
                }
                onChange={updateLine}
                onRemoved={async () =>
                  queryClient.invalidateQueries({ queryKey: ['session', sessionId] })
                }
              />
            ))}
            {session.lines.length === 0 && (
              <tr>
                <td colSpan={5} className="p-8 text-center text-ink-muted">
                  ابدأ المسح — كل مسحة تضيف قطعة واحدة. عند الانتهاء اضغط «تأكيد» بالأسفل ليُحفظ في
                  المخزون؛ قبل التأكيد لا يتغير شيء.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      {open && (session.kind === 'RECEIVE' || session.kind === 'SALE') && (
        <TermsCard session={session} terms={terms} onChange={setTerms} averages={averages} />
      )}
      {open && session.kind === 'SHIPMENT_IN' && <ShipmentExpected session={session} />}
      {open && session.kind === 'GIFT' && (
        <GiftCard
          session={session}
          draft={gift}
          onChange={setGift}
          costOf={(id) =>
            sourceBalances?.find((r) => r.variant.id === id)?.balance.averageCostBaseAmount
          }
        />
      )}

      {open && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <span className="tabular text-lg font-bold">
            المجموع: {formatQuantity(session.totalQuantity)} قطعة · {session.lines.length} صنف
          </span>
          <div className="ms-auto flex gap-2">
            <ConfirmButton
              variant="danger"
              onConfirm={() => cancel.mutate()}
              disabled={cancel.isPending}
            >
              إلغاء الجلسة
            </ConfirmButton>
            <ConfirmButton
              size="lg"
              onConfirm={() => commit.mutate()}
              disabled={
                commit.isPending ||
                pending > 0 ||
                savingLines > 0 ||
                (session.totalQuantity === 0 && session.kind !== 'SHIPMENT_IN') ||
                overScanned.length > 0 ||
                !termsReady(session, terms, termsCurrency, averages) ||
                (session.kind === 'GIFT' && !giftReady(gift))
              }
            >
              {session.kind === 'GIFT'
                ? 'تأكيد الهدية'
                : shipping
                  ? '🚚 أرسل الشحنة'
                  : session.kind === 'SHIPMENT_IN'
                    ? 'تأكيد الاستلام'
                    : 'تأكيد وحفظ في المخزون'}
            </ConfirmButton>
          </div>
        </div>
      )}
      {overScanned.length > 0 && (
        <div className="mt-3">
          <Alert tone="warn">
            {overScanned.length} صنف بكمية أكبر من المتوفر في {locationName(session.locationId)} —
            عدّل الكمية أو احذف السطر قبل التأكيد.
          </Alert>
        </div>
      )}
      {(commit.isError || cancel.isError) && (
        <div className="mt-3">
          <Alert>{errorText(commit.error ?? cancel.error)}</Alert>
        </div>
      )}
    </>
  );
}

/**
 * Goods that already left, or too many to scan: pick them from what is in stock here, with the
 * same filters as the balances page, and type how many. Each typed quantity is kept in the
 * session's audit trail, as a typed quantity after a scan is.
 */
function PickFromStock({
  sessionId,
  session,
  rows,
  from,
  onLine,
}: {
  sessionId: string;
  session: ScanSession;
  rows: { variant: Variant; balance: Balance }[];
  from: string;
  onLine: (line: ScanLine) => void;
}) {
  const queryClient = useQueryClient();
  const [shown, setShown] = useState(false);
  const inStock = rows.filter((r) => r.balance.availableQuantity > 0);
  const filters = useVariantFilters(inStock.map((r) => r.variant));
  const visible = inStock.filter((r) => filters.matches(r.variant));
  const inSession = new Map(session.lines.map((l) => [l.variant.id, l.quantity]));
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<string | null>(null);

  const save = useMutation({
    mutationKey: lineSaveKey(sessionId),
    mutationFn: async ({ variantId, quantity }: { variantId: string; quantity: number }) => {
      if (quantity === 0) {
        await api.removeLine(sessionId, variantId);
        return null;
      }
      return api.setLine(sessionId, variantId, { quantity });
    },
    onSuccess: async (line, { variantId }) => {
      setTyped(({ [variantId]: _done, ...rest }) => rest);
      if (line) onLine(line);
      else await queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
    },
  });
  const commitTyped = (variantId: string) => {
    const text = typed[variantId];
    if (text === undefined) return;
    const n = Number(normalizeDigits(text.trim() || '0'));
    if (!Number.isInteger(n) || n < 0) return;
    if (n === (inSession.get(variantId) ?? 0)) {
      setTyped(({ [variantId]: _same, ...rest }) => rest);
      return;
    }
    save.mutate({ variantId, quantity: n });
  };
  // Everything shown, all of it: one size after the other, so a failure says where it stopped.
  const takeAll = async () => {
    let done = 0;
    for (const r of visible) {
      const want = r.balance.availableQuantity;
      if (inSession.get(r.variant.id) === want) continue;
      setProgress(`${done} من ${visible.length}…`);
      await save.mutateAsync({ variantId: r.variant.id, quantity: want });
      done++;
    }
    setProgress(null);
  };

  if (!shown) {
    return (
      <div className="mb-4">
        <Button variant="secondary" onClick={() => setShown(true)}>
          📋 أضف بدون مسح — من المتوفر بـ {from}
        </Button>
      </div>
    );
  }
  return (
    <Card className="mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">أضف بدون مسح — من المتوفر بـ {from}</h2>
        <Button variant="ghost" onClick={() => setShown(false)}>
          إخفاء
        </Button>
      </div>
      <p className="mt-1 text-sm text-ink-muted">
        للبضاعة يلي طلعت قبل ما تنمسح، أو الكتيرة: فلتر، واكتب كم قطعة من كل مقاس (0 بيشيلو). كل رقم
        بتكتبو بينحفظ بسجل الجلسة.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {filters.searchField}
        {filters.selectFields}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-sm text-ink-muted">
          {visible.length} مقاس ·{' '}
          {formatQuantity(visible.reduce((n, r) => n + r.balance.availableQuantity, 0))} قطعة متوفرة
        </span>
        {filters.filtering && (
          <Button variant="ghost" onClick={filters.clear}>
            مسح الفلاتر
          </Button>
        )}
        {filters.filtering && visible.length > 0 && (
          <ConfirmButton
            variant="secondary"
            disabled={save.isPending || progress !== null}
            onConfirm={() => void takeAll()}
          >
            أضف كل الظاهر بكامل كميتو
          </ConfirmButton>
        )}
        {progress && <span className="text-sm text-ink-muted">{progress}</span>}
      </div>
      <div className="mt-3 max-h-[60vh] overflow-auto">
        <table className="w-full">
          <thead className="sticky top-0 bg-blush text-sm text-ink-muted">
            <tr>
              <th className="p-2 text-start">الصنف</th>
              <th className="p-2 text-start">المتوفر</th>
              <th className="w-32 p-2 text-start">بالشحنة</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(({ variant: v, balance: b }) => {
              const now = inSession.get(v.id) ?? 0;
              return (
                <tr key={v.id} className={`border-t border-stone ${now ? 'bg-blush/40' : ''}`}>
                  <td className="p-2">
                    <div className="font-medium">{v.product.nameAr}</div>
                    <div className="text-sm text-ink-muted">{v.title}</div>
                  </td>
                  <td className="tabular p-2">{formatQuantity(b.availableQuantity)}</td>
                  <td className="p-2">
                    <div className="flex items-center gap-1">
                      <Input
                        dir="ltr"
                        inputMode="numeric"
                        className="w-16"
                        value={typed[v.id] ?? String(now)}
                        onChange={(e) => setTyped({ ...typed, [v.id]: e.target.value })}
                        onBlur={() => commitTyped(v.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitTyped(v.id);
                        }}
                      />
                      {now !== b.availableQuantity && (
                        <Button
                          variant="ghost"
                          disabled={save.isPending}
                          onClick={() =>
                            save.mutate({ variantId: v.id, quantity: b.availableQuantity })
                          }
                        >
                          الكل
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {visible.length === 0 && (
              <tr>
                <td colSpan={3} className="p-6 text-center text-ink-muted">
                  ما في شي متوفر بهالفلاتر
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {save.isError && (
        <div className="mt-3">
          <Alert>{errorText(save.error)}</Alert>
        </div>
      )}
    </Card>
  );
}

/**
 * The real cost is not known yet and the goods must go in: one cost (in dollars) for every line
 * still without one, or for all of them. Put right later with «تصحيح الاستلام».
 */
function CostForAll({
  sessionId,
  session,
  onLine,
}: {
  sessionId: string;
  session: ScanSession;
  onLine: (line: ScanLine) => void;
}) {
  const [amount, setAmount] = useState('');
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const minor = toMinorUnits(normalizeDigits(amount.trim()), 'USD');
  const without = session.lines.filter((l) => !l.unitCost);

  const apply = async (lines: ScanLine[]) => {
    if (!minor) return;
    setError(null);
    let done = 0;
    try {
      for (const l of lines) {
        setProgress(`${done} من ${lines.length}…`);
        onLine(
          await api.setLine(sessionId, l.variant.id, {
            unitCost: { amount: minor, currency: 'USD', rateToBase: '1' },
          }),
        );
        done++;
      }
    } catch (e) {
      setError(`وقف بعد ${done} من ${lines.length}: ${errorText(e)}`);
    }
    setProgress(null);
  };

  return (
    <Card className="mb-4 flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-36">
          <Field label="تكلفة مؤقتة للقطعة ($)">
            <Input
              dir="ltr"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="1"
            />
          </Field>
        </div>
        <Button
          variant="secondary"
          disabled={!minor || without.length === 0 || progress !== null}
          onClick={() => void apply(without)}
        >
          حطها على يلي ما إلو تكلفة ({without.length})
        </Button>
        <ConfirmButton
          variant="ghost"
          disabled={!minor || progress !== null}
          onConfirm={() => void apply(session.lines)}
        >
          على كل الأصناف ({session.lines.length})
        </ConfirmButton>
        {progress && <span className="text-sm text-ink-muted">{progress}</span>}
      </div>
      <p className="text-sm text-ink-muted">
        إذا لسا ما بتعرف التكلفة الحقيقية: حط رقم مؤقت، وبس تعرفها صلّحها من «تصحيح الاستلام».
        انتبه: لحد ما تصلّحها، قيمة المخزون والربح ودين المورد محسوبين عالرقم المؤقت.
      </p>
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}

/** Its name, the way a typed name is compared: spaces collapsed, Latin letters in any case. */
const sameName = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Goods with nothing but a name (watches, perfumes): typed straight from the supplier's invoice
 * into the receipt. Only for a category with one option type and no sizes, where that type's
 * value is the item's name. A name already there is reused, so the same watch on the next
 * invoice is the same product. Each step is an ordinary call (option value, product, price, scan,
 * line), so the receipt is confirmed with its supplier as any other.
 */
function NewItem({
  sessionId,
  session,
  onLine,
}: {
  sessionId: string;
  session: ScanSession;
  onLine: (line: ScanLine) => void;
}) {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: categories = [] } = useQuery(categoriesQuery);
  const { data: groups = [] } = useQuery(optionGroupsQuery);
  const [shown, setShown] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [cost, setCost] = useState('');
  const [price, setPrice] = useState('');
  const [done, setDone] = useState<string | null>(null);

  const groupById = new Map(groups.map((g) => [g.id, g]));
  const simple = categories.filter((c) => {
    const only = c.groupIds.length === 1 ? groupById.get(c.groupIds[0]!) : undefined;
    return c.isActive && only && only.key !== 'SIZE';
  });
  const category = simple.find((c) => c.id === categoryId) ?? null;
  const group = category ? groupById.get(category.groupIds[0]!) : undefined;
  const names = (group?.values ?? []).filter((v) => v.isActive && !v.parentId);
  const known = names.find((v) => sameName(v.valueAr) === sameName(name));

  const count = Number(normalizeDigits(quantity.trim()));
  const costMinor = toMinorUnits(cost.trim(), 'USD');
  const priceMinor = price.trim() ? toMinorUnits(price.trim(), 'USD') : null;
  const canPrice = can(me, 'prices.write');
  const ready =
    Boolean(category && group && name.trim()) &&
    Number.isInteger(count) &&
    count >= 1 &&
    costMinor !== null &&
    (!price.trim() || priceMinor !== null);

  const add = useMutation({
    mutationFn: async () => {
      if (!category || !group || !costMinor) throw new Error('not ready');
      const value = known ?? (await api.addOptionValue(group.id, name.trim().replace(/\s+/g, ' ')));
      const made = await api.generateProducts(category.id, {
        selections: [{ groupId: group.id, valueIds: [value.id] }],
      });
      const variant = made.created[0] ?? made.existing[0];
      if (!variant) throw new Error('no variant');
      if (priceMinor && canPrice) {
        await api.setProductPrices({ productIds: [variant.product.id], retailUsd: priceMinor });
      }
      // The scan puts the line on the receipt; then its count and cost, as typed on a line.
      const before = session.lines.find((l) => l.variant.id === variant.id)?.quantity ?? 0;
      await api.scan(sessionId, variant.barcode, newScanId());
      return api.setLine(sessionId, variant.id, {
        quantity: before + count,
        unitCost: { amount: costMinor, currency: 'USD', rateToBase: '1' },
      });
    },
    onSuccess: async (line) => {
      onLine(line);
      setDone(`أُضيف: ${name.trim()} × ${count}`);
      setName('');
      setQuantity('');
      setCost('');
      setPrice('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: optionGroupsQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: categoriesQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
      ]);
    },
  });

  if (!can(me, 'products.write') || simple.length === 0) return null;
  if (!shown) {
    return (
      <div className="mb-4">
        <Button variant="secondary" onClick={() => setShown(true)}>
          + صنف جديد (ساعات، عطور…)
        </Button>
      </div>
    );
  }

  return (
    <Card className="mb-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">صنف جديد من الفاتورة</h2>
        <Button variant="ghost" onClick={() => setShown(false)}>
          إخفاء
        </Button>
      </div>
      <p className="text-sm text-ink-muted">
        للأصناف التي ليس لها قياس: اكتب الاسم كما في فاتورة المورد، والكمية، وسعر الشراء. يُنشأ
        المنتج وباركوده ويُضاف إلى هذا الاستلام. الاسم الموجود من قبل يُستعمل نفسه.
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="الصنف">
          <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">اختر…</option>
            {simple.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <div className="lg:col-span-2">
          <Field label={group ? `الاسم (${group.nameAr})` : 'الاسم'}>
            <Input
              list="new-item-names"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!category}
              placeholder="مثال: كارتير أوتوماتيك"
            />
            <datalist id="new-item-names">
              {names.map((v) => (
                <option key={v.id} value={v.valueAr} />
              ))}
            </datalist>
          </Field>
        </div>
        <Field label="الكمية">
          <Input
            dir="ltr"
            inputMode="numeric"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </Field>
        <Field label="سعر الشراء للقطعة ($)">
          <Input
            dir="ltr"
            inputMode="decimal"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
        </Field>
        {canPrice && (
          <Field label="سعر البيع ($) — اختياري">
            <Input
              dir="ltr"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </Field>
        )}
      </div>
      {name.trim() && category && (
        <p className="text-sm text-ink-muted">
          {known ? '✓ هذا الاسم موجود — سيُضاف إلى المنتج نفسه.' : 'اسم جديد — سيُنشأ منتج جديد.'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!ready || add.isPending} onClick={() => add.mutate()}>
          {add.isPending ? 'جارٍ الإضافة…' : 'إضافة إلى الاستلام'}
        </Button>
        {done && !add.isPending && <span className="text-sm text-ok">{done}</span>}
      </div>
      {add.isError && <Alert>{errorText(add.error)}</Alert>}
    </Card>
  );
}

/** Terms can be sent: a receipt has its source and what that source needs. */
function termsReady(
  session: ScanSession,
  t: Terms,
  cashCurrency: Currency | null,
  averages: Map<string, bigint>,
): boolean {
  if (session.kind === 'RECEIVE') {
    if (!t.source) return false;
    if (t.source === 'SUPPLIER' && !t.partyId) return false;
    if (t.paidNow && !(t.boxId && cashCurrency && toMinorUnits(t.amount, cashCurrency)))
      return false;
    if (costOutliers(session, averages).length > 0 && !t.costChecked) return false;
    return true;
  }
  if (session.kind === 'SALE' && t.partyId) return /^\d+$/.test(t.amount) && t.amount !== '0';
  return true;
}

/**
 * Where the goods came from and whether they were paid in cash (a receipt), or to which
 * wholesale customer they went and at what total (goods out).
 */
function TermsCard({
  session,
  terms,
  onChange,
  averages,
}: {
  session: ScanSession;
  terms: Terms;
  onChange: (t: Terms) => void;
  averages: Map<string, bigint>;
}) {
  const { data: user } = useQuery(meQuery);
  const receipt = session.kind === 'RECEIVE';
  const manage = can(user, 'parties.manage');
  const { data: parties = [] } = useQuery(partiesQuery(receipt ? 'SUPPLIER' : 'CUSTOMER'));
  const { data: boxes = [] } = useQuery({ ...boxesQuery, enabled: receipt && terms.paidNow });
  const set = (patch: Partial<Terms>) => onChange({ ...terms, ...patch });
  const party = parties.find((p) => p.id === terms.partyId);
  const costs = session.lines.map((l) => l.unitCost);
  const one =
    costs.length > 0 && costs.every((c) => c && c.currency === costs[0]?.currency)
      ? costs[0]!.currency
      : null;
  const goods = one
    ? session.lines.reduce((s, l) => s + BigInt(l.unitCost!.amount) * BigInt(l.quantity), 0n)
    : null;
  const outliers = receipt ? costOutliers(session, averages) : [];
  // Goods out on account is a sale with money in it: only whoever keeps the accounts.
  if (!receipt && (!manage || parties.length === 0)) return null;

  return (
    <Card className="mt-4 flex flex-col gap-3">
      <h2 className="font-bold">
        {receipt ? 'من وين إجت هالبضاعة؟ (لازم تختار)' : 'لتاجر جملة على الحساب؟'}
      </h2>
      {receipt && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {SOURCES.filter((o) => !o.money || manage).map((o) => (
            <button
              key={o.key}
              type="button"
              aria-pressed={terms.source === o.key}
              onClick={() =>
                onChange({
                  ...terms,
                  source: o.key,
                  paidNow: o.key === 'CASH',
                  ...(o.key === 'OPENING' || o.key === 'OWNER'
                    ? { partyId: '', paidNow: false }
                    : {}),
                })
              }
              className={`min-h-16 rounded-xl border-2 px-3 py-2 text-start ${terms.source === o.key ? 'border-brand bg-blush' : 'border-stone bg-white'}`}
            >
              <div className="font-bold">{o.label}</div>
              <div className="text-xs text-ink-muted">{o.hint}</div>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        {(!receipt || terms.source === 'SUPPLIER' || terms.source === 'CASH') && (
          <div className="w-64">
            <Field
              label={
                receipt
                  ? terms.source === 'SUPPLIER'
                    ? 'المورد (إجباري)'
                    : 'المورد (اختياري)'
                  : 'الزبون'
              }
            >
              <Select
                value={terms.partyId}
                onChange={(e) =>
                  onChange({
                    ...terms,
                    partyId: e.target.value,
                    ...(receipt ? {} : { amount: '' }),
                  })
                }
              >
                <option value="">{receipt ? '— اختر —' : '— بدون فاتورة —'}</option>
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nameAr} ({CURRENCY_SYMBOL[p.currency]})
                  </option>
                ))}
              </Select>
            </Field>
            {receipt && parties.length === 0 && (
              <p className="mt-1 text-xs text-ink-muted">
                ما في موردين بعد — أضفهم من «المالية ← الموردون والزبائن».
              </p>
            )}
          </div>
        )}
        {receipt && terms.source === 'SUPPLIER' && (
          <div className="w-40">
            <Field label="رقم فاتورة المورد">
              <Input
                dir="ltr"
                value={terms.invoiceNo}
                onChange={(e) => set({ invoiceNo: e.target.value })}
              />
            </Field>
          </div>
        )}
        {receipt && terms.source === 'SUPPLIER' && manage && (
          <label className="flex min-h-10 items-center gap-2">
            <input
              type="checkbox"
              checked={terms.paidNow}
              onChange={(e) => set({ paidNow: e.target.checked })}
            />
            دفعت جزء كاش هلق
          </label>
        )}
        {receipt && terms.paidNow && (
          <>
            <div className="w-64">
              <Field label="من صندوق">
                <Select value={terms.boxId} onChange={(e) => set({ boxId: e.target.value })}>
                  <option value="">— اختر —</option>
                  {boxes
                    .filter((b) => b.account.isActive)
                    .map((b) => (
                      <option key={b.account.id} value={b.account.id}>
                        {b.account.nameAr}
                      </option>
                    ))}
                </Select>
              </Field>
            </div>
            <div className="w-44">
              <Field label="المبلغ المدفوع">
                <Input
                  dir="ltr"
                  inputMode="decimal"
                  value={terms.amount}
                  onChange={(e) => set({ amount: e.target.value })}
                />
              </Field>
            </div>
          </>
        )}
        {!receipt && party && (
          <div className="w-44">
            <Field label={`قيمة الفاتورة (${CURRENCY_SYMBOL[party.currency]})`}>
              <Input
                dir="ltr"
                inputMode="decimal"
                value={terms.amount ? fromMinorUnits(terms.amount, party.currency) : ''}
                onChange={(e) =>
                  set({ amount: toMinorUnits(e.target.value, party.currency) ?? '' })
                }
              />
            </Field>
          </div>
        )}
      </div>
      {receipt && goods !== null && one && (
        <p className="text-sm text-ink-muted">
          قيمة البضاعة: <span className="tabular">{formatMoney(goods.toString(), one)}</span>
          {party && party.currency !== one && ' — المورد بعملة أخرى: اكتب التكلفة بعملته'}
        </p>
      )}
      {outliers.length > 0 && (
        <Alert tone="warn">
          <div className="font-bold">
            تكلفة بعض المقاسات بتختلف أكتر من 15% عن باقي مقاسات نفس المنتج:
          </div>
          <ul className="list-disc ps-5">
            {outliers.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
          <label className="mt-2 flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={terms.costChecked}
              onChange={(e) => set({ costChecked: e.target.checked })}
            />
            تأكدت، التكلفة صحيحة
          </label>
        </Alert>
      )}
      <p className="text-sm text-ink-muted">
        {receipt
          ? terms.source === 'SUPPLIER'
            ? terms.paidNow
              ? 'ما دفعته ينقص من حساب المورد؛ الباقي يبقى عليك له.'
              : 'قيمة البضاعة تُكتب عليك للمورد حتى تدفعها.'
            : terms.source === 'CASH'
              ? terms.partyId
                ? 'تُسجّل عند المورد ومدفوعة.'
                : 'بدون مورد: الكاش لازم يغطي كامل البضاعة.'
              : terms.source === 'OPENING'
                ? 'بتدخل المخزون كرصيد افتتاحي، وما بتنكتب دين على حدا.'
                : terms.source === 'OWNER'
                  ? 'بتنكتب لصالح المالك (جاري المالك)، مو دين على مورد.'
                  : 'اختر مصدر البضاعة قبل التأكيد.'
          : terms.partyId
            ? 'القيمة تُكتب على الزبون.'
            : 'بدون زبون: إخراج بضاعة فقط، بدون فاتورة.'}
      </p>
    </Card>
  );
}

/**
 * تصحيح الاستلام (developer report F-02): a mistake in a confirmed receipt is put right on the
 * receipt itself — the right quantity (0 takes the line back), or part of it moved to the right
 * size — at the line's own cost. Nothing of it reaches the profit, unlike an adjustment.
 */
function CorrectReceipt({ session }: { session: ScanSession }) {
  const { data: user } = useQuery(meQuery);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const received = session.received ?? [];
  const [qty, setQty] = useState<Record<string, string>>({});
  const [moveTo, setMoveTo] = useState<Record<string, string>>({});
  // F-07: the right cost per piece, typed like the receipt's cost; only for those who approve.
  const [cost, setCost] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  // One cost for every size of a product at once (or of all of them): a cost typed for now is
  // usually the same for the whole receipt.
  const [fillProduct, setFillProduct] = useState('');
  const [fillCost, setFillCost] = useState('');
  const products = [...new Set(received.map((r) => r.variant.product.id))];
  const { data: sizes = [] } = useQuery({
    queryKey: ['variants', 'receipt-sizes', ...products],
    queryFn: async () =>
      (await Promise.all(products.map(async (productId) => api.variants({ productId })))).flat(),
    enabled: open,
  });

  const fixesCost = can(user, 'inventory.adjust.approve');
  const changes = received.flatMap((r) => {
    const text = qty[r.variant.id];
    const target = moveTo[r.variant.id];
    const n = text === undefined || text.trim() === '' ? r.quantity : Number(text);
    if (!Number.isInteger(n) || n < 0) return [];
    const typed = cost[r.variant.id];
    const unitCost =
      typed && r.unitCost ? toMinorUnits(normalizeDigits(typed.trim()), r.unitCost.currency) : null;
    if (unitCost && r.unitCost && unitCost !== r.unitCost.amount && n === r.quantity && !target) {
      return [{ variantId: r.variant.id, quantity: n, unitCost }];
    }
    if (target)
      return n < r.quantity ? [{ variantId: r.variant.id, quantity: n, toVariantId: target }] : [];
    return n !== r.quantity ? [{ variantId: r.variant.id, quantity: n }] : [];
  });
  const correct = useMutation({
    mutationFn: async () => api.correctReceipt(session.id, { changes, reason: reason.trim() }, key),
    onSuccess: async () => {
      setKey(crypto.randomUUID());
      setQty({});
      setMoveTo({});
      setCost({});
      setReason('');
      setOpen(false);
      toast('تم تصحيح الاستلام — بالتكلفة الأصلية وعلى نفس الحساب');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['session', session.id] }),
        queryClient.invalidateQueries({ queryKey: ['balances'] }),
      ]);
    },
  });
  if (!can(user, 'inventory.receive')) return null;
  if (!open) {
    return (
      <div className="mb-4">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          ✏️ تصحيح الاستلام (غلطة بالكمية أو المقاس أو التكلفة)
        </Button>
      </div>
    );
  }
  return (
    <Card className="mb-4 flex flex-col gap-3">
      <h2 className="font-bold">تصحيح الاستلام</h2>
      <p className="text-sm text-ink-muted">
        اكتب الكمية الصحيحة لكل صنف (0 = ما وصل أبداً)، أو انقل الزيادة لمقاسها الصح، أو صحّح تكلفة
        القطعة إذا انكتبت غلط أو كانت مؤقتة (الكمية بتضل نفسها). تصحيح الكمية والمقاس بيمشي بتكلفة
        الاستلام نفسها وعلى نفس الحساب، وما بيمشي إذا القطع انباعت أو انتقلت.
      </p>
      {fixesCost && (
        <p className="text-sm text-ink-muted">
          <b>تصحيح التكلفة</b> بيمشي حتى لو القطع انتقلت أو انباعت: يلي لسا بالمخازن بتتصلّح قيمتو
          وين ما كان، ويلي انباع بيتصلّح ربحو، ودين المورد بيصير عالتكلفة الصح. بس إذا في قطع من نفس
          المقاس بالطريق لليبيا، أكّد وصول الشحنة أول.
        </p>
      )}
      {fixesCost && (
        <div className="flex flex-wrap items-end gap-2 rounded-lg bg-blush/40 p-2">
          <div className="w-64">
            <Field label="نفس التكلفة لكل مقاسات">
              <Select value={fillProduct} onChange={(e) => setFillProduct(e.target.value)}>
                <option value="">كل الأصناف بالاستلام</option>
                {products.map((id) => (
                  <option key={id} value={id}>
                    {received.find((r) => r.variant.product.id === id)?.variant.product.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="w-32">
            <Field label="التكلفة الصح للقطعة">
              <Input
                dir="ltr"
                inputMode="decimal"
                value={fillCost}
                onChange={(e) => setFillCost(e.target.value)}
              />
            </Field>
          </div>
          <Button
            variant="secondary"
            disabled={!toMinorUnits(normalizeDigits(fillCost.trim()))}
            onClick={() => {
              const text = normalizeDigits(fillCost.trim());
              setCost({
                ...cost,
                ...Object.fromEntries(
                  received
                    .filter(
                      (r) => r.unitCost && (!fillProduct || r.variant.product.id === fillProduct),
                    )
                    .map((r) => [r.variant.id, text]),
                ),
              });
            }}
          >
            عبّيها بالجدول
          </Button>
        </div>
      )}
      <table className="w-full">
        <thead className="text-sm text-ink-muted">
          <tr>
            <th className="p-2 text-start">الصنف</th>
            <th className="p-2 text-start">بالاستلام هلق</th>
            <th className="p-2 text-start">الكمية الصحيحة</th>
            <th className="p-2 text-start">الفرق لمقاس تاني؟</th>
            {fixesCost && <th className="p-2 text-start">التكلفة الصح للقطعة</th>}
          </tr>
        </thead>
        <tbody>
          {received.map((r) => (
            <tr key={r.variant.id} className="border-t border-stone">
              <td className="p-2">
                <div className="font-medium">{r.variant.product.nameAr}</div>
                <div className="text-sm text-ink-muted">{r.variant.title}</div>
              </td>
              <td className="tabular p-2 text-lg font-bold">{r.quantity}</td>
              <td className="p-2">
                <Input
                  dir="ltr"
                  inputMode="numeric"
                  className="w-24"
                  aria-label={`الكمية الصحيحة — ${r.variant.title}`}
                  value={qty[r.variant.id] ?? String(r.quantity)}
                  onChange={(e) => setQty({ ...qty, [r.variant.id]: e.target.value })}
                />
              </td>
              <td className="p-2">
                <Select
                  value={moveTo[r.variant.id] ?? ''}
                  onChange={(e) => setMoveTo({ ...moveTo, [r.variant.id]: e.target.value })}
                >
                  <option value="">— لا، ما وصل —</option>
                  {sizes
                    .filter(
                      (v) =>
                        v.product.id === r.variant.product.id &&
                        v.id !== r.variant.id &&
                        v.isActive,
                    )
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.title}
                      </option>
                    ))}
                </Select>
              </td>
              {fixesCost && (
                <td className="p-2">
                  {r.unitCost && (
                    <div className="flex items-center gap-2">
                      <Input
                        dir="ltr"
                        inputMode="decimal"
                        className="w-28"
                        aria-label={`التكلفة الصحيحة — ${r.variant.title}`}
                        value={
                          cost[r.variant.id] ??
                          fromMinorUnits(r.unitCost.amount, r.unitCost.currency)
                        }
                        onChange={(e) => setCost({ ...cost, [r.variant.id]: e.target.value })}
                      />
                      <span className="text-sm text-ink-muted">
                        {CURRENCY_SYMBOL[r.unitCost.currency]}
                      </span>
                    </div>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <Field label="سبب التصحيح (إلزامي)">
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="خطأ إدخال بالمقاس…"
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <ConfirmButton
          disabled={changes.length === 0 || reason.trim().length < 3 || correct.isPending}
          onConfirm={() => correct.mutate()}
        >
          حفظ التصحيح
        </ConfirmButton>
        <Button
          variant="danger"
          onClick={() => {
            setMoveTo({});
            setQty(Object.fromEntries(received.map((r) => [r.variant.id, '0'])));
          }}
        >
          إلغاء الاستلام كله
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          رجوع
        </Button>
      </div>
      {correct.isError && <Alert>{errorText(correct.error)}</Alert>}
    </Card>
  );
}

function LastScanPanel({ last, pending }: { last: LastScan | null; pending: number }) {
  if (!last) {
    return <p className="text-ink-muted">بانتظار أول مسحة…</p>;
  }
  if (last.status === 'bad') {
    return (
      <div className="rounded-xl bg-bad-soft p-4 text-bad">
        <div className="text-xl font-bold">✗ {last.message}</div>
        <Code>{last.code}</Code>
      </div>
    );
  }
  const { variant, quantity } = last.line;
  return (
    <div
      className={`flex items-center justify-between rounded-xl p-4 ${last.status === 'ok' ? 'bg-ok-soft' : 'bg-warn-soft'}`}
    >
      <div className="flex items-center gap-4">
        {/* The piece in hand should look like this: a quick check before counting it. */}
        {variant.photoId && <PhotoThumb id={variant.photoId} size={96} />}
        <div>
          <div className="text-xl font-bold">{variant.product.nameAr}</div>
          <div className="text-lg">{variant.title}</div>
          <div className="tabular text-sm text-ink-muted">
            مفرق {formatRetail(variant.prices)} · جملة {formatPrice(variant.prices.wholesale)}
          </div>
          {last.status === 'dup' && (
            <div className="text-sm text-warn">مسحة مكررة — لم تُحتسب مرتين</div>
          )}
          {pending > 0 && <div className="text-sm text-ink-muted">جارٍ إرسال {pending}…</div>}
        </div>
      </div>
      <div className="text-end">
        <div className="tabular text-5xl font-bold">{formatQuantity(quantity)}</div>
        <div className="text-sm text-ink-muted">قطعة</div>
      </div>
    </div>
  );
}

function LineRow({
  sessionId,
  line,
  editable,
  costed,
  available,
  highlight,
  onChange,
  onRemoved,
}: {
  sessionId: string;
  line: ScanLine;
  editable: boolean;
  costed: boolean;
  /** Available at the source, for outgoing sessions; undefined otherwise. */
  available: number | undefined;
  highlight: boolean;
  onChange: (line: ScanLine) => void;
  onRemoved: () => Promise<unknown>;
}) {
  const [quantity, setQuantity] = useState(String(line.quantity));
  const [editingQuantity, setEditingQuantity] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationKey: lineSaveKey(sessionId),
    mutationFn: async (patch: Parameters<typeof api.setLine>[2]) =>
      api.setLine(sessionId, line.variant.id, patch),
    onSuccess: (updated) => {
      onChange(updated);
      setError(null);
    },
    onError: (e) => setError(errorText(e)),
  });

  const remove = useMutation({
    mutationFn: async () => api.removeLine(sessionId, line.variant.id),
    onSuccess: onRemoved,
  });

  const commitQuantity = () => {
    setEditingQuantity(false);
    const n = Number(quantity);
    if (Number.isInteger(n) && n >= 1 && n !== line.quantity) save.mutate({ quantity: n });
    else setQuantity(String(line.quantity));
  };

  const { variant } = line;
  return (
    <tr className={`border-t border-stone ${highlight ? 'bg-bad-soft' : ''}`}>
      <td className="p-3">
        <div className="font-medium">{variant.product.nameAr}</div>
        <div className="text-sm text-ink-muted">{variant.title}</div>
        {error && <div className="text-sm text-bad">{error}</div>}
      </td>
      <td className="p-3">
        <Code>{variant.sku}</Code>
      </td>
      <td className="p-2">
        {editable ? (
          <Input
            type="number"
            min={1}
            dir="ltr"
            className="tabular text-lg font-bold"
            value={editingQuantity ? quantity : String(line.quantity)}
            onFocus={() => {
              setQuantity(String(line.quantity));
              setEditingQuantity(true);
            }}
            onChange={(e) => setQuantity(e.target.value)}
            onBlur={commitQuantity}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        ) : (
          <span className="tabular text-lg font-bold">{formatQuantity(line.quantity)}</span>
        )}
      </td>
      {available !== undefined && (
        <td
          className={`tabular p-3 ${line.quantity > available ? 'font-bold text-bad' : 'text-ink-muted'}`}
        >
          {formatQuantity(available)}
        </td>
      )}
      {costed && (
        <td className="p-2">
          {editable ? (
            <CostEditor
              // A cost set for all lines at once shows here too.
              key={line.unitCost ? `${line.unitCost.amount}-${line.unitCost.currency}` : 'none'}
              line={line}
              onSave={(unitCost) => save.mutate({ unitCost })}
              busy={save.isPending}
            />
          ) : (
            <span className="tabular">
              {line.unitCost ? formatMoney(line.unitCost.amount, line.unitCost.currency) : '—'}
            </span>
          )}
        </td>
      )}
      {editable && (
        <td className="p-2">
          <Button
            variant="ghost"
            aria-label="حذف"
            onClick={() => remove.mutate()}
            disabled={remove.isPending}
          >
            ✕
          </Button>
        </td>
      )}
    </tr>
  );
}

/**
 * Unit cost in USD, SYP or LYD (ADR-012). SYP and LYD need the rate in force (units per 1 USD):
 * it starts at the owner's rate from settings and may be changed for this delivery.
 */
function CostEditor({
  line,
  onSave,
  busy,
}: {
  line: ScanLine;
  onSave: (cost: { amount: string; currency: Currency; rateToBase: string }) => void;
  busy: boolean;
}) {
  const { data: rates = [] } = useQuery(ratesQuery);
  const saved = line.unitCost;
  const [amount, setAmount] = useState(saved ? fromMinorUnits(saved.amount, saved.currency) : '');
  const [currency, setCurrency] = useState<Currency>(saved?.currency ?? 'USD');
  const [typedRate, setRate] = useState<string | null>(
    saved && saved.currency !== 'USD' ? saved.rateToBase : null,
  );
  const ownerRate = rates.find((r) => r.currency === currency)?.rate ?? '';
  // Until a rate is typed, the owner's rate for the chosen currency is used.
  const rate = currency === 'USD' ? '1' : (typedRate ?? ownerRate);

  const minor = toMinorUnits(amount, currency);
  const rateOk = currency === 'USD' || /^\d{1,12}(\.\d{1,6})?$/.test(rate.trim());
  const dirty =
    !saved ||
    saved.amount !== minor ||
    saved.currency !== currency ||
    (currency !== 'USD' && Number(saved.rateToBase) !== Number(rate.trim()));

  const valid = minor !== null && rateOk;
  // A typed cost saves itself when focus leaves the cost fields (or on Enter): a cost that was
  // typed but never saved left "confirm" refused with "missing cost".
  const save = () => {
    if (dirty && valid && !busy && minor)
      onSave({ amount: minor, currency, rateToBase: rate.trim() });
  };

  return (
    // Inputs are full-width by design; the wrappers set their width in this compact row.
    <div
      className="flex flex-wrap items-center gap-1"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) save();
      }}
      onKeyDown={(e) => e.key === 'Enter' && save()}
    >
      <div className="w-28">
        <Input
          dir="ltr"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder={CURRENCY_SYMBOL[currency]}
        />
      </div>
      <div className="w-20">
        <Select
          value={currency}
          onChange={(e) => {
            setCurrency(e.target.value as Currency);
            setRate(null);
          }}
        >
          <option value="USD">$</option>
          <option value="SYP">ل.س</option>
          <option value="LYD">د.ل</option>
          <option value="TRY">ل.ت</option>
        </Select>
      </div>
      {currency !== 'USD' && (
        <div className="w-32">
          <Input
            dir="ltr"
            aria-label="سعر الصرف"
            title={`كم ${CURRENCY_SYMBOL[currency]} مقابل 1 $`}
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            placeholder={`${CURRENCY_SYMBOL[currency]} لكل 1 $`}
          />
        </div>
      )}
      {dirty && (
        <Button variant="secondary" disabled={busy || !valid} onClick={save}>
          حفظ
        </Button>
      )}
    </div>
  );
}
