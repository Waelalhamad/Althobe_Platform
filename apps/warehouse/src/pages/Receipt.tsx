import { Alert, Button } from '@althobe/ui/components';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { api, type PosSale } from '../api';
import { inPounds } from '../dollars';
import { errorText, formatMoney, payWayName, owedOn, wentBack } from '../format';
import { captureElement, mmToDots, padToWidth, png, printWithAgent } from '../print';
import { can, meQuery } from '../queries';
import { SendInvoice } from './Invoice';
import { useStore } from './Pos';

/**
 * Prints a receipt on the till's XP-T80Q through the print agent, with no dialog: drawn 72 mm wide
 * at the printer's 203 dpi and centred on the 80 mm roll, as long as it is. Without an agent (or
 * if it fails) the browser's print takes over, so a receipt always comes out.
 * `jobId` keeps one sale from printing twice by accident; a reprint passes none.
 */
export async function printReceipt(sale: PosSale, storeName: string, jobId?: string) {
  try {
    const done = await printWithAgent(
      'receipt',
      async () => {
        const canvas = padToWidth(
          await captureElement(<Paper sale={sale} storeName={storeName} />, 72, 203),
          mmToDots(80, 203),
        );
        return { pages: [png(canvas)], widthMm: 80, heightMm: (canvas.height / 203) * 25.4 };
      },
      jobId,
    );
    if (!done) window.print();
  } catch {
    window.print();
  }
}

// The 80 mm thermal roll (ADR-014): the page is the paper, no margins, the app's frame hidden.
export const PRINT_CSS = `@media print { @page { size: 80mm auto; margin: 3mm; } body { background: #fff; } }`;

/** إيصال: what the customer takes home. Prints on the 80 mm roll; a manager refunds from here. */
export function ReceiptPage() {
  const { saleId } = useParams({ from: '/app/pos/receipts/$saleId' });
  const { print, pdf } = useSearch({ from: '/app/pos/receipts/$saleId' });
  const { data: sale, error } = useQuery({
    queryKey: ['pos', 'sale', saleId],
    queryFn: async () => api.posSale(saleId),
  });
  const { data: user } = useQuery(meQuery);
  const store = useStore();
  const [sending, setSending] = useState(pdf === true);

  // Straight from the till: print at once, the way a cash register does.
  useEffect(() => {
    if (sale && print) {
      const t = setTimeout(
        () => void printReceipt(sale, store?.nameAr ?? '', `receipt-${sale.id}`),
        300,
      );
      return () => clearTimeout(t);
    }
  }, [sale, print]);

  if (error) return <Alert>{errorText(error)}</Alert>;
  if (!sale) return <p className="text-ink-muted">جارٍ التحميل…</p>;

  return (
    <>
      <style>{PRINT_CSS}</style>
      <div className="mb-4 flex flex-wrap gap-2 print:hidden">
        <Link to="/pos">
          <Button size="lg">بيع جديد</Button>
        </Link>
        <Button variant="secondary" onClick={() => void printReceipt(sale, store?.nameAr ?? '')}>
          طباعة مرة أخرى
        </Button>
        {!sale.cancelled && sale.kind !== 'VOID' && (
          <Button variant="secondary" onClick={() => setSending(true)}>
            📄 PDF للزبون
          </Button>
        )}
        {sale.kind === 'SALE' &&
          can(user, 'retail.sell') &&
          sale.lines.some((l) => l.quantity > l.refunded) && (
            <Link to="/pos/return" search={{ saleId: sale.id }}>
              <Button variant="secondary">↩ إرجاع أو استبدال</Button>
            </Link>
          )}
        <Link to="/pos/shifts/$shiftId" params={{ shiftId: sale.shiftId }}>
          <Button variant="ghost">فواتير الوردية</Button>
        </Link>
      </div>

      {sale.cancelled && (
        <div className="mb-4 print:hidden">
          <Alert>
            ملغاة: {sale.cancelled.reason} — {sale.cancelled.by}،{' '}
            {new Date(sale.cancelled.at).toLocaleString('ar-SY-u-nu-latn')}
            {sale.cancelled.replacedBy &&
              `. الصحيحة فاتورة ${sale.cancelled.replacedBy.receiptYear}/${sale.cancelled.replacedBy.receiptNo}`}
          </Alert>
        </div>
      )}
      <Paper sale={sale} storeName={store?.nameAr ?? ''} />
      {sending && <SendInvoice sale={sale} onClose={() => setSending(false)} />}
    </>
  );
}

export function Paper({ sale, storeName }: { sale: PosSale; storeName: string }) {
  const refund = sale.kind !== 'SALE';
  // ADR-032: on the new sale of an exchange, what came back and what was really paid for the rest.
  const back = refund ? null : (sale.exchange ?? null);
  const settled = back
    ? sale.payments.reduce(
        (sum, p) => (p.method === 'CASH' && p.currency === 'SYP' ? sum + BigInt(p.amount) : sum),
        0n,
      ) -
      BigInt(sale.change) +
      BigInt(back.cash)
    : 0n;
  // ADR-048: the paper is in pounds, whatever it was paid in.
  const payments = inPounds(sale);
  const otherWays = payments.filter(
    ({ payment: p }) => p.method === 'SHAM_CASH' || p.currency !== 'SYP',
  );
  return (
    <div className="mx-auto w-[72mm] bg-white p-3 text-sm text-black shadow print:w-full print:shadow-none">
      <div className="text-center">
        <img src="/logo-mark.svg" alt="" className="mx-auto size-12" />
        <div className="text-lg font-bold">الثوب العربي</div>
        <div>{storeName}</div>
        <div className="mt-1 font-bold">
          {sale.kind === 'VOID'
            ? 'إلغاء فاتورة'
            : refund
              ? 'إيصال مرتجع'
              : back
                ? 'إيصال استبدال'
                : 'فاتورة بيع'}
        </div>
        {sale.cancelled && (
          <div className="my-1 border-2 border-black py-1 text-lg font-bold">ملغاة</div>
        )}
        {sale.replaces && (
          <div className="tabular text-xs">
            بدل فاتورة {sale.replaces.receiptYear}/{sale.replaces.receiptNo}
          </div>
        )}
        <div className="tabular">
          {/* ADR-026: made without internet; its number comes when the server has it. */}
          {sale.offlineNo
            ? `رقم مؤقت ${sale.offlineNo}`
            : `رقم ${sale.receiptYear}/${sale.receiptNo}`}
        </div>
        <div className="tabular text-xs">
          {new Date(sale.createdAt).toLocaleString('ar-SY-u-nu-latn')} · {sale.createdBy.nameAr}
        </div>
      </div>
      <hr className="my-2 border-dashed border-black" />
      {back && (
        <>
          <div className="font-bold">رجّع:</div>
          {back.lines.map((l, i) => (
            <div key={i} className="mb-1">
              <div>
                {l.variant.productName} · {l.variant.title}
              </div>
              <div className="tabular flex justify-between">
                <span>{l.quantity} ×</span>
                <span>- {formatMoney(l.netTotal, 'SYP')}</span>
              </div>
            </div>
          ))}
          <div className="mt-2 font-bold">أخد بدالها:</div>
        </>
      )}
      {sale.lines.map((l) => (
        <div key={l.lineNo} className="mb-1">
          <div>
            {l.variant.productName} · {l.variant.title}
          </div>
          <div className="tabular flex justify-between">
            <span>
              {l.quantity} × {formatMoney(l.unitPrice, 'SYP')}
            </span>
            <span>{formatMoney((BigInt(l.unitPrice) * BigInt(l.quantity)).toString(), 'SYP')}</span>
          </div>
        </div>
      ))}
      <hr className="my-2 border-dashed border-black" />
      <Row label="المجموع" value={formatMoney(sale.subtotal, 'SYP')} />
      {sale.discount !== '0' && (
        <Row
          label={refund ? 'بعد الخصم' : 'الخصم'}
          value={`- ${formatMoney(sale.discount, 'SYP')}`}
        />
      )}
      <Row label={refund ? 'المُرجَع' : 'الإجمالي'} value={formatMoney(sale.total, 'SYP')} strong />
      {back && (
        <>
          <Row label="قيمة الراجع" value={`- ${formatMoney(back.total, 'SYP')}`} />
          <hr className="my-2 border-dashed border-black" />
          {otherWays.map(({ payment: p, syp }) => (
            <Row
              key={`${p.method}-${p.currency}`}
              label={wentBack(p) ? `رجع ${payWayName(p)}` : `دفع ${payWayName(p)}`}
              value={formatMoney(syp.toString().replace('-', ''), 'SYP')}
              strong
            />
          ))}
          {(settled !== 0n || otherWays.length === 0) && (
            <Row
              label={settled < 0n ? 'رجع للزبون كاش' : 'دفع الزبون'}
              value={formatMoney((settled < 0n ? -settled : settled).toString(), 'SYP')}
              strong
            />
          )}
          {sale.onAccount !== '0' && (
            <Row label={`على الحساب — ${sale.party?.nameAr ?? ''}`} value={owedOn(sale)} />
          )}
        </>
      )}
      {!refund && !back && (
        <>
          <hr className="my-2 border-dashed border-black" />
          {payments.map(({ payment: p, syp }) => (
            <Row
              key={`${p.method}-${p.currency}`}
              label={
                wentBack(p)
                  ? 'الباقي'
                  : p.method === 'SHAM_CASH'
                    ? 'شام كاش'
                    : p.currency === 'USD'
                      ? 'مدفوع (دولار)'
                      : 'مدفوع'
              }
              value={formatMoney(syp.toString().replace('-', ''), 'SYP')}
            />
          ))}
          {sale.onAccount !== '0' && (
            <Row label={`على الحساب — ${sale.party?.nameAr ?? ''}`} value={owedOn(sale)} strong />
          )}
          {sale.change !== '0' && (
            <Row label="الباقي" value={formatMoney(sale.change, 'SYP')} strong />
          )}
        </>
      )}
      {refund &&
        otherWays.map(({ payment: p, syp }) => (
          <Row
            key={`${p.method}-${p.currency}`}
            label={`رجع ${payWayName(p)}`}
            value={formatMoney(syp.toString().replace('-', ''), 'SYP')}
            strong
          />
        ))}
      {refund && sale.onAccount !== '0' && (
        <Row label={`رجع على حساب ${sale.party?.nameAr ?? ''}`} value={owedOn(sale)} />
      )}
      {sale.member && (
        <>
          <hr className="my-2 border-dashed border-black" />
          <div>
            العضو: {sale.member.nameAr} · <span dir="ltr">{sale.member.code}</span>
          </div>
          {sale.pointsSpent > 0 && (
            <Row
              label={`${refund ? 'رجعت نقاط' : 'بالنقاط'} (${sale.pointsSpent})`}
              value={formatMoney(sale.pointsSyp, 'SYP')}
            />
          )}
          {sale.pointsEarned > 0 && (
            <Row
              label={refund ? 'نقاط انسحبت' : 'نقاط هالفاتورة'}
              value={`${refund ? '−' : '+'}${sale.pointsEarned}`}
            />
          )}
          <Row label="رصيدك" value={`${sale.member.points} نقطة`} strong />
        </>
      )}
      {refund && sale.exchange && (
        <div className="tabular mt-2 text-xs">
          استبدال — القطعة الجديدة بفاتورة {sale.exchange.receiptYear}/{sale.exchange.receiptNo}
        </div>
      )}
      {sale.note && <div className="mt-2 text-xs">{sale.note}</div>}
      <div className="mt-3 text-center text-xs">شكراً لزيارتكم</div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`tabular flex justify-between ${strong ? 'text-base font-bold' : ''}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
