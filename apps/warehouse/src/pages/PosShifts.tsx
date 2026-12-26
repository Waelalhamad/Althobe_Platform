import {
  Alert,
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
import { api, ApiError, type Shift } from '../api';
import { CURRENCY_NAME, errorText, formatMoney } from '../format';
import { PAGES } from '../help';
import { useTill } from '../offline';
import { ratesQuery } from '../queries';
import { EMPTY_COUNTS, parseCounts, useStore } from './Pos';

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
  const { data: shift, error } = useQuery({
    queryKey: ['pos', 'shift', shiftId],
    queryFn: async () => api.shift(shiftId),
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
      </p>

      <Drawer shift={shift} />
      {shift.closeNote && (
        <p className="mb-4">
          <b>سبب الفرق:</b> {shift.closeNote}
        </p>
      )}
      {shift.status === 'OPEN' && <CloseShift shift={shift} />}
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
                <tr key={s.id} className="border-t border-stone first:border-0">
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
                      {s.kind === 'SALE' ? 'فاتورة' : 'مرتجع'} {s.receiptYear}/{s.receiptNo}
                      {s.exchange && ' (استبدال)'}
                    </Link>
                  </td>
                  <td className="p-2 text-sm">
                    {s.lines.reduce((n, l) => n + l.quantity, 0)} قطعة
                  </td>
                  <td className={`tabular p-2 font-bold ${s.kind === 'REFUND' ? 'text-bad' : ''}`}>
                    {s.kind === 'REFUND' ? '-' : ''}
                    {formatMoney(s.total, 'SYP')}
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
  const far =
    drawer.some((c) => c.far) ||
    (close.error instanceof ApiError && close.error.code === 'COUNT_UNEXPLAINED');
  return (
    <Card className="mb-4 print:hidden">
      <h2 className="mb-2 text-lg font-bold">إغلاق الوردية</h2>
      <p className="mb-3 text-ink-muted">
        عُدّ الدرج هلأ واكتب يلي فيه فعلاً، ولو كان 0. الفرق بينكتب بالدفاتر عجز أو زيادة.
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
          <p className="mb-2 font-bold text-warn">
            الفرق كبير. عدّ الدرج مرة تانية. وإذا الرقم صح، اكتب السبب:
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
