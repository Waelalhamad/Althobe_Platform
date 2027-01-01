import {
  Alert,
  Button,
  Card,
  ConfirmButton,
  Field,
  Input,
  PageTitle,
  Chip,
} from '@althobe/ui/components';
import { sound } from '@althobe/ui/sound';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  api,
  ApiError,
  type CashCount,
  type DrawerCurrency,
  type Location,
  type LoyaltySettings,
  type Member,
  type Party,
  type Payment,
  type PosLookup,
  type PosSale,
  type Variant,
  type Wallet,
} from '../api';
import {
  CURRENCY_NAME,
  CURRENCY_SYMBOL,
  errorText,
  formatMoney,
  fromMinorUnits,
  isMemberCode,
  toMinorUnits,
  toSypMinor,
  toUsdCents,
  fromUsdCents,
} from '../format';
import { plain } from '../find-piece';
import { PAGES } from '../help';
import {
  dropKept,
  isNetworkError,
  keepSale,
  markOffline,
  nextOfflineNo,
  offlineLookup,
  onSynced,
  retryKept,
  startTill,
  takeFromPack,
  useStorePieces,
  syncOutbox,
  useTill,
  withLocalCopy,
  refreshPack,
} from '../offline';
import { PhotoThumb } from '../photo';
import { agentErrorText } from '../print-agent';
import {
  can,
  locationsQuery,
  loyaltySettingsQuery,
  meQuery,
  membersQuery,
  partiesQuery,
  ratesQuery,
  shopRateQuery,
  walletQuery,
} from '../queries';
import { useWorking } from '../update';
import { useNoResult } from '../usage';
import { dollarsDue, leftInDollars } from '../dollars';
import { FindPiece, KindTiles, START, type Trail } from './FindPiece';
import { NewMemberForm } from './Members';
import { MissingAnswers, MissingPieceDialog } from './MissingPieces';
import { DollarPay, ShamCashPay, Sheet, WalletQr } from './PayWays';
import { MixedPay, startWith } from './MixedPay';
import { DrawerExpense } from './DrawerExpense';
import { CollectDebt, WalletWarning } from './CollectDebt';
import { priced, RaisePrice, type OwnPrice } from './RaisePrice';
import { paidText } from './LastReceipts';
import { Paper, PRINT_CSS, printReceipt } from './Receipt';
import { SaleDone } from './SaleDone';

export const DRAWER: DrawerCurrency[] = ['SYP', 'USD', 'TRY'];

/** The store the POS runs at: today there is one (ADR-014). */
export function useStore(): Location | undefined {
  const { data: locations = [] } = useQuery(locationsQuery);
  return locations.find((l) => l.kind === 'STORE' && l.isActive);
}

export const currentShiftQuery = (locationId: string) => ({
  queryKey: ['pos', 'current', locationId],
  queryFn: async () =>
    withLocalCopy(`shift:${locationId}`, async () => api.currentShift(locationId)),
});

/** نقطة البيع: open the shift if none is open, then scan → pay → done, and again. */
export function PosPage() {
  const { edit, reason } = useSearch({ from: '/app/pos' });
  const store = useStore();
  const { data: shift, isLoading } = useQuery({
    ...currentShiftQuery(store?.id ?? ''),
    enabled: Boolean(store),
  });
  const queryClient = useQueryClient();
  const storeId = store?.id;
  // ADR-026: keep the store's pieces on this computer, and send sales kept while offline.
  useEffect(() => {
    if (!storeId) return;
    const stop = startTill(storeId);
    const unsubscribe = onSynced(() => void queryClient.invalidateQueries({ queryKey: ['pos'] }));
    return () => {
      stop();
      unsubscribe();
    };
  }, [storeId, queryClient]);

  if (!store) return <p className="text-ink-muted">جارٍ التحميل…</p>;
  if (isLoading) return <p className="text-ink-muted">جارٍ التحميل…</p>;
  if (!shift) return <OpenShift store={store} />;
  return (
    <Register
      store={store}
      shiftId={shift.id}
      openedBy={shift.openedBy.nameAr}
      edit={edit ? { saleId: edit, reason: reason ?? 'تعديل' } : null}
    />
  );
}

/** Amounts typed per drawer currency → minor units; null while something does not parse. */
export function parseCounts(texts: Record<DrawerCurrency, string>): CashCount | null {
  const out: CashCount = {};
  for (const c of DRAWER) {
    if (!texts[c].trim()) continue;
    const minor = toMinorUnits(texts[c], c);
    if (minor === null) return null;
    out[c] = minor;
  }
  return out;
}

export function CashInputs({
  texts,
  onChange,
}: {
  texts: Record<DrawerCurrency, string>;
  onChange: (texts: Record<DrawerCurrency, string>) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {DRAWER.map((c) => (
        <Field key={c} label={`${CURRENCY_NAME[c]} (${CURRENCY_SYMBOL[c]})`}>
          <Input
            dir="ltr"
            inputMode="decimal"
            value={texts[c]}
            placeholder="0"
            onChange={(e) => onChange({ ...texts, [c]: e.target.value })}
            className={`min-h-14 text-xl ${texts[c] && toMinorUnits(texts[c], c) === null ? 'border-bad' : ''}`}
          />
        </Field>
      ))}
    </div>
  );
}

export const EMPTY_COUNTS: Record<DrawerCurrency, string> = { SYP: '', USD: '', TRY: '' };

/**
 * فتح الوردية: starts from what the drawer held when the last shift closed, so on a normal
 * morning it is one tap; the cashier changes a number only when the drawer differs.
 */
function OpenShift({ store }: { store: Location }) {
  const queryClient = useQueryClient();
  const { data: last, isLoading } = useQuery({
    queryKey: ['pos', 'last-count', store.id],
    queryFn: async () => api.lastCount(store.id),
    staleTime: 0,
  });
  // ADR-045: the last count, and what vouchers moved since.
  const held = (c: DrawerCurrency) =>
    (BigInt(last?.counted[c] ?? '0') + BigInt(last?.moved[c] ?? '0')).toString();
  const movedSince = last ? DRAWER.filter((c) => (last.moved[c] ?? '0') !== '0') : [];
  const [texts, setTexts] = useState<Record<DrawerCurrency, string> | null>(null);
  const [note, setNote] = useState('');
  const fromLast = (): Record<DrawerCurrency, string> => {
    if (!last) return EMPTY_COUNTS;
    const out = { ...EMPTY_COUNTS };
    for (const c of DRAWER) {
      const v = held(c);
      out[c] = v === '0' || v.startsWith('-') ? '' : fromMinorUnits(v, c);
    }
    return out;
  };
  const shown = texts ?? fromLast();
  const counts = parseCounts(shown);
  // ADR-034: other money than the last count is said, and why: the server's rule.
  const changed =
    last && counts
      ? DRAWER.map((c) => ({
          currency: c,
          before: held(c),
          now: counts[c] ?? '0',
        })).filter((c) => c.before !== c.now)
      : [];
  const open = useMutation({
    mutationFn: async () =>
      api.openShift(store.id, counts!, changed.length ? note.trim() : undefined),
    onSuccess: async () => queryClient.invalidateQueries({ queryKey: ['pos'] }),
  });
  if (isLoading) return <p className="text-ink-muted">جارٍ التحميل…</p>;
  return (
    <>
      <PageTitle intro={PAGES.posOpen}>فتح وردية — {store.nameAr}</PageTitle>
      <Card className="max-w-2xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (counts) open.mutate();
          }}
          className="flex flex-col gap-4"
        >
          <p className="text-lg">
            {last
              ? 'هذا ما بقي في الدرج آخر مرة. إذا هو نفسه اضغط «ابدأ البيع»، وإذا تغيّر صحّح الرقم.'
              : 'عُدّ ما في الدرج الآن واكتبه بكل عملة (اترك الفارغ صفراً).'}
          </p>
          {last && movedSince.length > 0 && (
            <div className="rounded-xl bg-surface p-3">
              <p className="font-bold">بعد التسكير صار سندات عالصندوق، والرقم تحت محسوبة فيه:</p>
              <ul className="list-disc ps-5">
                {movedSince.map((c) => (
                  <li key={c} className="tabular">
                    آخر معدود {formatMoney(last.counted[c] ?? '0', c)}،{' '}
                    {last.moved[c]!.startsWith('-') ? 'طلع' : 'دخل'}{' '}
                    {formatMoney(last.moved[c]!.replace('-', ''), c)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <CashInputs texts={shown} onChange={setTexts} />
          {changed.length > 0 && (
            <div className="rounded-xl bg-warn-soft p-3">
              <p className="font-bold text-warn">المبلغ غير آخر معدود:</p>
              <ul className="mb-2 list-disc ps-5">
                {changed.map((c) => (
                  <li key={c.currency} className="tabular">
                    {movedSince.includes(c.currency) ? 'المفروض' : 'آخر معدود'}{' '}
                    {formatMoney(c.before, c.currency)}، وإنت كاتب{' '}
                    <b>{formatMoney(c.now, c.currency)}</b>
                  </li>
                ))}
              </ul>
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="ليش تغيّر؟ مثال: انسحب مبلغ للصندوق الرئيسي"
                aria-label="سبب تغيير المبلغ"
                maxLength={300}
              />
            </div>
          )}
          {open.isError && <Alert>{errorText(open.error)}</Alert>}
          <div>
            <Button
              type="submit"
              size="lg"
              className="w-full sm:w-auto"
              disabled={!counts || open.isPending || (changed.length > 0 && note.trim().length < 3)}
            >
              ابدأ البيع
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}

/**
 * ADR-041: which sale is being put right, what was paid for it, and what passes hands now. The old one
 * is cancelled only when the right one is paid.
 */
function EditingBanner({
  sale,
  error,
  due,
  onLeave,
}: {
  sale: PosSale | null;
  error: unknown;
  due: bigint | null;
  onLeave: () => void;
}) {
  if (error) return <Alert>{errorText(error)}</Alert>;
  if (!sale) return <p className="text-ink-muted">جارٍ فتح الفاتورة…</p>;
  const only = sale.payments.length === 1 ? sale.payments[0]! : null;
  const inPounds = only?.method === 'CASH' && only.currency === 'SYP' && sale.onAccount === '0';
  const difference =
    inPounds && due !== null ? due - (BigInt(only.amount) - BigInt(sale.change)) : null;
  return (
    <div className="rounded-2xl border-2 border-warn bg-warn-soft p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="tabular text-xl">
          ✏️ عم تعدّل فاتورة {sale.receiptYear}/{sale.receiptNo}
        </b>
        <Button variant="secondary" onClick={onLeave}>
          اتركها متل ما هي
        </Button>
      </div>
      <p className="tabular">كان دافع: {paidText(sale).join(' + ')}</p>
      {difference !== null && difference !== 0n && (
        <p className="tabular text-lg font-bold">
          {difference > 0n
            ? `إذا كاش ليرة: خود منه ${formatMoney(difference.toString(), 'SYP')} كمان`
            : `إذا كاش ليرة: رجّعله ${formatMoney((-difference).toString(), 'SYP')}`}
        </p>
      )}
      {!inPounds && <p>إذا تغيّرت طريقة الدفع: رجّعله يلي دفعه، وخود ثمن الجديدة كاملة.</p>}
    </div>
  );
}

/** Pounds in the drawer, or nothing. */
const pounds = (amount: bigint): Payment[] =>
  amount > 0n ? [{ method: 'CASH', currency: 'SYP', amount: amount.toString() }] : [];

interface CartLine {
  /** The piece and what it is charged at on this bill. */
  lookup: PosLookup;
  quantity: number;
  /** Sold for more than its price (ADR-037): what was asked, and the piece at its own price. */
  raised?: { own: OwnPrice; listed: PosLookup };
}

/**
 * The most points a member may spend on `total` (SYP minor units): their balance, at least the
 * minimum, and worth less than the bill — the server's rule (ADR-021), so the button never
 * offers what the sale would refuse.
 */
function maxSpendable(
  member: Member | null,
  settings: LoyaltySettings | undefined,
  total: bigint | null,
  sypOf: (points: number) => bigint | null,
): number {
  if (!member || !member.isActive || !settings?.enabled || total === null || total <= 0n) return 0;
  if (member.points < settings.minRedeem) return 0;
  const per = sypOf(1);
  if (!per || per <= 0n) return 0;
  let n = Math.min(member.points, Number((total - 1n) / per));
  while (n > 0 && (sypOf(n) ?? total) >= total) n--;
  return n >= settings.minRedeem ? n : 0;
}

function Register({
  store,
  shiftId,
  openedBy,
  edit,
}: {
  store: Location;
  shiftId: string;
  openedBy: string;
  /** ADR-041: a wrong sale, put right here. */
  edit: { saleId: string; reason: string } | null;
}) {
  const navigate = useNavigate();
  const { data: user } = useQuery(meQuery);
  const { data: rateList = [] } = useQuery(ratesQuery);
  const { data: shop } = useQuery(shopRateQuery);
  const queryClient = useQueryClient();
  const scanRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);
  // «قطعة مش موجودة بالسيستم» (ADR-034): the code no piece has, and the question when it is open.
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [missing, setMissing] = useState<{ barcode?: string } | null>(null);
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  // «لاقي القطعة» (ADR-033): open at this step; and the piece it just put on the bill.
  const [finding, setFinding] = useState<Trail | null>(null);
  const [found, setFound] = useState<{ variant: Variant; trail: Trail } | null>(null);
  const [readyToScan, setReadyToScan] = useState(true);
  const [more, setMore] = useState(false);
  // «على حساب زبون» (ADR-016): open while the customer is chosen.
  const [onCredit, setOnCredit] = useState(false);
  // Dollars or Sham Cash (ADR-036): open over the till.
  const [paying, setPaying] = useState<'USD' | 'SHAM_CASH' | 'MIXED' | null>(null);
  // Some of it paid already in one of those, and the rest in other ways (ADR-044).
  const [begun, setBegun] = useState<Payment | null>(null);
  const { data: wallet } = useQuery(walletQuery);
  // «بيع بسعر أعلى» (ADR-037).
  const [raising, setRaising] = useState(false);
  const [discountText, setDiscount] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [done, setDone] = useState<PosSale | null>(null);
  const [lastSaleId, setLastSaleId] = useState<string | null>(null);
  const [member, setMember] = useState<Member | null>(null);
  const [spendOn, setSpendOn] = useState(false);
  const [choosingMember, setChoosingMember] = useState(false);
  const [calculating, setCalculating] = useState(false);
  // قبض دين بشام كاش (ADR-042): open, and from whom once chosen.
  // «مصروف من الدرج» (ADR-047).
  const [spending, setSpending] = useState(false);
  const { data: drawer } = useQuery({ ...currentShiftQuery(store.id), enabled: spending });
  const [collecting, setCollecting] = useState<{ party: Party | null } | null>(null);
  const { data: loyalty } = useQuery(loyaltySettingsQuery);
  const manager = can(user, 'retail.manage');

  const rates: Partial<Record<DrawerCurrency, string>> = { USD: '1' };
  for (const r of rateList) if (r.rate && r.currency !== 'LYD') rates[r.currency] = r.rate;

  // ADR-028: dollars shown to a customer are at the rate the pieces are priced at.
  const shopRate = shop?.rate ?? rates.SYP ?? null;

  const focusScan = () => setTimeout(() => scanRef.current?.focus(), 0);

  const lookup = useMutation({
    // ADR-026: with no internet, the piece is found in the copy kept on this computer.
    mutationFn: async ({ barcode }: { barcode: string; trail?: Trail }) =>
      api.posLookup(barcode, store.id).catch(async (error: unknown) => {
        if (!isNetworkError(error)) throw error;
        markOffline();
        return offlineLookup(store.id, barcode);
      }),
    onMutate: () => setUnknownCode(null),
    onSuccess: (looked, { trail }) => {
      const piece = withComingBack(looked);
      if (piece.price === null) {
        sound.bad();
        setScanError(
          `«${piece.variant.product.nameAr} ${piece.variant.title}» ما إلها سعر — اطلب من المدير يحط سعرها`,
        );
        return;
      }
      sound.ok();
      setScanError(null);
      setFound(trail ? { variant: piece.variant, trail } : null);
      setLastAdded(piece.variant.id);
      setCart((lines) => {
        const at = lines.findIndex((l) => l.lookup.variant.id === piece.variant.id);
        if (at === -1) return [...lines, { lookup: piece, quantity: 1 }];
        return lines.map((l, i) => (i === at ? { ...l, quantity: l.quantity + 1 } : l));
      });
    },
    onError: (error, { barcode }) => {
      sound.bad();
      setScanError(errorText(error));
      if (error instanceof ApiError && error.code === 'BARCODE_NOT_FOUND') setUnknownCode(barcode);
    },
  });

  // A member card scanned like a piece (ADR-021).
  const memberScan = useMutation({
    mutationFn: async (card: string) => api.memberByCard(card),
    onSuccess: (found) => {
      if (!found.isActive) {
        sound.bad();
        setScanError(`${found.nameAr}: العضو موقوف`);
        return;
      }
      sound.ok();
      setScanError(null);
      setMember(found);
      setSpendOn(false);
    },
    onError: (error) => {
      sound.bad();
      setScanError(errorText(error));
    },
  });

  const subtotal = cart.reduce((s, l) => s + BigInt(l.lookup.price!) * BigInt(l.quantity), 0n);
  const discount = manager && discountText ? toMinorUnits(discountText, 'SYP') : '0';
  const total = discount === null ? null : subtotal - BigInt(discount);
  const sypOfPoints = (points: number) =>
    toSypMinor(BigInt(points) * BigInt(loyalty?.pointValueCents ?? 0), 'USD', rates);
  const maxSpend = maxSpendable(member, loyalty, total, sypOfPoints);
  const spend = spendOn ? maxSpend : 0;
  const pointsSyp = spend > 0 ? (sypOfPoints(spend) ?? 0n) : 0n;
  /** What the customer owes for this bill, after a discount and points. */
  const due = total === null ? null : total - pointsSyp;
  const soldPieces = cart.reduce((s, l) => s + l.quantity, 0);
  const pieces = useStorePieces(store.id);
  const overStock = cart.some(
    (l) => l.lookup.available !== null && l.quantity > l.lookup.available,
  );
  const canPay = cart.length > 0 && total !== null && total > 0n && !overStock;
  // A reload would lose the bill: the «new release» notice waits for the customer to leave.
  useWorking(cart.length > 0 || done !== null);

  // ADR-041: the wrong sale's pieces, on the bill again. They are not in the store yet: they come back
  // in the same step that sells them, so they count as there.
  const { data: wrong, error: wrongError } = useQuery({
    queryKey: ['pos', 'edit', edit?.saleId],
    queryFn: async () => {
      const sale = await api.posSale(edit!.saleId);
      const lookups = await Promise.all(
        sale.lines.map(async (l) => api.posLookup(l.variant.barcode, store.id)),
      );
      const holder = sale.member ? await api.member(sale.member.id) : null;
      return { sale, lookups, holder };
    },
    enabled: edit !== null,
    staleTime: Infinity,
    gcTime: 0,
  });
  const comingBack = (variantId: string) =>
    wrong?.sale.lines
      .filter((l) => l.variant.id === variantId)
      .reduce((n, l) => n + l.quantity, 0) ?? 0;
  const withComingBack = (l: PosLookup): PosLookup => ({
    ...l,
    available: l.available === null ? null : l.available + comingBack(l.variant.id),
  });
  useEffect(() => {
    if (!wrong) return;
    setCart(
      wrong.sale.lines.flatMap((l, i): CartLine[] => {
        const listed = withComingBack(wrong.lookups[i]!);
        if (listed.price === null) return [];
        // Sold for more than its price: it still is.
        const own: OwnPrice | null =
          l.listPrice && BigInt(l.unitPrice) > BigInt(listed.price)
            ? { currency: 'SYP', amount: l.unitPrice }
            : null;
        return [
          own && shopRate
            ? {
                lookup: priced(listed, own, shopRate),
                quantity: l.quantity,
                raised: { own, listed },
              }
            : { lookup: listed, quantity: l.quantity },
        ];
      }),
    );
    if (wrong.sale.discount !== '0') setDiscount(fromMinorUnits(wrong.sale.discount, 'SYP'));
    if (wrong.holder?.isActive) setMember(wrong.holder);
  }, [wrong]);

  const reset = () => {
    if (edit) void navigate({ to: '/pos', search: {}, replace: true });
    setCart([]);
    setOnCredit(false);
    setPaying(null);
    setRaising(false);
    setDiscount('');
    setMember(null);
    setSpendOn(false);
    setScanError(null);
    setLastAdded(null);
    setFound(null);
    setMore(false);
    setKey(crypto.randomUUID());
    focusScan();
  };

  /** ADR-026: keeps a sale made without internet, and gives the receipt to print now. */
  const keepOffline = async (input: Parameters<typeof api.sell>[0]): Promise<PosSale> => {
    if (!rates.SYP || total === null) {
      throw new ApiError(0, 'RATE_NOT_SET', 'No SYP rate kept');
    }
    const soldAt = new Date().toISOString();
    const offline = {
      soldAt,
      prices: cart.map((l) => ({ variantId: l.lookup.variant.id, unitPrice: l.lookup.price! })),
      rates: { SYP: rates.SYP, ...(rates.TRY ? { TRY: rates.TRY } : {}) },
    };
    const receipt: PosSale = {
      id: key,
      kind: 'SALE',
      receiptYear: new Date().getFullYear(),
      receiptNo: 0,
      offlineNo: nextOfflineNo(),
      shiftId,
      locationId: store.id,
      refundOfId: null,
      subtotal: subtotal.toString(),
      discount: (subtotal - total).toString(),
      total: total.toString(),
      totalBase: '0',
      change: '0',
      sypRate: rates.SYP,
      onAccount: '0',
      onAccountUsd: '0',
      party: null,
      member: null,
      pointsSpent: 0,
      pointsSyp: '0',
      pointsEarned: 0,
      note: null,
      createdBy: { id: user?.id ?? '', nameAr: user?.nameAr ?? '' },
      createdAt: soldAt,
      lines: cart.map((l, i) => ({
        lineNo: i + 1,
        variant: {
          id: l.lookup.variant.id,
          sku: l.lookup.variant.sku,
          barcode: l.lookup.variant.barcode,
          title: l.lookup.variant.title,
          size: l.lookup.variant.size,
          productName: l.lookup.variant.product.nameAr,
        },
        quantity: l.quantity,
        unitPrice: l.lookup.price!,
        listPrice: null,
        netTotal: (BigInt(l.lookup.price!) * BigInt(l.quantity)).toString(),
        refundOfLine: null,
        refunded: 0,
      })),
      payments: input.payments.map((p) => ({ ...p, rate: rates[p.currency] ?? '1', base: '0' })),
      sameWay: null,
      cancelled: null,
      replaces: null,
      refundOf: null,
    };
    await keepSale({ ref: key, shiftId, input: { ...input, offline }, receipt });
    return receipt;
  };

  const sell = useMutation({
    // What is paid is what is due: the till never asks what the customer handed over. A piece scanned
    // into that box was twice taken for 2,000,000,024,837 ل.س (2026-12-27).
    mutationFn: async ({
      payments,
      changeUsd,
      owes,
    }: {
      payments: Payment[];
      /** Dollars given back from the drawer, cents (ADR-044). */
      changeUsd?: bigint;
      owes?: { party: Party; amount: bigint };
    }) => {
      const input = {
        shiftId,
        lines: cart.map((l) => ({
          variantId: l.lookup.variant.id,
          quantity: l.quantity,
          ...(l.raised ? { price: l.raised.own } : {}),
        })),
        ...(discount && discount !== '0' ? { discount } : {}),
        payments,
        ...(changeUsd ? { changeUsd: changeUsd.toString() } : {}),
        ...(owes
          ? {
              account: {
                partyId: owes.party.id,
                currency: owes.party.currency === 'USD' ? ('USD' as const) : ('SYP' as const),
                amount: owes.amount.toString(),
              },
            }
          : {}),
        ...(member ? { member: { memberId: member.id, spend } } : {}),
        ...(edit ? { replaces: edit } : {}),
        // ADR-026: the sale's own id; sent again after an outage, it stays one receipt.
        clientRef: key,
      };
      try {
        return await api.sell(input, key);
      } catch (error) {
        if (!isNetworkError(error)) throw error;
        markOffline();
        // No internet: the customer is paying now. The sale is kept here and sent when the
        // server answers; all but pounds in cash needs the server.
        const inPounds =
          !changeUsd && payments.every((p) => p.method === 'CASH' && p.currency === 'SYP');
        if (input.replaces) throw new ApiError(0, 'NETWORK', 'Putting a sale right needs internet');
        if (input.account || input.member || !inPounds) {
          throw new ApiError(0, 'OFFLINE_CASH_ONLY', 'Cash only without internet');
        }
        return keepOffline(input);
      }
    },
    onSuccess: (sale) => {
      sound.ok();
      setDone(sale);
      if (!sale.offlineNo) {
        setLastSaleId(sale.id);
        // Kept sales are counted off by themselves until they are sent.
        if (edit) void refreshPack(store.id);
        takeFromPack(sale.lines.map((l) => ({ variantId: l.variant.id, quantity: l.quantity })));
      }
      reset();
      void queryClient.invalidateQueries({ queryKey: ['pos'] });
    },
    onError: () => sound.bad(),
  });

  /** The first keys of a scan that began over the till; the next are already on their way. */
  const intoScanner = (text: string) => {
    setCode((c) => c + text);
    scanRef.current?.focus();
  };

  const openPayment = (way: 'USD' | 'SHAM_CASH' | 'MIXED', paid: Payment | null = null) => {
    sell.reset();
    setBegun(paid);
    setPaying(way);
  };
  const inDollars = (bill: bigint, rate: string) =>
    dollarsDue(
      cart.map((l) => ({
        priceUsd: l.lookup.priceUsd,
        price: l.lookup.price!,
        quantity: l.quantity,
      })),
      bill,
      rate,
    );
  const payProps = (bill: bigint, rate: string) => ({
    due: bill,
    dollars: inDollars(bill, rate),
    rate,
    buyRate: shop?.buyRate ?? rate,
    busy: sell.isPending,
    error: sell.isError ? errorText(sell.error) : null,
    onPay: (payments: Payment[], changeUsd = 0n) => sell.mutate({ payments, changeUsd }),
    onMix: (paid: Payment) => openPayment('MIXED', paid),
    onScan: (text: string) => {
      setPaying(null);
      intoScanner(text);
    },
    onClose: () => {
      setPaying(null);
      focusScan();
    },
  });

  /** The whole bill in cash, in pounds. */
  const payCash = () => {
    if (!canPay || due === null || due <= 0n || sell.isPending) return;
    sell.mutate({ payments: pounds(due) });
  };

  // The receipt prints by itself; the screen underneath is already empty for the next customer.
  useEffect(() => {
    if (!done) return;
    const print = setTimeout(
      () => void printReceipt(done, store.nameAr, `receipt-${done.id}`),
      300,
    );
    return () => clearTimeout(print);
  }, [done]);

  // Keys for a PC: F2 search, F4 pays, Esc goes back. Enter never pays: every scan ends with one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (done || paying || raising || spending) return; // The message or the payment has the keys.
      if (e.key === 'F2') {
        e.preventDefault();
        setFinding(START);
      } else if (e.key === 'F4') {
        e.preventDefault();
        if (!onCredit) payCash();
      } else if (e.key === 'Escape') {
        if (collecting) setCollecting(null);
        else if (calculating) setCalculating(false);
        else if (missing) setMissing(null);
        else if (choosingMember) setChoosingMember(false);
        else if (finding) setFinding(null);
        else if (onCredit) setOnCredit(false);
        focusScan();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const scan = (e: FormEvent) => {
    e.preventDefault();
    const barcode = code.trim();
    setCode('');
    if (barcode && isMemberCode(barcode)) memberScan.mutate(barcode);
    else if (barcode) lookup.mutate({ barcode });
    focusScan();
  };

  const setQuantity = (variantId: string, quantity: number) =>
    setCart((lines) =>
      quantity <= 0
        ? lines.filter((l) => l.lookup.variant.id !== variantId)
        : lines.map((l) => (l.lookup.variant.id === variantId ? { ...l, quantity } : l)),
    );

  return (
    <>
      <style>{PRINT_CSS}</style>
      {done && (
        <div className="hidden print:block">
          <Paper sale={done} storeName={store.nameAr} />
        </div>
      )}
      <div className="print:hidden">
        <TillBanner manager={manager} />

        <div className="grid gap-5 lg:grid-cols-[1fr_25rem]">
          <div className="flex flex-col gap-4">
            {/* The scanner types into this box; it says plainly when it would not. */}
            <form onSubmit={scan} className="relative">
              <Input
                ref={scanRef}
                autoFocus
                dir="ltr"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onFocus={() => setReadyToScan(true)}
                onBlur={() => {
                  setReadyToScan(false);
                  // Back to the scanner after a tap on empty space.
                  setTimeout(() => {
                    if (document.activeElement === document.body) scanRef.current?.focus();
                  }, 200);
                }}
                className={`min-h-20 border-4 text-center text-3xl font-bold ${readyToScan ? 'border-ok bg-ok-soft focus:border-ok' : 'border-stone'}`}
                aria-label="الباركود"
              />
              {code === '' && (
                <span
                  aria-hidden
                  className={`pointer-events-none absolute inset-0 flex items-center justify-center text-2xl font-bold ${readyToScan ? 'text-ok' : 'text-ink-muted'}`}
                >
                  {readyToScan ? 'جاهز — امسح القطعة' : 'اكبس هون لتمسح'}
                </span>
              )}
            </form>
            {scanError && (
              <div
                role="alert"
                className="rounded-2xl bg-bad-soft px-4 py-3 text-lg font-bold text-bad"
              >
                {scanError}
                {unknownCode && (
                  <Button
                    variant="secondary"
                    className="ms-3"
                    onClick={() => setMissing({ barcode: unknownCode })}
                  >
                    خبّر المخزون عنها
                  </Button>
                )}
              </div>
            )}
            {edit && (
              <EditingBanner
                sale={wrong?.sale ?? null}
                error={wrongError}
                due={due}
                onLeave={() => {
                  setCart([]);
                  void navigate({ to: '/pos/return' });
                }}
              />
            )}
            <MissingAnswers locationId={store.id} />
            {found && (
              <FoundNotice
                variant={found.variant}
                onWrong={() => {
                  // One piece off the bill, and back to the last step to choose again.
                  const line = cart.find((l) => l.lookup.variant.id === found.variant.id);
                  if (line) setQuantity(found.variant.id, line.quantity - 1);
                  const answers = Object.entries(found.trail.answers).slice(0, -1);
                  setFinding({ ...found.trail, answers: Object.fromEntries(answers) });
                  setFound(null);
                }}
                onClose={() => {
                  setFound(null);
                  focusScan();
                }}
              />
            )}
            <div>
              <h2 className="mb-3 text-xl font-bold">الباركود رايح؟ شو نوع القطعة؟</h2>
              {pieces === null ? (
                <p className="text-ink-muted">جارٍ تحميل بضاعة المحل…</p>
              ) : (
                <KindTiles pieces={pieces} onPick={(kind) => setFinding({ ...START, kind })} />
              )}
            </div>
          </div>

          {/* The bill: what is on it, what it comes to, and one button. */}
          <Card
            className={`flex flex-col gap-3 self-start lg:sticky lg:top-4 ${cart.length > 0 ? 'order-first lg:order-none' : ''}`}
          >
            {cart.length === 0 ? (
              <div className="flex min-h-40 flex-col items-center justify-center gap-1 text-center">
                <div className="text-xl font-bold">الفاتورة فاضية</div>
                <div className="text-ink-muted">امسح أول قطعة</div>
              </div>
            ) : (
              <div className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto">
                {cart.map((l) => (
                  <CartRow
                    key={l.lookup.variant.id}
                    line={l}
                    fresh={l.lookup.variant.id === lastAdded}
                    onQuantity={(q) => setQuantity(l.lookup.variant.id, q)}
                  />
                ))}
              </div>
            )}
            {member && (
              <MemberBox
                member={member}
                maxSpend={maxSpend}
                spendOn={spendOn}
                pointsSyp={pointsSyp}
                minRedeem={loyalty?.enabled ? loyalty.minRedeem : null}
                onToggleSpend={() => setSpendOn((s) => !s)}
                onChoose={() => setChoosingMember(true)}
                onClear={() => {
                  setMember(null);
                  setSpendOn(false);
                  focusScan();
                }}
              />
            )}
            <div className="border-t border-stone pt-3 text-center">
              <div className="tabular text-ink-muted">
                المطلوب{cart.length > 0 && ` · ${soldPieces} قطعة`}
              </div>
              <div className="tabular text-5xl font-bold">
                {total === null ? '—' : formatMoney(due!.toString(), 'SYP')}
              </div>
              {discount !== null && discount !== '0' && (
                <div className="tabular text-sm text-ink-muted">
                  بعد خصم {formatMoney(discount, 'SYP')}
                </div>
              )}
            </div>
            {overStock && (
              <p className="font-bold text-bad">في قطعة أكتر من الموجود بالمتجر — عدّل العدد</p>
            )}
            {sell.isError && !paying && <Alert>{errorText(sell.error)}</Alert>}
            <button
              type="button"
              disabled={!canPay || sell.isPending}
              onClick={payCash}
              className="min-h-20 rounded-2xl bg-ok px-4 text-2xl font-bold text-white disabled:bg-mauve disabled:opacity-60"
            >
              {sell.isPending ? 'لحظة…' : '✓ دفع المبلغ كامل'}
            </button>
            {shopRate && (
              <div className={`grid gap-2 ${wallet?.isActive ? 'grid-cols-2' : ''}`}>
                <Button
                  size="lg"
                  variant="secondary"
                  disabled={!canPay || sell.isPending}
                  onClick={() => openPayment('USD')}
                >
                  💵 دولار
                </Button>
                {wallet?.isActive && (
                  <Button
                    size="lg"
                    variant="secondary"
                    disabled={!canPay || sell.isPending}
                    onClick={() => openPayment('SHAM_CASH')}
                  >
                    📱 شام كاش
                  </Button>
                )}
                <Button
                  size="lg"
                  variant="secondary"
                  className={wallet?.isActive ? 'col-span-2' : ''}
                  disabled={!canPay || sell.isPending}
                  onClick={() => openPayment('MIXED')}
                >
                  🔀 أكتر من طريقة
                </Button>
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <Link to="/pos/return" className="contents">
                <SmallAction>🧾 الفواتير والإرجاع</SmallAction>
              </Link>
              <SmallAction onClick={() => setCalculating(true)}>🧮 حاسبة</SmallAction>
              <SmallAction pressed={more} onClick={() => setMore((m) => !m)}>
                ⋯ المزيد
              </SmallAction>
            </div>
            {more && (
              <div className="flex flex-col gap-2 rounded-xl bg-surface p-3">
                {!member && (
                  <Button variant="secondary" onClick={() => setChoosingMember(true)}>
                    👤 عضو — امسح الكرت أو دوّر عليه
                  </Button>
                )}
                <Button variant="secondary" disabled={!canPay} onClick={() => setOnCredit(true)}>
                  📒 بيع بالدين — على حساب زبون
                </Button>
                {wallet?.isActive && can(user, 'parties.manage') && (
                  <Button variant="secondary" onClick={() => setCollecting({ party: null })}>
                    📱 زبون عم يسدد دينه بشام كاش
                  </Button>
                )}
                <Button variant="secondary" onClick={() => setSpending(true)}>
                  💸 مصروف من الدرج — سحب مصاري
                </Button>
                <Button variant="secondary" onClick={() => setMissing({})}>
                  ❓ قطعة مش موجودة بالسيستم
                </Button>
                {shopRate && (
                  <Button
                    variant="secondary"
                    disabled={cart.length === 0}
                    onClick={() => setRaising(true)}
                  >
                    ⬆ بيع بسعر أعلى
                  </Button>
                )}
                {manager && <DiscountField value={discountText} onChange={setDiscount} />}
                {lastSaleId && (
                  <Link
                    to="/pos/receipts/$saleId"
                    params={{ saleId: lastSaleId }}
                    search={{ print: false }}
                    className="font-medium text-brand"
                  >
                    آخر فاتورة
                  </Link>
                )}
                <Link
                  to="/pos/shifts/$shiftId"
                  params={{ shiftId }}
                  className="font-medium text-brand"
                >
                  فواتير الوردية · إغلاق الوردية ({openedBy})
                </Link>
                {cart.length > 0 && (
                  <Button variant="ghost" className="text-bad" onClick={reset}>
                    إلغاء الفاتورة
                  </Button>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>

      {calculating && (
        <Calculator
          rate={shopRate}
          buyRate={shop?.buyRate ?? shopRate}
          onClose={() => {
            setCalculating(false);
            focusScan();
          }}
        />
      )}

      {choosingMember && (
        <MemberPanel
          onPick={(m) => {
            setMember(m);
            setSpendOn(false);
            setChoosingMember(false);
            focusScan();
          }}
          onClose={() => {
            setChoosingMember(false);
            focusScan();
          }}
        />
      )}

      {finding && (
        <FindPiece
          locationId={store.id}
          start={finding}
          onPick={(piece, trail) => {
            setFinding(null);
            lookup.mutate({ barcode: piece.barcode, trail });
            focusScan();
          }}
          onClose={() => {
            setFinding(null);
            focusScan();
          }}
          onMissing={() => {
            setFinding(null);
            setMissing({});
          }}
        />
      )}

      {paying && due !== null && shopRate && (
        <>
          {paying === 'USD' && <DollarPay {...payProps(due, shopRate)} />}
          {paying === 'SHAM_CASH' && wallet && (
            <ShamCashPay wallet={wallet} {...payProps(due, shopRate)} />
          )}
          {paying === 'MIXED' && (
            <MixedPay
              bill={{
                due,
                dollars: inDollars(due, shopRate),
                rate: shopRate,
                buyRate: shop?.buyRate ?? shopRate,
              }}
              wallet={wallet?.isActive ? wallet : null}
              start={begun ? startWith(begun) : {}}
              {...payProps(due, shopRate)}
            />
          )}
        </>
      )}

      {raising && shopRate && cart.length > 0 && (
        <RaisePrice
          lines={cart.map((l) => ({
            listed: l.raised?.listed ?? l.lookup,
            own: l.raised?.own ?? null,
            quantity: l.quantity,
          }))}
          rate={shopRate}
          onPrice={(prices) => {
            setCart((all) =>
              all.map((l) => {
                const own = prices.get(l.lookup.variant.id);
                if (own === undefined) return l;
                const listed = l.raised?.listed ?? l.lookup;
                return own
                  ? { ...l, lookup: priced(listed, own, shopRate), raised: { own, listed } }
                  : { lookup: listed, quantity: l.quantity };
              }),
            );
            setRaising(false);
            focusScan();
          }}
          onScan={(text) => {
            setRaising(false);
            intoScanner(text);
          }}
          onClose={() => {
            setRaising(false);
            focusScan();
          }}
        />
      )}

      {spending && drawer && (
        <DrawerExpense
          shift={drawer}
          onClose={() => {
            setSpending(false);
            focusScan();
          }}
        />
      )}

      {collecting && !collecting.party && (
        <Sheet title="مين عم يسدد؟">
          <CustomerPicker
            onPick={(party) => setCollecting({ party })}
            onClose={() => {
              setCollecting(null);
              focusScan();
            }}
          />
        </Sheet>
      )}
      {collecting?.party && wallet && (
        <CollectDebt
          key={collecting.party.id}
          party={collecting.party}
          wallet={wallet}
          onOther={() => setCollecting({ party: null })}
          onClose={() => {
            setCollecting(null);
            focusScan();
          }}
        />
      )}

      {onCredit && due !== null && (
        <CreditSale
          due={due}
          dollars={shopRate ? inDollars(due, shopRate) : null}
          wallet={wallet?.isActive ? wallet : null}
          busy={sell.isPending}
          error={sell.isError ? errorText(sell.error) : null}
          onSell={(payments, party, amount) => sell.mutate({ payments, owes: { party, amount } })}
          onClose={() => {
            setOnCredit(false);
            focusScan();
          }}
        />
      )}

      {missing && (
        <MissingPieceDialog
          locationId={store.id}
          {...missing}
          onClose={() => {
            setMissing(null);
            setUnknownCode(null);
            setScanError(null);
            focusScan();
          }}
        />
      )}

      {done && (
        <SaleDone
          key={done.id}
          sale={done}
          onClose={() => {
            setDone(null);
            focusScan();
          }}
          onScan={(text) => {
            setDone(null);
            intoScanner(text);
          }}
        />
      )}
    </>
  );
}

/**
 * ADR-027: حاسبة — dollars to pounds and back at the shop's rate, for a customer who asks. Type in
 * either box; the other follows. The till charges in pounds only.
 */
function Calculator({
  rate,
  buyRate,
  onClose,
}: {
  rate: string | null;
  /** What a customer's dollars are taken at (ADR-048). */
  buyRate: string | null;
  onClose: () => void;
}) {
  const [usd, setUsd] = useState('');
  const [syp, setSyp] = useState('');
  const fromUsd = (text: string) => {
    setUsd(text);
    const cents = toMinorUnits(text, 'USD');
    setSyp(cents && rate ? fromMinorUnits(fromUsdCents(cents, 'SYP', rate), 'SYP') : '');
  };
  const buys = rate !== null && buyRate !== null && Number(buyRate) !== Number(rate);
  const cents = toMinorUnits(usd, 'USD');
  const fromSyp = (text: string) => {
    setSyp(text);
    const minor = toMinorUnits(text, 'SYP');
    setUsd(minor && rate ? fromMinorUnits(toUsdCents(minor, 'SYP', rate), 'USD') : '');
  };
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-ink/40 p-4 print:hidden">
      <Card className="mt-16 flex w-full max-w-lg flex-col gap-4">
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-bold">🧮 حاسبة الدولار والليرة</h2>
          <Button variant="ghost" className="ms-auto" onClick={onClose}>
            إغلاق <Kbd>Esc</Kbd>
          </Button>
        </div>
        {rate ? (
          <p className="text-ink-muted">
            سعر الصرف: 1 $ = {formatMoney(fromUsdCents('100', 'SYP', rate), 'SYP')}
            {buys && ` · شراء ${formatMoney(fromUsdCents('100', 'SYP', buyRate), 'SYP')}`}
          </p>
        ) : (
          <Alert>ما في سعر صرف لليرة — المالك بيحطه من الإعدادات</Alert>
        )}
        <Field label="دولار ($)">
          <Input
            autoFocus
            dir="ltr"
            inputMode="decimal"
            value={usd}
            placeholder="0"
            onChange={(e) => fromUsd(e.target.value)}
            className="min-h-14 text-2xl"
          />
        </Field>
        <Field label="ليرة سورية (ل.س)">
          <Input
            dir="ltr"
            inputMode="decimal"
            value={syp}
            placeholder="0"
            onChange={(e) => fromSyp(e.target.value)}
            className="min-h-14 text-2xl"
          />
        </Field>
        {buys && cents && cents !== '0' && (
          <p className="tabular text-lg">
            إذا عم ناخدهن منه ونعطيه ليرة:{' '}
            <b>{formatMoney(fromUsdCents(cents, 'SYP', buyRate), 'SYP')}</b>
          </p>
        )}
        <p className="text-sm text-ink-muted">
          هاد التحويل الدقيق. سعر القطعة بالمحل بيتدوّر لفوق لأقرب 100 ل.س.
        </p>
      </Card>
    </div>
  );
}

/**
 * ADR-026: what the till is doing about the internet: offline and selling from its copy; sales
 * waiting to be sent; and any the server refused, for a manager to look at.
 */
function TillBanner({ manager }: { manager: boolean }) {
  const till = useTill();
  const waiting = till.outbox.filter((s) => !s.error);
  const stuck = till.outbox.filter((s) => s.error);
  if (till.reachable && waiting.length === 0 && stuck.length === 0) return null;
  return (
    <div className="mb-3 flex flex-col gap-2">
      {!till.reachable && (
        <div className="rounded-xl bg-warn-soft px-4 py-3 text-lg font-bold text-ink">
          ما في نت — كمّل بيع عادي (كاش بس). البيعات بتنحفظ عالجهاز وبتنبعت لحالها لما يرجع النت.
          {till.packAt && (
            <span className="block text-sm font-normal text-ink-muted">
              الأسعار والكميات من نسخة{' '}
              {new Date(till.packAt).toLocaleTimeString('ar-SY-u-nu-latn', {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </span>
          )}
        </div>
      )}
      {waiting.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-white px-4 py-2">
          <span className="font-bold">
            {waiting.length} بيعة ناطرة تنبعت{till.syncing ? ' — عم تنبعت هلق…' : ''}
          </span>
          {till.reachable && !till.syncing && (
            <Button variant="ghost" onClick={() => void syncOutbox()}>
              ابعتهن هلق
            </Button>
          )}
        </div>
      )}
      {stuck.map((s) => (
        <div
          key={s.ref}
          className="flex flex-wrap items-center gap-2 rounded-xl bg-bad-soft px-4 py-2"
        >
          <span className="font-bold text-bad">
            بيعة {s.receipt.offlineNo} ({formatMoney(s.receipt.total, 'SYP')}) ما انقبلت:{' '}
            {errorText(new ApiError(422, s.error!.code, s.error!.message))}
          </span>
          {manager ? (
            <span className="ms-auto flex gap-2">
              <Button variant="secondary" onClick={() => void retryKept(s.ref)}>
                جرّب مرة تانية
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (window.confirm(`أكيد بدك تشيل البيعة ${s.receipt.offlineNo}؟ ما رح تنسجّل.`))
                    void dropKept(s.ref);
                }}
              >
                شيلها
              </Button>
            </span>
          ) : (
            <span className="ms-auto text-sm">نادِ المدير</span>
          )}
        </div>
      ))}
    </div>
  );
}

function Kbd({ children, light }: { children: ReactNode; light?: boolean }) {
  return (
    <kbd
      className={`hidden rounded border px-1 text-xs font-normal md:inline ${light ? 'border-white/50 text-white/80' : 'border-stone text-ink-muted'}`}
    >
      {children}
    </kbd>
  );
}

/** One piece on the bill: its name short and large, the rest small, − / + for a finger. */
function CartRow({
  line: l,
  fresh,
  onQuantity,
}: {
  line: CartLine;
  fresh: boolean;
  onQuantity: (q: number) => void;
}) {
  const v = l.lookup.variant;
  const short = l.lookup.available !== null && l.quantity > l.lookup.available;
  const colour = v.options.find((o) => o.groupKey === 'COLOUR')?.value;
  const round =
    'flex size-11 items-center justify-center rounded-full border-2 border-stone bg-white text-xl font-bold hover:border-brand active:bg-blush';
  return (
    <div
      className={`rounded-xl border-2 p-3 ${short ? 'border-bad' : fresh ? 'border-ok bg-ok-soft' : 'border-stone bg-white'}`}
    >
      <div className="flex items-start gap-3">
        {v.photoId && <PhotoThumb id={v.photoId} size={56} />}
        <div className="min-w-0 flex-1">
          <div className="text-lg font-bold">
            {[v.product.nameAr, colour, v.size].filter(Boolean).join(' · ')}
          </div>
          <div className="text-sm text-ink-muted">{v.title}</div>
          {short && <div className="font-bold text-bad">بالمتجر {l.lookup.available} بس</div>}
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            className={round}
            aria-label={l.quantity === 1 ? 'احذف' : 'أنقص'}
            onClick={() => onQuantity(l.quantity - 1)}
          >
            {l.quantity === 1 ? '✕' : '−'}
          </button>
          <span className="tabular min-w-6 text-center text-2xl font-bold">{l.quantity}</span>
          <button
            type="button"
            className={round}
            aria-label="زد"
            onClick={() => onQuantity(l.quantity + 1)}
          >
            +
          </button>
        </div>
        <div className="tabular text-end text-xl font-bold">
          {formatMoney((BigInt(l.lookup.price!) * BigInt(l.quantity)).toString(), 'SYP')}
          {l.raised && (
            <div className="text-sm font-normal text-ink-muted">
              ⬆ سعرها {formatMoney(l.raised.listed.price, 'SYP')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SmallAction({
  children,
  onClick,
  pressed,
}: {
  children: ReactNode;
  onClick?: () => void;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={`min-h-14 rounded-xl border-2 px-1 text-sm font-bold hover:border-brand active:bg-blush ${pressed ? 'border-brand bg-blush' : 'border-stone bg-white'}`}
    >
      {children}
    </button>
  );
}

/**
 * What «لاقي القطعة» just put on the bill (ADR-033): one look says whether it is the piece in hand,
 * and a new label means it scans next time.
 */
function FoundNotice({
  variant,
  onWrong,
  onClose,
}: {
  variant: Variant;
  onWrong: () => void;
  onClose: () => void;
}) {
  const label = useMutation({
    mutationFn: async () => (await import('./Labels')).printOneLabel(variant),
    onSuccess: (printed) => (printed ? sound.ok() : sound.bad()),
    onError: () => sound.bad(),
  });
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-ok bg-white p-4"
    >
      <div className="min-w-0 flex-1">
        <div className="text-lg font-bold">✓ نزلت عالفاتورة: {variant.product.nameAr}</div>
        <div className="text-ink-muted">{variant.title}</div>
        {label.data === false && (
          <div className="font-bold text-bad">ما في طابعة ملصقات جاهزة على هالجهاز.</div>
        )}
        {label.isError && <div className="font-bold text-bad">{agentErrorText(label.error)}</div>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onWrong}>
          مو هي؟ رجّعني
        </Button>
        <Button
          variant="secondary"
          disabled={label.isPending || label.data === true}
          onClick={() => label.mutate()}
        >
          {label.data === true ? '✓ انطبع الملصق' : '🖨 اطبع ملصق جديد'}
        </Button>
        <Button variant="ghost" aria-label="إخفاء" onClick={onClose}>
          ✕
        </Button>
      </div>
    </div>
  );
}

function DiscountField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(value !== '');
  if (!open) {
    return (
      <button type="button" className="self-start text-sm text-brand" onClick={() => setOpen(true)}>
        + خصم (للمدير)
      </button>
    );
  }
  return (
    <Field label="خصم على الفاتورة (ل.س)">
      <Input
        dir="ltr"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/**
 * بيع بالدين (ADR-016): the whole bill on a known customer's account, or what is left after some cash.
 * The cash is always less than the bill, so a barcode scanned into it is refused, never paid.
 * A customer kept in dollars owes the dollar prices, whatever the pound does later (ADR-038).
 */
function CreditSale({
  due,
  dollars,
  wallet,
  busy,
  error,
  onSell,
  onClose,
}: {
  due: bigint;
  /** The bill at its dollar prices; null: no rate to count it with. */
  dollars: bigint | null;
  /** The shop's Sham Cash wallet, when it is on. */
  wallet: Wallet | null;
  busy: boolean;
  error: string | null;
  /** `amount`: what they owe, in the currency their account is kept in. */
  onSell: (payments: Payment[], party: Party, amount: bigint) => void;
  onClose: () => void;
}) {
  const [party, setParty] = useState<Party | null>(null);
  // What was paid now, by way: any of them together (ADR-044).
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [way, setWay] = useState<'CASH' | 'SHAM_CASH'>('CASH');
  const [cashIn, setCashIn] = useState<'SYP' | 'USD'>('SYP');
  const usd = party?.currency === 'USD';
  const paidIn = usd ? cashIn : 'SYP';
  // What may be paid now: pounds, and dollars too for an account kept in them; in cash, or sent to the
  // shop's wallet (ADR-042).
  const ways = (['CASH', 'SHAM_CASH'] as const)
    .filter((w) => w === 'CASH' || wallet !== null)
    .flatMap((w) =>
      (usd ? (['SYP', 'USD'] as const) : (['SYP'] as const)).map((c) => [w, c] as const),
    );
  const typed = texts[`${way}-${paidIn}`] ?? '';
  const paidNow = ways.map(([method, currency]) => {
    const text = (texts[`${method}-${currency}`] ?? '').trim();
    return { method, currency, amount: text ? toMinorUnits(text, currency) : '0' };
  });
  const sum = (currency: 'SYP' | 'USD') =>
    paidNow.reduce((s, p) => (p.currency === currency ? s + BigInt(p.amount ?? 0) : s), 0n);
  const owed = paidNow.some((p) => p.amount === null)
    ? 0n
    : usd
      ? dollars === null
        ? 0n
        : leftInDollars(due, dollars, sum('SYP'), sum('USD'))
      : due - sum('SYP');
  const payments = paidNow.flatMap((p) =>
    p.amount && p.amount !== '0' ? [{ ...p, amount: p.amount }] : [],
  );
  const bySham = way === 'SHAM_CASH' || payments.some((p) => p.method === 'SHAM_CASH');
  const bill =
    usd && dollars !== null
      ? formatMoney(dollars.toString(), 'USD')
      : formatMoney(due.toString(), 'SYP');
  return (
    <div
      role="dialog"
      aria-label="بيع بالدين"
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 print:hidden"
    >
      <Card className="mt-12 flex w-full max-w-lg flex-col gap-4">
        <h2 className="text-2xl font-bold">بيع بالدين — على حساب زبون</h2>
        {party === null ? (
          <CustomerPicker onPick={setParty} onClose={onClose} />
        ) : (
          <>
            <div className="flex items-center gap-2 text-lg">
              <b>{party.nameAr}</b>
              {usd && <span className="text-ink-muted">حسابه بالدولار</span>}
              <Button
                variant="ghost"
                onClick={() => {
                  setParty(null);
                  setTexts({});
                }}
              >
                غيّر الزبون
              </Button>
            </div>
            {usd && (
              <>
                <p className="tabular text-xl">
                  الفاتورة: <b>{bill}</b>{' '}
                  <span className="text-ink-muted">({formatMoney(due.toString(), 'SYP')})</span>
                </p>
              </>
            )}
            {ways.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {ways.map(([w, c]) => (
                  <Chip
                    key={`${w}-${c}`}
                    selected={way === w && paidIn === c}
                    onClick={() => {
                      setWay(w);
                      setCashIn(c);
                    }}
                  >
                    {w === 'SHAM_CASH' ? '📱 شام كاش' : '💵 كاش'} {c === 'USD' ? 'دولار' : 'ليرة'}
                    {payments
                      .filter((p) => p.method === w && p.currency === c)
                      .map((p) => ` · ${formatMoney(p.amount, c)}`)}
                  </Chip>
                ))}
              </div>
            )}
            {bySham && wallet && (
              <div className="flex flex-wrap items-center gap-4">
                <WalletQr address={wallet.address} className="size-40" />
                <div className="min-w-48 flex-1">
                  <b>{wallet.ownerName}</b>
                  <WalletWarning />
                </div>
              </div>
            )}
            <Field
              label={`دفع هلق ${way === 'SHAM_CASH' ? 'شام كاش' : 'كاش'} (${CURRENCY_SYMBOL[paidIn]})`}
              hint="إذا ما دفع شي، خليها فاضية"
            >
              <Input
                dir="ltr"
                inputMode="decimal"
                value={typed}
                placeholder="0"
                onChange={(e) => setTexts({ ...texts, [`${way}-${paidIn}`]: e.target.value })}
                className={`min-h-14 text-2xl ${owed <= 0n ? 'border-bad' : ''}`}
              />
            </Field>
            {owed <= 0n ? (
              <p className="font-bold text-bad">
                لازم يكون أقل من الفاتورة ({bill}). إذا دفعها كلها، ارجع واكبس «دفع المبلغ كامل».
              </p>
            ) : (
              <p className="tabular text-xl">
                بينكتب على حسابه: <b>{formatMoney(owed.toString(), usd ? 'USD' : 'SYP')}</b>
              </p>
            )}
            {error && <Alert>{error}</Alert>}
            <div className="flex gap-2">
              <ConfirmButton
                size="lg"
                disabled={owed <= 0n || busy}
                onConfirm={() => onSell(payments, party, owed)}
              >
                {busy ? 'لحظة…' : 'سجّل البيعة واطبع'}
              </ConfirmButton>
              <Button size="lg" variant="secondary" onClick={onClose}>
                رجوع
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

/** The bill's member (ADR-021): who they are, their points, and spending them on this bill. */
function MemberBox({
  member,
  maxSpend,
  spendOn,
  pointsSyp,
  minRedeem,
  onToggleSpend,
  onChoose,
  onClear,
}: {
  member: Member | null;
  maxSpend: number;
  spendOn: boolean;
  pointsSyp: bigint;
  minRedeem: number | null;
  onToggleSpend: () => void;
  onChoose: () => void;
  onClear: () => void;
}) {
  if (!member) {
    return (
      <Button variant="secondary" onClick={onChoose}>
        👤 عضو — امسح الكرت أو دوّر عليه
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border-2 border-brand/40 bg-blush p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-bold">{member.nameAr}</div>
          <div className="text-sm text-ink-muted">
            <span dir="ltr">{member.code}</span> · {member.points} نقطة
          </div>
        </div>
        <button
          type="button"
          className="min-h-10 rounded-lg px-3 text-bad"
          aria-label="شيل العضو"
          onClick={onClear}
        >
          ✕
        </button>
      </div>
      {maxSpend > 0 ? (
        <Button variant={spendOn ? 'primary' : 'secondary'} onClick={onToggleSpend}>
          {spendOn
            ? `✓ بيصرف ${maxSpend} نقطة = ${formatMoney(pointsSyp.toString(), 'SYP')} — إلغاء`
            : `اصرف ${maxSpend} نقطة من الفاتورة`}
        </Button>
      ) : (
        minRedeem !== null &&
        member.points > 0 &&
        member.points < minRedeem && (
          <div className="text-sm text-ink-muted">بيصرف النقاط من {minRedeem} نقطة وفوق</div>
        )
      )}
    </div>
  );
}

/** عضو: find a member by name, phone or card number, or register a new one on the spot. */
function MemberPanel({ onPick, onClose }: { onPick: (m: Member) => void; onClose: () => void }) {
  const { data: user } = useQuery(meQuery);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const term = q.trim();
  const { data: found = [], isFetching } = useQuery({
    ...membersQuery(term),
    enabled: term.length >= 2,
  });
  const shown = found.filter((m) => m.isActive).slice(0, 12);
  useNoResult(term.length >= 2 && !isFetching && shown.length === 0);
  return (
    <div className="fixed inset-0 z-40 flex flex-col gap-3 overflow-y-auto bg-surface p-4 print:hidden">
      <div className="flex gap-2">
        <Input
          autoFocus
          value={q}
          placeholder="اسم العضو أو تلفونه أو رقم كرته…"
          onChange={(e) => setQ(e.target.value)}
          className="min-h-16 text-2xl"
          aria-label="بحث عن عضو"
        />
        <Button size="lg" variant="secondary" onClick={onClose}>
          إغلاق <Kbd>Esc</Kbd>
        </Button>
      </div>
      {can(user, 'members.manage') &&
        (adding ? (
          <NewMemberForm compact onDone={onPick} onCancel={() => setAdding(false)} />
        ) : (
          <Button
            variant="secondary"
            size="lg"
            className="self-start"
            onClick={() => setAdding(true)}
          >
            + سجّل عضو جديد
          </Button>
        ))}
      {term.length >= 2 && !isFetching && shown.length === 0 && (
        <p className="text-lg text-ink-muted">ما في عضو بهالبحث.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onPick(m)}
            className="flex flex-col items-start rounded-xl border-2 border-stone bg-white p-3 text-start hover:border-brand"
          >
            <span className="text-lg font-bold">{m.nameAr}</span>
            <span className="text-ink-muted">
              <span dir="ltr">{m.code}</span> · <span dir="ltr">{m.phone}</span>
            </span>
            <span className="tabular font-bold">{m.points} نقطة</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** على الحساب: find a known customer by name; those kept in pounds or dollars go on account here. */
function CustomerPicker({ onPick, onClose }: { onPick: (p: Party) => void; onClose: () => void }) {
  const { data: user } = useQuery(meQuery);
  // Asked again each time: the customer may have been added a moment ago, on another device.
  const { data: customers = [], isFetching } = useQuery({
    ...partiesQuery('CUSTOMER'),
    staleTime: 0,
  });
  const [q, setQ] = useState('');
  const found = customers.filter((c) => plain(c.nameAr).includes(plain(q)));
  const atTheTill = (c: Party) => c.currency === 'SYP' || c.currency === 'USD';
  const list = found.filter(atTheTill).slice(0, 8);
  const otherCurrency = found.filter((c) => !atTheTill(c)).slice(0, 4);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-stone p-2">
      <Input autoFocus value={q} placeholder="اسم الزبون…" onChange={(e) => setQ(e.target.value)} />
      {list.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => onPick(c)}
          className="min-h-12 rounded-lg bg-white px-3 text-start text-lg font-medium hover:bg-blush"
        >
          {c.nameAr}
          {c.currency === 'USD' && <span className="text-sm text-ink-muted"> · بالدولار</span>}
        </button>
      ))}
      {otherCurrency.map((c) => (
        <div key={c.id} className="rounded-lg bg-warn-soft px-3 py-2">
          <b className="text-lg">{c.nameAr}</b>
          <p className="text-sm">
            حسابه بعملة «{CURRENCY_NAME[c.currency]}»، والدين بالكاشير بالدولار أو بالليرة السورية
            بس.{' '}
            {can(user, 'parties.manage') ? (
              <Link
                to="/finance/parties/$partyId"
                params={{ partyId: c.id }}
                className="font-bold text-brand underline"
              >
                افتح حسابه ← «تعديل» ← عملة الحساب
              </Link>
            ) : (
              'المدير بيغيّرها من «الموردون والزبائن».'
            )}
          </p>
        </div>
      ))}
      {found.length === 0 && !isFetching && (
        <p className="text-sm text-ink-muted">
          ما في زبون بهالاسم — المدير بيضيفه من «الموردون والزبائن».
        </p>
      )}
      <Button variant="ghost" onClick={onClose}>
        إلغاء
      </Button>
    </div>
  );
}
