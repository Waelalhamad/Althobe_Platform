import { Field, Input } from '@althobe/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { PosSale } from '../api';
import { inPounds } from '../dollars';
import { A5 } from '../document-pdf';
import { formatMoney, owedOn, payWayName, wentBack } from '../format';
import { partiesQuery } from '../queries';
import { SendPdf } from './SendPdf';

// فاتورة PDF (ADR-039): what is sent to the customer. A5, so it reads on a phone without zooming and
// prints on any paper. The same facts as the paper from the till (Receipt.tsx).

export const receiptName = (sale: PosSale) =>
  sale.offlineNo ? sale.offlineNo : `${sale.receiptYear}/${sale.receiptNo}`;

interface InvoiceData {
  sale: PosSale;
  customer: string;
}

type RowData =
  | { label: string }
  | { name: string; title: string; quantity: number; unit: string | null; total: string };

function rowsOf(sale: PosSale): RowData[] {
  const back = sale.kind === 'SALE' ? sale.exchange : null;
  const sold = sale.lines.map((l) => ({
    name: l.variant.productName,
    title: l.variant.title,
    quantity: l.quantity,
    unit: l.unitPrice,
    total: (BigInt(l.unitPrice) * BigInt(l.quantity)).toString(),
  }));
  if (!back) return sold;
  return [
    { label: 'القطع الراجعة' },
    ...back.lines.map((l) => ({
      name: l.variant.productName,
      title: l.variant.title,
      quantity: l.quantity,
      unit: null,
      total: `-${l.netTotal}`,
    })),
    { label: 'القطع الجديدة' },
    ...sold,
  ];
}

function Header({ sale, customer }: InvoiceData) {
  const kind =
    sale.kind === 'REFUND' ? 'إشعار مرتجع' : sale.exchange ? 'فاتورة استبدال' : 'فاتورة بيع';
  const name = customer || sale.party?.nameAr || sale.member?.nameAr;
  const at = new Date(sale.createdAt);
  return (
    <div className="pb-4">
      <div className="flex items-center justify-between">
        <img src="/logo.svg" alt="" className="h-24" />
        <div className="text-end">
          <div className="text-3xl font-bold text-brand">{kind}</div>
          <div className="tabular mt-1 text-lg font-bold">
            {sale.offlineNo ? 'رقم مؤقت' : 'رقم'} <span dir="ltr">{receiptName(sale)}</span>
          </div>
          <div className="tabular text-sm text-ink-muted">
            {at.toLocaleDateString('ar-SY-u-nu-latn', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
            {' · '}
            {at.toLocaleTimeString('ar-SY-u-nu-latn', { hour: 'numeric', minute: '2-digit' })}
          </div>
        </div>
      </div>
      {name && (
        <div className="mt-3 rounded-lg border-s-4 border-brand bg-surface px-4 py-1.5">
          <span className="text-sm text-ink-muted">السيد/ة: </span>
          <span className="text-lg font-bold">{name}</span>
        </div>
      )}
    </div>
  );
}

const COLUMNS = 'grid grid-cols-[1fr_2.5rem_5.25rem_5.5rem] gap-2 px-3';

function TableHead() {
  return (
    <div className={`${COLUMNS} rounded-t-lg bg-brand py-1.5 text-sm font-bold text-white`}>
      <div>الصنف</div>
      <div className="text-center">العدد</div>
      <div className="text-end">السعر</div>
      <div className="text-end">المجموع</div>
    </div>
  );
}

function TableRow({ row }: { row: RowData }) {
  if ('label' in row) {
    return (
      <div className="border-b border-stone bg-blush px-3 py-1 text-sm font-bold">{row.label}</div>
    );
  }
  return (
    <div className={`${COLUMNS} items-center border-b border-stone py-1.5 text-sm`}>
      <div>
        <div className="text-base leading-snug font-bold">{row.name}</div>
        <div className="text-xs leading-snug text-ink-muted">{row.title}</div>
      </div>
      <div className="tabular text-center">{row.quantity}</div>
      <div className="tabular text-end">{row.unit ? formatMoney(row.unit, 'SYP') : ''}</div>
      <div className="tabular text-end font-bold">{formatMoney(row.total, 'SYP')}</div>
    </div>
  );
}

function Totals({ sale }: InvoiceData) {
  const refund = sale.kind === 'REFUND';
  const back = refund ? null : sale.exchange;
  // ADR-048: in pounds, whatever it was paid in.
  const payments = inPounds(sale);
  // As on the till's paper: what really passed hands for an exchange, both halves together.
  const settled = back
    ? sale.payments.reduce(
        (sum, p) => (p.method === 'CASH' && p.currency === 'SYP' ? sum + BigInt(p.amount) : sum),
        0n,
      ) -
      BigInt(sale.change) +
      BigInt(back.cash)
    : 0n;
  // Owed in dollars, and any of it paid was paid in them: the bill is so many dollars (ADR-038).
  const inDollars =
    !refund &&
    !back &&
    sale.onAccountUsd !== '0' &&
    sale.pointsSpent === 0 &&
    sale.payments.every((p) => p.currency === 'USD')
      ? sale.payments.reduce((sum, p) => sum + BigInt(p.amount), BigInt(sale.onAccountUsd))
      : null;
  const line = (label: string, value: string) => (
    <div key={label} className="tabular flex justify-between px-3 py-0.5 text-sm leading-snug">
      <span className="text-ink-muted">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
  return (
    <div className="flex justify-end pt-3">
      <div className="w-72">
        {sale.discount !== '0' && (
          <>
            {line('المجموع', formatMoney(sale.subtotal, 'SYP'))}
            {line('الخصم', `- ${formatMoney(sale.discount, 'SYP')}`)}
          </>
        )}
        <div className="tabular my-1 flex items-center justify-between rounded-lg bg-brand px-3 py-1 text-white">
          <span className="font-bold">{refund ? 'المبلغ المُرجَع' : 'الإجمالي'}</span>
          <span className="text-xl font-bold">{formatMoney(sale.total, 'SYP')}</span>
        </div>
        {inDollars !== null && line('ما يعادل', formatMoney(inDollars.toString(), 'USD'))}
        {back && (
          <>
            {line('قيمة الراجع', `- ${formatMoney(back.total, 'SYP')}`)}
            {payments
              .filter(({ payment: p }) => p.method === 'SHAM_CASH' || p.currency !== 'SYP')
              .map(({ payment: p, syp }) =>
                line(
                  `${wentBack(p) ? 'رجع للزبون' : 'دفع الزبون'} — ${payWayName(p)}`,
                  formatMoney(syp.toString().replace('-', ''), 'SYP'),
                ),
              )}
            {settled !== 0n &&
              line(
                settled < 0n ? 'رجع للزبون نقداً' : 'دفع الزبون نقداً',
                formatMoney((settled < 0n ? -settled : settled).toString(), 'SYP'),
              )}
          </>
        )}
        {!back &&
          payments.map(({ payment: p, syp }) =>
            line(
              `${refund ? 'رجع' : wentBack(p) ? 'الباقي للزبون' : 'مدفوع'} — ${payWayName(p)}`,
              formatMoney(syp.toString().replace('-', ''), 'SYP'),
            ),
          )}
        {!refund &&
          !back &&
          sale.change !== '0' &&
          line('الباقي للزبون', formatMoney(sale.change, 'SYP'))}
        {sale.pointsSpent > 0 &&
          line(refund ? 'رجع نقاط' : 'بالنقاط', formatMoney(sale.pointsSyp, 'SYP'))}
        {sale.onAccount !== '0' && (
          <div className="tabular mt-1 flex justify-between rounded-lg border border-brand px-3 py-2 font-bold text-brand">
            <span>{refund ? 'خُصم من الحساب' : 'المتبقي من هذه الفاتورة'}</span>
            <span>{owedOn(sale)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function NextHeader({ sale }: { sale: PosSale }) {
  return (
    <div className="flex items-center justify-between pb-4">
      <img src="/logo-mark.svg" alt="" className="h-12" />
      <div className="tabular font-bold">
        تابع فاتورة <span dir="ltr">{receiptName(sale)}</span>
      </div>
    </div>
  );
}

/** إرسال الفاتورة: the customer's name is typed for this file only; it is not saved. */
export function SendInvoice({ sale, onClose }: { sale: PosSale; onClose: () => void }) {
  const { data: customers } = useQuery({
    ...partiesQuery('CUSTOMER'),
    enabled: Boolean(sale.party),
    retry: false,
  });
  const known = sale.party && customers?.find((c) => c.id === sale.party!.id)?.phone;
  const [name, setName] = useState(sale.party?.nameAr ?? sale.member?.nameAr ?? '');
  const customer = name.trim();
  return (
    <SendPdf
      heading="فاتورة PDF للزبون"
      version={`${sale.id} ${customer}`}
      phone={known ?? ''}
      message={`مرحباً${customer ? ` ${customer}` : ''}، مرفق فاتورتك رقم ${receiptName(sale)} من الثوب العربي. شكراً لثقتك بنا.`}
      draw={(shop) => ({
        title: `فاتورة الثوب العربي ${receiptName(sale).replace('/', '-')}`,
        size: A5,
        header: <Header sale={sale} customer={customer} />,
        nextHeader: <NextHeader sale={sale} />,
        tableHead: <TableHead />,
        rows: rowsOf(sale).map((row, i) => <TableRow key={i} row={row} />),
        closing: <Totals sale={sale} customer={customer} />,
        shop,
      })}
      onClose={onClose}
    >
      <Field label="اسم الزبون (اختياري)">
        <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </Field>
    </SendPdf>
  );
}
