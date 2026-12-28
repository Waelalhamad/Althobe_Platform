import { Alert, Button, Field, Input } from '@althobe/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { api, type PosSale, type ShopContact } from '../api';
import { errorText, formatMoney, owedOn, payWayName, whatsappLink } from '../format';
import { pdfOf } from '../pdf';
import { captureElement } from '../print';
import { partiesQuery } from '../queries';
import { Sheet } from './PayWays';

// فاتورة PDF (ADR-039): what is sent to the customer. A5, so it reads on a phone without zooming and
// prints on any paper. The same facts as the paper from the till (Receipt.tsx).

const SIZE = { widthMm: 148, heightMm: 210 };
const DPI = 220;

export const receiptName = (sale: PosSale) =>
  sale.offlineNo ? sale.offlineNo : `${sale.receiptYear}/${sale.receiptNo}`;

interface InvoiceData {
  sale: PosSale;
  customer: string;
  shop: ShopContact | null;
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
    <div data-part="header" className="pb-4">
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
    <div
      data-part="head"
      className={`${COLUMNS} rounded-t-lg bg-brand py-1.5 text-sm font-bold text-white`}
    >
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
      <div data-part="row" className="border-b border-stone bg-blush px-3 py-1 text-sm font-bold">
        {row.label}
      </div>
    );
  }
  return (
    <div data-part="row" className={`${COLUMNS} items-center border-b border-stone py-1.5 text-sm`}>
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
  // As on the till's paper: what really passed hands for an exchange, both halves together.
  const settled = back
    ? sale.payments.reduce((sum, p) => sum + BigInt(p.amount), 0n) -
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
    <div data-part="totals" className="flex justify-end pt-3">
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
            {settled !== 0n &&
              line(
                settled < 0n ? 'رجع للزبون نقداً' : 'دفع الزبون نقداً',
                formatMoney((settled < 0n ? -settled : settled).toString(), 'SYP'),
              )}
          </>
        )}
        {!back &&
          sale.payments.map((p) =>
            line(
              `${refund ? 'رجع' : 'مدفوع'} — ${payWayName(p)}`,
              formatMoney(p.amount.replace('-', ''), p.currency),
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

function Footer({ shop, page, pages }: { shop: ShopContact | null; page: number; pages: number }) {
  // A number keeps its own direction: in an Arabic line its groups would swap places.
  const number = (label: string, n: string) => (
    <>
      {label}: <span dir="ltr">{n}</span>
    </>
  );
  const contacts = [
    shop?.address,
    shop?.phone && number('هاتف', shop.phone),
    shop?.whatsapp && number('واتساب', `+${shop.whatsapp}`),
  ].filter(Boolean);
  return (
    <div data-part="footer" className="border-t-2 border-brand pt-3 text-center">
      <div className="font-bold">شكراً لثقتكم بنا</div>
      <div className="text-sm text-brand">أصالة الآباء بأيدي الأبناء</div>
      {contacts.length > 0 && (
        <div className="mt-1 text-xs text-ink-muted">
          {contacts.map((c, i) => (
            <span key={i}>
              {i > 0 && ' · '}
              <bdi>{c}</bdi>
            </span>
          ))}
        </div>
      )}
      {pages > 1 && (
        <div data-part="number" className="tabular pt-1 text-xs text-ink-muted">
          صفحة {page} من {pages}
        </div>
      )}
    </div>
  );
}

const PADDING = 'px-10 pt-5 pb-5';

function Page({
  data,
  rows,
  page,
  pages,
}: {
  data: InvoiceData;
  rows: RowData[];
  page: number;
  pages: number;
}) {
  return (
    <div dir="rtl" className="bg-white text-ink" style={{ width: '148mm', height: '210mm' }}>
      <div className="flex h-full flex-col">
        <div className="h-2.5 shrink-0 bg-brand" />
        <div className={`flex flex-1 flex-col ${PADDING}`}>
          {page === 1 ? <Header {...data} /> : <NextHeader sale={data.sale} />}
          {rows.length > 0 && (
            <div>
              <TableHead />
              {rows.map((r, i) => (
                <TableRow key={i} row={r} />
              ))}
            </div>
          )}
          {page === pages && <Totals {...data} />}
          <div className="mt-auto">
            <Footer shop={data.shop} page={page} pages={pages} />
          </div>
        </div>
      </div>
    </div>
  );
}

function NextHeader({ sale }: { sale: PosSale }) {
  return (
    <div data-part="next" className="flex items-center justify-between pb-4">
      <img src="/logo-mark.svg" alt="" className="h-12" />
      <div className="tabular font-bold">
        تابع فاتورة <span dir="ltr">{receiptName(sale)}</span>
      </div>
    </div>
  );
}

/** Which rows go on which page: measured, for a piece's name may take one line or three. */
export function paginate(
  heights: number[],
  room: { first: number; next: number },
  totals: number,
): number[][] {
  const pages: number[][] = [[]];
  let left = room.first;
  heights.forEach((h, i) => {
    if (h > left && pages.at(-1)!.length > 0) {
      pages.push([]);
      left = room.next;
    }
    pages.at(-1)!.push(i);
    left -= h;
  });
  if (totals > left) {
    // The totals never stand alone: the last piece goes with them.
    const last = pages.at(-1)!;
    pages.push(last.length > 1 ? [last.pop()!] : []);
  }
  return pages;
}

async function measured(data: InvoiceData, rows: RowData[]) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:148mm';
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <div dir="rtl">
          <div className={PADDING} data-part="frame">
            <Header {...data} />
            <NextHeader sale={data.sale} />
            <TableHead />
            {rows.map((r, i) => (
              <TableRow key={i} row={r} />
            ))}
            <Totals {...data} />
            <Footer shop={data.shop} page={2} pages={2} />
          </div>
          <div data-part="page" style={{ height: '210mm' }} />
        </div>,
      ),
    );
    await document.fonts.ready;
    const of = (part: string) =>
      [...host.querySelectorAll<HTMLElement>(`[data-part="${part}"]`)].map(
        (n) => n.getBoundingClientRect().height,
      );
    const frame = getComputedStyle(host.querySelector('[data-part="frame"]')!);
    // The red band on top, the paddings, the table's head, the footer, and a little air.
    const room =
      of('page')[0]! -
      parseFloat(frame.paddingTop) -
      parseFloat(frame.paddingBottom) -
      of('head')[0]! -
      of('footer')[0]! -
      12;
    const rowsHeight = of('row').reduce((n, h) => n + h, 0);
    // On one page there is no page number to leave room for.
    const alone = room - of('header')[0]! + of('number')[0]!;
    if (rowsHeight + of('totals')[0]! <= alone) return [rows.map((_, i) => i)];
    return paginate(
      of('row'),
      { first: room - of('header')[0]!, next: room - of('next')[0]! },
      of('totals')[0]!,
    );
  } finally {
    root.unmount();
    host.remove();
  }
}

/** The invoice as a file, and its first page to look at before sending. */
export async function invoicePdf(data: InvoiceData): Promise<{ file: File; preview: string }> {
  const rows = rowsOf(data.sale);
  const split = await measured(data, rows);
  const canvases: HTMLCanvasElement[] = [];
  for (const [i, on] of split.entries()) {
    canvases.push(
      await captureElement(
        <Page data={data} rows={on.map((r) => rows[r]!)} page={i + 1} pages={split.length} />,
        SIZE.widthMm,
        DPI,
        SIZE.heightMm,
      ),
    );
  }
  const title = `فاتورة الثوب العربي ${receiptName(data.sale).replace('/', '-')}`;
  const blob = await pdfOf(canvases, SIZE, title);
  return {
    file: new File([blob], `${title}.pdf`, { type: 'application/pdf' }),
    preview: canvases[0]!.toDataURL('image/jpeg', 0.8),
  };
}

function save(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** إرسال الفاتورة: the file is made as soon as this opens, so one press sends it. */
export function SendInvoice({ sale, onClose }: { sale: PosSale; onClose: () => void }) {
  const { data: shop, isLoading } = useQuery({
    queryKey: ['shop-contact'],
    queryFn: api.shopContact,
    retry: false,
  });
  const { data: customers } = useQuery({
    ...partiesQuery('CUSTOMER'),
    enabled: Boolean(sale.party),
    retry: false,
  });
  const known = sale.party && customers?.find((c) => c.id === sale.party!.id)?.phone;
  const [name, setName] = useState(sale.party?.nameAr ?? sale.member?.nameAr ?? '');
  const [typed, setPhone] = useState<string | null>(null);
  const phone = typed ?? known ?? '';
  const [made, setMade] = useState<{ file: File; preview: string } | null>(null);
  const [error, setError] = useState<ReactNode>(null);

  useEffect(() => {
    if (isLoading) return;
    let stale = false;
    setMade(null);
    // Not at every letter of the name.
    const t = setTimeout(() => {
      invoicePdf({ sale, customer: name.trim(), shop: shop ?? null })
        .then((m) => !stale && setMade(m))
        .catch(() => !stale && setError('ما زبط تجهيز الملف. سكّر النافذة وجرّب مرة تانية'));
    }, 400);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [sale, name, shop, isLoading]);

  const digits = phone.replace(/\D/g, '');
  const message = `مرحباً${name.trim() ? ` ${name.trim()}` : ''}، مرفق فاتورتك رقم ${receiptName(sale)} من الثوب العربي. شكراً لثقتك بنا.`;
  const canShare = Boolean(made && navigator.canShare?.({ files: [made.file] }));
  const share = async () => {
    try {
      await navigator.share({ files: [made!.file], text: message });
    } catch (e) {
      // Closed without choosing where to send: nothing to say.
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(errorText(e));
    }
  };

  return (
    <Sheet title="فاتورة PDF للزبون">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex min-h-72 items-center justify-center rounded-xl bg-surface p-3">
          {made ? (
            <img src={made.preview} alt="شكل الفاتورة" className="max-h-96 rounded shadow" />
          ) : (
            <span className="text-ink-muted">{error ? '' : 'عم تتجهّز…'}</span>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <Field label="اسم الزبون (اختياري)">
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="رقم الواتساب (اختياري)">
            <Input
              dir="ltr"
              inputMode="tel"
              value={phone}
              placeholder="0933 123 456"
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          {canShare && (
            <Button size="lg" onClick={() => void share()}>
              📤 إرسال
            </Button>
          )}
          <Button
            size="lg"
            variant={canShare ? 'secondary' : 'primary'}
            disabled={!made}
            onClick={() => {
              save(made!.file);
            }}
          >
            ⬇ نزّل الملف
          </Button>
          <Button
            size="lg"
            variant="secondary"
            disabled={!made || digits.length < 9}
            onClick={() => {
              save(made!.file);
              window.open(
                `${whatsappLink(phone)}?text=${encodeURIComponent(message)}`,
                '_blank',
                'noopener',
              );
            }}
          >
            نزّل وافتح محادثته بالواتساب
          </Button>
          <p className="text-sm text-ink-muted">
            الواتساب ما بيسمح للسيستم يرفق الملف لحاله: بعد ما تنفتح المحادثة، اسحب الملف من
            التنزيلات وحطه فيها.
          </p>
          {error && <Alert>{error}</Alert>}
        </div>
      </div>
      <Button variant="ghost" onClick={onClose}>
        إغلاق
      </Button>
    </Sheet>
  );
}
