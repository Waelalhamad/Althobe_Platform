import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { ShopContact } from './api';
import { pdfOf } from './pdf';
import { captureElement } from './print';

// A branded document to send, on as many pages as it needs (ADR-039, ADR-040): the red band, a
// header, a table that carries its head to every page, what closes it, and the shop's contacts.

/** Above 203 dpi: at a thermal printer's dots a page is drawn in black and white (print.ts). */
const DPI = 220;

export interface DocumentParts {
  /** Without «.pdf»: the file's name, and what a reader shows on top. */
  title: string;
  size: { widthMm: number; heightMm: number };
  header: ReactNode;
  /** The smaller one, from the second page on. */
  nextHeader: ReactNode;
  tableHead: ReactNode;
  rows: ReactNode[];
  /** After the last row; never alone on a page. */
  closing: ReactNode;
  shop: ShopContact | null;
}

export const A5 = { widthMm: 148, heightMm: 210 };
export const A4 = { widthMm: 210, heightMm: 297 };

const PADDING = 'px-10 pt-5 pb-5';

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
    <div className="border-t-2 border-brand pt-3 text-center">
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

function Page({
  doc,
  on,
  page,
  pages,
}: {
  doc: DocumentParts;
  on: number[];
  page: number;
  pages: number;
}) {
  return (
    <div
      dir="rtl"
      className="bg-white text-ink"
      style={{ width: `${doc.size.widthMm}mm`, height: `${doc.size.heightMm}mm` }}
    >
      <div className="flex h-full flex-col">
        <div className="h-2.5 shrink-0 bg-brand" />
        <div className={`flex flex-1 flex-col ${PADDING}`}>
          {page === 1 ? doc.header : doc.nextHeader}
          {on.length > 0 && (
            <div>
              {doc.tableHead}
              {on.map((i) => (
                <div key={i}>{doc.rows[i]}</div>
              ))}
            </div>
          )}
          {page === pages && doc.closing}
          <div className="mt-auto">
            <Footer shop={doc.shop} page={page} pages={pages} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Which rows go on which page: measured, for a piece's name may take one line or three. */
function paginate(
  heights: number[],
  room: { first: number; next: number },
  closing: number,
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
  if (closing > left) {
    // What closes it never stands alone: the last row goes with it.
    const last = pages.at(-1)!;
    pages.push(last.length > 1 ? [last.pop()!] : []);
  }
  return pages;
}

async function measured(doc: DocumentParts): Promise<number[][]> {
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${doc.size.widthMm}mm`;
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <div dir="rtl">
          <div className={PADDING} data-part="frame">
            <div data-part="header">{doc.header}</div>
            <div data-part="next">{doc.nextHeader}</div>
            <div data-part="head">{doc.tableHead}</div>
            {doc.rows.map((r, i) => (
              <div key={i} data-part="row">
                {r}
              </div>
            ))}
            <div data-part="closing">{doc.closing}</div>
            <div data-part="footer">
              <Footer shop={doc.shop} page={2} pages={2} />
            </div>
          </div>
          <div data-part="page" style={{ height: `${doc.size.heightMm}mm` }} />
        </div>,
      ),
    );
    await document.fonts.ready;
    const of = (part: string) =>
      [...host.querySelectorAll<HTMLElement>(`[data-part="${part}"]`)].map(
        (n) => n.getBoundingClientRect().height,
      );
    const frame = getComputedStyle(host.querySelector('[data-part="frame"]')!);
    // The red band on top, the paddings, the table's head and the footer.
    const room =
      of('page')[0]! -
      parseFloat(frame.paddingTop) -
      parseFloat(frame.paddingBottom) -
      of('head')[0]! -
      of('footer')[0]! -
      12;
    const heights = of('row');
    const closing = of('closing')[0]!;
    // On one page there is no page number to leave room for.
    const alone = room - of('header')[0]! + of('number')[0]!;
    if (heights.reduce((n, h) => n + h, 0) + closing <= alone) return [heights.map((_, i) => i)];
    return paginate(
      heights,
      { first: room - of('header')[0]!, next: room - of('next')[0]! },
      closing,
    );
  } finally {
    root.unmount();
    host.remove();
  }
}

export interface MadePdf {
  file: File;
  /** The first page, to look at before sending. */
  preview: string;
}

export async function documentPdf(doc: DocumentParts): Promise<MadePdf> {
  const split = await measured(doc);
  const canvases: HTMLCanvasElement[] = [];
  for (const [i, on] of split.entries()) {
    canvases.push(
      await captureElement(
        <Page doc={doc} on={on} page={i + 1} pages={split.length} />,
        doc.size.widthMm,
        DPI,
        doc.size.heightMm,
      ),
    );
  }
  const blob = await pdfOf(canvases, doc.size, doc.title);
  return {
    file: new File([blob], `${doc.title}.pdf`, { type: 'application/pdf' }),
    preview: canvases[0]!.toDataURL('image/jpeg', 0.8),
  };
}
