import { Alert, Button, Card, Field, Input, PageTitle } from '@althobe/ui/components';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { toSVG } from 'bwip-js/browser';
import { useMemo, useRef, useState } from 'react';
import { captureNode, mmToDots, png, printWithAgent, slicePages } from '../print';
import { agentErrorText } from '../print-agent';
import type { Location, ScanSession } from '../api';
import { BRANCH, errorText } from '../format';
import { locationsQuery, meQuery, sessionQuery } from '../queries';

// بوليصة النقل: the paper that travels with goods moved between locations — inside a branch
// (a transfer, there at once) or between branches (a shipment, in transit until received). One
// 100 × 150 mm thermal label; a long list runs on to further labels with the header repeated.
// No prices (whoever carries the boxes need not know their worth) and no driver details.

const PAGE_CSS = `@media print {
  @page { size: 100mm 150mm; margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; }
}`;

/** The transfer's own number: a shipment has one; a transfer inside a branch is named by its id. */
export function waybillNumber(session: ScanSession): string {
  return session.shipment
    ? `SH-${session.shipment.number}`
    : `TR-${session.id.slice(-6).toUpperCase()}`;
}

function qrSvg(text: string) {
  return toSVG({ bcid: 'qrcode', text, scale: 1, paddingwidth: 0, paddingheight: 0 }).replace(
    '<svg ',
    '<svg shape-rendering="crispEdges" width="100%" height="100%" ',
  );
}

const place = (l: Location | undefined) =>
  l ? `${l.nameAr}${l.branch ? ` · ${BRANCH[l.branch]}` : ''}` : '—';

export function WaybillPage() {
  const { sessionId } = useParams({ from: '/app/sessions/$sessionId/waybill' });
  const { data: session, error } = useQuery(sessionQuery(sessionId));
  const { data: locations = [] } = useQuery(locationsQuery);
  const { data: me } = useQuery(meQuery);
  const [boxes, setBoxes] = useState('');
  const labelRef = useRef<HTMLDivElement>(null);
  const [printing, setPrinting] = useState(false);
  const [printMsg, setPrintMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // On the XP-480B through the print agent: the label at 203 dpi, cut into 150 mm pages. Without
  // an agent on this PC, the browser's print dialog as before.
  const print = async () => {
    setPrinting(true);
    setPrintMsg(null);
    try {
      const done = await printWithAgent('waybill', async () => {
        const canvas = await captureNode(labelRef.current!, 203, { widthMm: 100 });
        return {
          pages: slicePages(canvas, mmToDots(150, 203)).map(png),
          widthMm: 100,
          heightMm: 150,
        };
      });
      if (done) setPrintMsg({ ok: true, text: 'انبعتت البوليصة للطابعة' });
      else window.print();
    } catch (e) {
      setPrintMsg({ ok: false, text: agentErrorText(e) });
    } finally {
      setPrinting(false);
    }
  };

  if (error) return <Alert>{errorText(error)}</Alert>;
  if (!session) return <p className="text-ink-muted">جارٍ التحميل…</p>;
  if (session.kind !== 'TRANSFER' || session.status !== 'COMMITTED') {
    return <Alert>البوليصة بتنطبع لنقل بضاعة متأكَّد بس.</Alert>;
  }
  const from = locations.find((l) => l.id === session.locationId);
  const to = locations.find(
    (l) => l.id === (session.shipment?.toLocationId ?? session.toLocationId),
  );
  const boxCount = Number(boxes) > 0 ? Math.floor(Number(boxes)) : null;

  return (
    <>
      <style>{PAGE_CSS}</style>
      <div className="print:hidden">
        <PageTitle intro="بوليصة 100×150 ملم بتمشي مع البضاعة. اكتب عدد الكراتين واطبع، وبالطرف التاني بيمسحوا الـQR ليفتحوا الشحنة.">
          بوليصة {waybillNumber(session)}
        </PageTitle>
        <Card className="mb-4 flex max-w-xl flex-wrap items-end gap-3">
          <div className="w-40">
            <Field label="عدد الكراتين">
              <Input
                dir="ltr"
                inputMode="numeric"
                value={boxes}
                onChange={(e) => setBoxes(e.target.value)}
                placeholder="—"
              />
            </Field>
          </div>
          <Button size="lg" disabled={printing} onClick={() => void print()}>
            🖨 اطبع البوليصة
          </Button>
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId }}
            className="text-sm text-brand underline"
          >
            رجوع للنقل
          </Link>
        </Card>
      </div>
      {printMsg && (
        <div className="mb-4 max-w-xl print:hidden">
          <Alert tone={printMsg.ok ? 'ok' : 'bad'}>{printMsg.text}</Alert>
        </div>
      )}
      <div className="mx-auto w-[100mm] border border-stone shadow print:w-auto print:border-0 print:shadow-none">
        <div ref={labelRef}>
          <Label
            session={session}
            from={from}
            to={to}
            boxes={boxCount}
            printedBy={me?.nameAr ?? ''}
          />
        </div>
      </div>
    </>
  );
}

function Label({
  session,
  from,
  to,
  boxes,
  printedBy,
}: {
  session: ScanSession;
  from: Location | undefined;
  to: Location | undefined;
  boxes: number | null;
  printedBy: string;
}) {
  const international = Boolean(session.shipment);
  const number = waybillNumber(session);
  // A shipment opens where the other branch receives it; a transfer shows its page.
  const qr = useMemo(
    () =>
      qrSvg(
        international
          ? `${window.location.origin}/shipments`
          : `${window.location.origin}/sessions/${session.id}`,
      ),
    [international, session.id],
  );
  const lines = [...session.lines].sort((a, b) =>
    `${a.variant.product.nameAr} ${a.variant.title}`.localeCompare(
      `${b.variant.product.nameAr} ${b.variant.title}`,
      'ar',
    ),
  );
  const date = new Date(session.committedAt ?? Date.now());

  return (
    <div dir="rtl" className="bg-white p-[3mm] text-[10pt] leading-tight text-black">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th colSpan={3} className="p-0 text-start font-normal">
              <div className="mb-[2mm] flex items-start gap-[2mm] border-b-2 border-black pb-[2mm]">
                <div className="flex-1">
                  <div className="flex items-center gap-[1.5mm]">
                    <img src="/logo-mark.svg" alt="" className="size-[9mm]" />
                    <div>
                      <div className="text-[11pt] font-bold">الثوب العربي</div>
                      <div className="text-[8pt]">
                        {international ? 'بوليصة شحن دولي بين الفروع' : 'بوليصة نقل داخلي'}
                      </div>
                    </div>
                  </div>
                  <div
                    className="mt-[1.5mm] text-[16pt] font-bold"
                    dir="ltr"
                    style={{ textAlign: 'right' }}
                  >
                    {number}
                  </div>
                  <div className="text-[8pt]" dir="ltr" style={{ textAlign: 'right' }}>
                    {date.toLocaleDateString('en-GB')}{' '}
                    {date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
                <div
                  className="size-[24mm] shrink-0"
                  // bwip-js output: a trusted SVG made from our own number.
                  dangerouslySetInnerHTML={{ __html: qr }}
                />
              </div>
              <div className="mb-[2mm] grid grid-cols-2 gap-[1.5mm]">
                <div className="border border-black p-[1.5mm]">
                  <div className="text-[7.5pt]">من</div>
                  <div className="text-[11pt] font-bold">{place(from)}</div>
                </div>
                <div className="border-2 border-black p-[1.5mm]">
                  <div className="text-[7.5pt]">إلى</div>
                  <div className="text-[11pt] font-bold">{place(to)}</div>
                </div>
              </div>
              <div className="mb-[1.5mm] flex justify-between text-[9pt] font-bold">
                <span>
                  {session.totalQuantity} قطعة · {lines.length} صنف
                </span>
                <span>{boxes ? `${boxes} كرتونة` : 'كراتين: ____'}</span>
              </div>
            </th>
          </tr>
          <tr className="border-y border-black text-[8pt]">
            <th className="py-[0.8mm] text-start">الصنف</th>
            <th className="py-[0.8mm] text-center">المقاس</th>
            <th className="py-[0.8mm] text-end">العدد</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr
              key={l.variant.id}
              className="break-inside-avoid border-b border-dotted border-black"
            >
              <td className="py-[0.8mm]">
                <div className="font-bold">{l.variant.product.nameAr}</div>
                <div className="text-[7.5pt]">
                  {l.variant.options
                    .filter((o) => o.groupKey !== 'SIZE')
                    .map((o) => o.value)
                    .join(' · ')}{' '}
                  <span dir="ltr">{l.variant.barcode}</span>
                </div>
              </td>
              <td className="py-[0.8mm] text-center font-bold">{l.variant.size ?? '—'}</td>
              <td className="py-[0.8mm] text-end text-[11pt] font-bold">{l.quantity}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={3} className="p-0">
              <div className="mt-[1.5mm] flex justify-between border-t-2 border-black pt-[1mm] text-[10pt] font-bold">
                <span>المجموع</span>
                <span>{session.totalQuantity} قطعة</span>
              </div>
            </td>
          </tr>
        </tfoot>
      </table>
      {session.note && <div className="mt-[2mm] text-[8.5pt]">ملاحظة: {session.note}</div>}
      <div className="mt-[3mm] grid break-inside-avoid grid-cols-2 gap-[3mm] text-[8pt]">
        <div>
          <div>المُرسِل</div>
          <div className="mt-[7mm] border-t border-black pt-[0.5mm]">الاسم والتوقيع</div>
        </div>
        <div>
          <div>المُستلِم</div>
          <div className="mt-[7mm] border-t border-black pt-[0.5mm]">الاسم والتوقيع والتاريخ</div>
        </div>
      </div>
      <div className="mt-[2mm] text-center text-[7pt]">
        {international
          ? 'بتدخل مخزون الفرع التاني لما يمسحوا يلي وصل ويأكدوا'
          : 'انتقلت بالمخزون وقت التأكيد'}
        {printedBy && ` · طبعها ${printedBy}`}
      </div>
    </div>
  );
}
