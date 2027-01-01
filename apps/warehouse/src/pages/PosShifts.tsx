import {
  Alert,
  Button,
  Card,
  ConfirmButton,
  EmptyState,
  Field,
  Input,
  PageTitle,
  useToast,
} from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { api, ApiError, type Currency, type Shift } from '../api';
import {
  CURRENCY_NAME,
  errorText,
  formatMoney,
  fromMinorUnits,
  payWayName,
  VOUCHER_TYPE,
} from '../format';
import { PAGES } from '../help';
import { useTill } from '../offline';
import { can, meQuery, ratesQuery } from '../queries';
import { DrawerExpense } from './DrawerExpense';
import { WalletCard } from './WalletCard';
import { CashInputs, DRAWER, EMPTY_COUNTS, parseCounts, useStore } from './Pos';

/** الورديات: every shift of the store, newest first, and a receipt by its number. */
export function PosShiftsPage() {
  const store = useStore();
  const navigate = useNavigate();
  const [receipt, setReceipt] = useState('');
  const [notFound, setNotFound] = useState(false);
  const { data: shifts = [], isLoading } = useQuery({
    queryKey: ['pos', 'shifts', store?.id],
    queryFn: async () => api.shifts(store!.id),
    enabled: Boolean(store),
  });

  const find = async (e: FormEvent) => {
    e.preventDefault();
    const [sale] = await api.posSales({ receipt: receipt.trim() }).catch(() => []);
    setNotFound(!sale);
    if (sale)
      await navigate({
        to: '/pos/receipts/$saleId',
        params: { saleId: sale.id },
        search: { print: false },
      });
  };

  return (
    <>
      <PageTitle intro={PAGES.posShifts}>الورديات والفواتير</PageTitle>
      <Card className="mb-4">
        <form onSubmit={(e) => void find(e)} className="flex flex-wrap items-end gap-3">
          <div className="w-56">
            <Field label="ابحث عن فاتورة برقمها" hint="مثل 2026/15 أو 15 لهذه السنة">
              <Input dir="ltr" value={receipt} onChange={(e) => setReceipt(e.target.value)} />
            </Field>
          </div>
          <button
            type="submit"
            className="min-h-10 rounded-lg bg-brand px-4 font-semibold text-white"
          >
            فتح الفاتورة
          </button>
        </form>
        {notFound && <p className="mt-2 text-bad">لا توجد فاتورة بهذا الرقم</p>}
      </Card>
      {isLoading && <p className="text-ink-muted">جارٍ التحميل…</p>}
      {!isLoading && shifts.length === 0 && (
        <EmptyState title="لا توجد ورديات بعد">افتح أول وردية من «نقطة البيع».</EmptyState>
      )}
      {shifts.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full">
            <thead className="bg-blush text-sm text-ink-muted">
              <tr>
                <th className="p-2 text-start">الوردية</th>
                <th className="p-2 text-start">الكاشير</th>
                <th className="p-2 text-start">الفواتير</th>
                <th className="p-2 text-start">المبيعات</th>
                <th className="p-2 text-start">الحالة</th>
              </tr>
            </thead>
            <tbody>
              {shifts.map((s) => (
                <tr key={s.id} className="border-t border-stone">
                  <td className="p-2">
                    <Link
                      to="/pos/shifts/$shiftId"
                      params={{ shiftId: s.id }}
                      className="text-brand"
                    >
                      {new Date(s.openedAt).toLocaleString('ar-SY-u-nu-latn')}
                    </Link>
                  </td>
                  <td className="p-2">{s.openedBy.nameAr}</td>
                  <td className="tabular p-2">
                    {s.salesCount}
                    {s.refundsCount > 0 && ` (+${s.refundsCount} مرتجع)`}
                  </td>
                  <td className="tabular p-2">{formatMoney(s.salesTotal, 'SYP')}</td>
                  <td className="p-2">{s.status === 'OPEN' ? 'مفتوحة' : 'مغلقة'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

/** One shift: its drawer per currency, its receipts, and closing it. */
export function PosShiftPage() {
  const { shiftId } = useParams({ from: '/app/pos/shifts/$shiftId' });
  const [spending, setSpending] = useState(false);
  const { data: user } = useQuery(meQuery);
  const { data: shift, error } = useQuery({
    queryKey: ['pos', 'shift', shiftId],
    queryFn: async () => api.shift(shiftId),
    // A voucher may have been written a moment ago, here or on another computer.
    staleTime: 0,
  });
  const { data: sales = [] } = useQuery({
    queryKey: ['pos', 'sales', shiftId],
    queryFn: async () => api.posSales({ shiftId }),
  });

  if (error) return <Alert>{errorText(error)}</Alert>;
  if (!shift) return <p className="text-ink-muted">جارٍ التحميل…</p>;

  return (
    <>
      <PageTitle
        actions={
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-10 rounded-lg border border-stone bg-white px-4 font-semibold"
          >
            طباعة التقرير
          </button>
        }
      >
        وردية {shift.openedBy.nameAr} — {new Date(shift.openedAt).toLocaleString('ar-SY-u-nu-latn')}
      </PageTitle>
      <p className="mb-4 text-ink-muted">
        {shift.status === 'OPEN'
          ? 'مفتوحة'
          : `أُغلقت ${new Date(shift.closedAt!).toLocaleString('ar-SY-u-nu-latn')} بواسطة ${shift.closedBy?.nameAr ?? ''}`}
        {' · '}
        {shift.salesCount} فاتورة بـ {formatMoney(shift.salesTotal, 'SYP')}
        {shift.refundsCount > 0 &&
          ` · ${shift.refundsCount} مرتجع بـ ${formatMoney(shift.refundsTotal, 'SYP')}`}
        {shift.cancelledCount > 0 && ` · ${shift.cancelledCount} ملغاة (ما بتنحسب)`}
      </p>

      <Drawer shift={shift} />
      {shift.status === 'OPEN' && can(user, 'retail.sell') && (
        <div className="mb-4 print:hidden">
          <Button variant="secondary" size="lg" onClick={() => setSpending(true)}>
            💸 مصروف من الدرج
          </Button>
        </div>
      )}
      {spending && <DrawerExpense shift={shift} onClose={() => setSpending(false)} />}
      <Moves shift={shift} canOpen={can(user, 'accounting.view')} />
      <WalletCard shift={shift} />
      {shift.openingNote && (
        <p className="mb-4">
          <b>سبب اختلاف المبلغ الافتتاحي:</b> {shift.openingNote}
        </p>
      )}
      {shift.closeNote && (
        <p className="mb-4">
          <b>سبب الفرق:</b> {shift.closeNote}
        </p>
      )}
      <Corrections shift={shift} />
      {shift.status === 'OPEN' && can(user, 'retail.sell') && <CloseShift shift={shift} />}
      {can(user, 'retail.correct') && <CorrectShift key={shift.status} shift={shift} />}
      {shift.journalEntryId && (
        <p className="mb-4">
          <Link
            to="/finance/entries/$entryId"
            params={{ entryId: shift.journalEntryId }}
            className="text-brand"
          >
            قيد الوردية في الدفاتر ←
          </Link>
        </p>
      )}

      <h2 className="mb-2 text-lg font-bold">فواتير الوردية</h2>
      {sales.length === 0 ? (
        <p className="text-ink-muted">لا توجد فواتير بعد.</p>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full">
            <tbody>
              {sales.map((s) => (
                <tr
                  key={s.id}
                  className={`border-t border-stone first:border-0 ${s.cancelled ? 'line-through opacity-60' : ''}`}
                >
                  <td className="tabular p-2 text-ink-muted">
                    {new Date(s.createdAt).toLocaleTimeString('ar-SY-u-nu-latn')}
                  </td>
                  <td className="p-2">
                    <Link
                      to="/pos/receipts/$saleId"
                      params={{ saleId: s.id }}
                      search={{ print: false }}
                      className="font-medium text-brand"
                    >
                      {s.kind === 'VOID' && s.refundOf
                        ? `إلغاء فاتورة ${s.refundOf.receiptYear}/${s.refundOf.receiptNo}`
                        : `${s.kind === 'SALE' ? 'فاتورة' : 'مرتجع'} ${s.receiptYear}/${s.receiptNo}`}
                      {s.exchange && ' (استبدال)'}
                    </Link>
                    {s.cancelled && (
                      <div className="text-sm text-bad">ملغاة: {s.cancelled.reason}</div>
                    )}
                  </td>
                  <td className="p-2 text-sm">
                    {s.lines.reduce((n, l) => n + l.quantity, 0)} قطعة
                    {s.lines.some((l) => l.listPrice) && (
                      <div className="tabular text-ok">
                        ⬆ أعلى من السعر بـ{' '}
                        {formatMoney(
                          s.lines
                            .reduce(
                              (sum, l) =>
                                l.listPrice
                                  ? sum +
                                    (BigInt(l.unitPrice) - BigInt(l.listPrice)) * BigInt(l.quantity)
                                  : sum,
                              0n,
                            )
                            .toString(),
                          'SYP',
                        )}
                      </div>
                    )}
                  </td>
                  <td className={`tabular p-2 font-bold ${s.kind !== 'SALE' ? 'text-bad' : ''}`}>
                    {s.kind !== 'SALE' ? '-' : ''}
                    {formatMoney(s.total, 'SYP')}
                    {s.payments
                      .filter((p) => p.method === 'SHAM_CASH' || p.currency !== 'SYP')
                      .map((p) => (
                        <div
                          key={`${p.method}-${p.currency}`}
                          className="text-sm font-normal text-ink-muted"
                        >
                          {payWayName(p)}: {formatMoney(p.amount, p.currency)}
                        </div>
                      ))}
                  </td>
                  <td className="p-2 text-sm text-ink-muted">{s.createdBy.nameAr}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function Drawer({ shift }: { shift: Shift }) {
  return (
    <Card className="mb-4 overflow-x-auto p-0">
      <table className="w-full">
        <thead className="bg-blush text-sm text-ink-muted">
          <tr>
            <th className="p-2 text-start">العملة</th>
            <th className="p-2 text-start">بداية الوردية</th>
            <th className="p-2 text-start">قبض</th>
            <th className="p-2 text-start">باقي مُعطى</th>
            <th className="p-2 text-start">مرتجعات</th>
            <th className="p-2 text-start">سندات وتصريفات</th>
            <th className="p-2 text-start">المفروض بالدرج</th>
            <th className="p-2 text-start">المعدود</th>
            <th className="p-2 text-start">الفرق</th>
          </tr>
        </thead>
        <tbody>
          {shift.cash.map((c) => (
            <tr key={c.currency} className="border-t border-stone">
              <td className="p-2 font-medium">{CURRENCY_NAME[c.currency]}</td>
              <td className="tabular p-2">{formatMoney(c.opening, c.currency)}</td>
              <td className="tabular p-2">{formatMoney(c.takings, c.currency)}</td>
              <td className="tabular p-2">
                {c.change === '0' ? '' : formatMoney(c.change, c.currency)}
              </td>
              <td className="tabular p-2">
                {c.refunds === '0' ? '' : formatMoney(c.refunds, c.currency)}
              </td>
              <td className="tabular p-2">
                {c.moved === '0' ? '' : <Signed amount={c.moved} currency={c.currency} />}
              </td>
              <td className="tabular p-2 font-bold">{formatMoney(c.expected, c.currency)}</td>
              <td className="tabular p-2">
                {c.counted === null ? '—' : formatMoney(c.counted, c.currency)}
              </td>
              <td
                className={`tabular p-2 font-bold ${c.difference && c.difference !== '0' ? (BigInt(c.difference) < 0n ? 'text-bad' : 'text-ok') : ''}`}
              >
                {c.difference === null
                  ? '—'
                  : c.difference === '0'
                    ? '✓'
                    : formatMoney(c.difference, c.currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** «+100 $» or «− 14,000 ل.س»: into the drawer, or out of it. */
function Signed({ amount, currency }: { amount: string; currency: Currency }) {
  const out = amount.startsWith('-');
  return (
    <span className={out ? 'text-bad' : 'text-ok'}>
      {out ? 'طلع' : 'دخل'} {formatMoney(amount.replace('-', ''), currency)}
    </span>
  );
}

/** ADR-045: every voucher that moved the drawer while the shift was open, one line each. */
function Moves({ shift, canOpen }: { shift: Shift; canOpen: boolean }) {
  if (shift.moves.length === 0) return null;
  const entries = [...new Set(shift.moves.map((m) => m.entryId))].map((id) =>
    shift.moves.filter((m) => m.entryId === id),
  );
  return (
    <Card className="mb-4">
      <details>
        <summary className="cursor-pointer text-lg font-bold">
          السندات والتصريفات يلي انحسبت بالدرج ({entries.length})
        </summary>
        <ul className="mt-2 flex flex-col">
          {entries.map((lines) => {
            const m = lines[0]!;
            const name = `${VOUCHER_TYPE[m.voucherType] ?? m.voucherType} ${m.voucherYear}/${m.voucherNo}`;
            return (
              <li
                key={m.entryId}
                className="flex flex-wrap items-baseline gap-x-4 border-t border-stone py-2"
              >
                <span className="tabular text-sm text-ink-muted">
                  {new Date(m.at).toLocaleString('ar-SY-u-nu-latn')}
                </span>
                {canOpen ? (
                  <Link
                    to="/finance/entries/$entryId"
                    params={{ entryId: m.entryId }}
                    className="font-medium text-brand"
                  >
                    {name}
                  </Link>
                ) : (
                  <span className="font-medium">{name}</span>
                )}
                <span className="flex-1">
                  {m.payroll ? 'رواتب وسلف' : m.memo}{' '}
                  <span className="text-sm text-ink-muted">· {m.by}</span>
                </span>
                <span className="tabular flex gap-3 font-bold">
                  {lines.map((l, i) => (
                    <Signed key={i} amount={l.amount} currency={l.currency} />
                  ))}
                </span>
              </li>
            );
          })}
        </ul>
      </details>
    </Card>
  );
}

/** A drawer further off than this (USD cents) is closed only with a reason: the server's rule. */
const EXPLAIN_ABOVE = 1_000;

/**
 * إغلاق الوردية (ADR-032): what the drawer should hold beside what is counted, for every currency
 * that has any. Nothing typed is not zero, and a count far off asks why, before the books take it.
 */
function CloseShift({ shift }: { shift: Shift }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: rates = [] } = useQuery(ratesQuery);
  const [texts, setTexts] = useState(EMPTY_COUNTS);
  const [note, setNote] = useState('');
  const counts = parseCounts(texts);
  // ADR-026: sales kept on this till while offline belong to this drawer: they reach the server
  // first, or the drawer would be counted without them.
  const kept = useTill().outbox.filter((s) => s.shiftId === shift.id).length;
  const drawer = shift.cash.map((c) => {
    const counted = counts?.[c.currency];
    const difference = counted === undefined ? null : BigInt(counted) - BigInt(c.expected);
    const rate =
      c.currency === 'USD' ? 1 : Number(rates.find((r) => r.currency === c.currency)?.rate);
    return {
      ...c,
      missing: counted === undefined && c.expected !== '0',
      difference,
      // ADR-034: 0 typed where there should be money, the mistake of 2026-12-25.
      zero: counted === '0' && BigInt(c.expected) > 0n,
      // No rate known here: the server decides.
      far: difference !== null && Math.abs(Number(difference)) / rate > EXPLAIN_ABOVE,
    };
  });
  const missing = drawer.some((c) => c.missing);
  const close = useMutation({
    mutationFn: async () => api.closeShift(shift.id, counts!, note.trim() || undefined),
    onSuccess: async () => {
      toast('أُغلقت الوردية وسُجّلت في الدفاتر');
      await queryClient.invalidateQueries({ queryKey: ['pos'] });
      void queryClient.invalidateQueries({ queryKey: ['books'] });
    },
  });
  const zeros = drawer.filter((c) => c.zero);
  const far =
    drawer.some((c) => c.far || c.zero) ||
    (close.error instanceof ApiError && close.error.code === 'COUNT_UNEXPLAINED');
  return (
    <Card className="mb-4 print:hidden">
      <h2 className="mb-2 text-lg font-bold">إغلاق الوردية</h2>
      <p className="mb-3 text-ink-muted">
        عُدّ الدرج هلأ واكتب يلي فيه فعلاً، ولو كان 0. السندات والتصريفات محسوبة لحالها. الفرق
        بينكتب بالدفاتر عجز أو زيادة.
      </p>
      <div className="flex flex-col gap-3">
        {drawer.map((c) => (
          <div
            key={c.currency}
            className="grid items-center gap-x-4 gap-y-1 rounded-xl border border-stone p-3 sm:grid-cols-[1fr_12rem_1fr]"
          >
            <div>
              <div className="font-bold">{CURRENCY_NAME[c.currency]}</div>
              <div className="tabular text-ink-muted">
                المفروض: <b className="text-ink">{formatMoney(c.expected, c.currency)}</b>
              </div>
            </div>
            <Input
              dir="ltr"
              inputMode="decimal"
              value={texts[c.currency]}
              placeholder={c.expected === '0' ? '0' : 'اكتب المعدود'}
              aria-label={`المعدود — ${CURRENCY_NAME[c.currency]}`}
              onChange={(e) => setTexts({ ...texts, [c.currency]: e.target.value })}
              className="min-h-14 text-xl"
            />
            <div className="tabular text-lg font-bold">
              {c.difference === null ? null : c.difference === 0n ? (
                <span className="text-ok">✓ مطابق</span>
              ) : c.difference < 0n ? (
                <span className="text-bad">
                  ناقص {formatMoney((-c.difference).toString(), c.currency)}
                </span>
              ) : (
                <span className="text-warn">
                  زايد {formatMoney(c.difference.toString(), c.currency)}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
      {far && (
        <div className="mt-3 rounded-xl bg-warn-soft p-3">
          {zeros.map((c) => (
            <p key={c.currency} className="mb-2 text-lg font-bold text-bad">
              المتوقع {formatMoney(c.expected, c.currency)} وإنت كاتب 0. أكيد الدرج فاضي؟
            </p>
          ))}
          <p className="mb-2 font-bold text-warn">
            {zeros.length > 0
              ? 'إذا فيه مصاري، اكتب المبلغ فوق. وإذا فاضي عن جد، اكتب وين راحت:'
              : 'الفرق كبير. عدّ الدرج مرة تانية. وإذا الرقم صح، اكتب السبب:'}
          </p>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="مثال: انسحب مبلغ من الدرج لدفع مورد"
            aria-label="سبب الفرق"
          />
        </div>
      )}
      {close.isError && (
        <div className="mt-2">
          <Alert>{errorText(close.error)}</Alert>
        </div>
      )}
      {kept > 0 && (
        <div className="mt-2">
          <Alert>
            في {kept} بيعة من هالوردية محفوظة عالجهاز وما انبعتت لسا. استنى يرجع النت وتنبعت (أو
            خلّي المدير يشوف يلي ما انقبلت بصفحة البيع) وبعدين سكّر الوردية.
          </Alert>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <ConfirmButton
          onConfirm={() => close.mutate()}
          disabled={
            !counts || missing || (far && note.trim().length < 3) || close.isPending || kept > 0
          }
        >
          إغلاق الوردية
        </ConfirmButton>
        {missing && (
          <span className="text-ink-muted">اكتب المعدود لكل عملة المفروض يكون منها بالدرج.</span>
        )}
      </div>
    </Card>
  );
}

const CORRECTION = { COUNT: 'المعدود', OPENING: 'المبلغ الافتتاحي' } as const;

/** What was put right on this shift, by whom, when and why (ADR-034). */
function Corrections({ shift }: { shift: Shift }) {
  if (!shift.corrections.length) return null;
  return (
    <Card className="mb-4">
      <h2 className="mb-2 text-lg font-bold">التصحيحات</h2>
      <ul className="flex flex-col gap-2">
        {shift.corrections.map((c) => (
          <li key={c.id}>
            <b>{CORRECTION[c.kind]}:</b>{' '}
            <span className="tabular">
              من {formatMoney(c.before, c.currency)} إلى <b>{formatMoney(c.after, c.currency)}</b>
            </span>{' '}
            — {c.reason}
            <div className="text-sm text-ink-muted">
              {c.createdBy.nameAr} · {new Date(c.createdAt).toLocaleString('ar-SY-u-nu-latn')}
              {c.journalEntryId && (
                <>
                  {' · '}
                  <Link
                    to="/finance/entries/$entryId"
                    params={{ entryId: c.journalEntryId }}
                    className="text-brand"
                  >
                    قيد التصحيح ←
                  </Link>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * ADR-034, for the owner and the accountant: the count of a closed shift, or the opening of an open
 * one, put right with a reason. The books follow the count by themselves.
 */
function CorrectShift({ shift }: { shift: Shift }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const closed = shift.status === 'CLOSED';
  const recorded = Object.fromEntries(
    shift.cash.map((c) => [c.currency, (closed ? c.counted : c.opening) ?? '0']),
  ) as Record<(typeof DRAWER)[number], string>;
  const [texts, setTexts] = useState<typeof EMPTY_COUNTS | null>(null);
  const [reason, setReason] = useState('');
  // The shift open now started from this count: if the count was wrong, so is where it started.
  const { data: next } = useQuery({
    queryKey: ['pos', 'correcting', shift.locationId],
    queryFn: async () => ({
      last: await api.lastCount(shift.locationId),
      open: await api.currentShift(shift.locationId),
    }),
    enabled: closed,
  });
  const wrongStart =
    closed && next?.open && next.last?.closedAt === shift.closedAt
      ? next.open.cash.filter(
          (c) =>
            BigInt(c.opening) !==
            BigInt(recorded[c.currency]) + BigInt(next.last?.moved[c.currency] ?? '0'),
        )
      : [];

  const counts = texts && parseCounts(texts);
  const changes = counts
    ? DRAWER.map((currency) => ({
        currency,
        before: recorded[currency],
        after: counts[currency] ?? '0',
      })).filter((c) => c.before !== c.after)
    : [];
  const save = useMutation({
    mutationFn: async () => {
      const right = Object.fromEntries(changes.map((c) => [c.currency, c.after]));
      return closed
        ? api.correctCount(shift.id, right, reason.trim())
        : api.correctOpening(shift.id, right, reason.trim());
    },
    onSuccess: async () => {
      toast('تصحّح وانكتب بالسجل');
      setTexts(null);
      setReason('');
      await queryClient.invalidateQueries({ queryKey: ['pos'] });
      void queryClient.invalidateQueries({ queryKey: ['books'] });
    },
  });

  return (
    <div className="mb-4 print:hidden">
      {wrongStart.length > 0 && shift.corrections.length > 0 && next?.open && (
        <div className="mb-3">
          <Alert tone="warn">
            الوردية المفتوحة هلأ بدأت بمبلغ غير هالمعدود. شوف شو كان بالدرج وقتها، و
            <Link
              to="/pos/shifts/$shiftId"
              params={{ shiftId: next.open.id }}
              className="font-bold underline"
            >
              عدّل مبلغها الافتتاحي
            </Link>
            .
          </Alert>
        </div>
      )}
      {texts === null ? (
        <Button
          variant="secondary"
          onClick={() =>
            setTexts(
              Object.fromEntries(
                DRAWER.map((c) => [c, recorded[c] === '0' ? '' : fromMinorUnits(recorded[c], c)]),
              ) as typeof EMPTY_COUNTS,
            )
          }
        >
          {closed ? 'تصحيح المعدود' : 'تعديل المبلغ الافتتاحي'}
        </Button>
      ) : (
        <Card>
          <h2 className="mb-2 text-lg font-bold">
            {closed ? 'تصحيح المعدود' : 'تعديل المبلغ الافتتاحي'}
          </h2>
          <p className="mb-3 text-ink-muted">
            {closed
              ? 'اكتب المبلغ يلي كان بالدرج فعلاً وقت الإغلاق. الدفاتر بتتصحّح لحالها بقيد مربوط بالوردية. إذا حدا سجّل سند لنفس الفرق من قبل، لازم ينلغى، وإلا بينحسب مرتين.'
              : 'اكتب المبلغ يلي كان بالدرج فعلاً أول الوردية. بيتغيّر «المفروض بالدرج» بس، والدفاتر ما بتتأثر.'}
          </p>
          <CashInputs texts={texts} onChange={setTexts} />
          {changes.length > 0 && (
            <ul className="mt-3 list-disc ps-5">
              {changes.map((c) => (
                <li key={c.currency} className="tabular">
                  {CURRENCY_NAME[c.currency]}: من {formatMoney(c.before, c.currency)} إلى{' '}
                  <b>{formatMoney(c.after, c.currency)}</b>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3">
            <Field label="السبب (إجباري)">
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="مثال: انكتب 0 بالغلط والمصاري ضلت بالدرج"
                maxLength={300}
              />
            </Field>
          </div>
          {save.isError && (
            <div className="mt-2">
              <Alert>{errorText(save.error)}</Alert>
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <ConfirmButton
              onConfirm={() => save.mutate()}
              disabled={!changes.length || reason.trim().length < 3 || save.isPending}
            >
              احفظ التصحيح
            </ConfirmButton>
            <Button variant="ghost" onClick={() => setTexts(null)}>
              رجوع
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
