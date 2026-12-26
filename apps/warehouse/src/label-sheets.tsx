import { useEffect, useState, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { captureElement, png, printWithAgent } from './print';

// What every label page shares (docs/barcode.md): the roll or sheet chosen on this computer, and
// putting labels on paper. The barcode label and the price label are the same size on one roll.

export interface Size {
  w: number;
  h: number;
}

// Common thermal rolls for 2–3" printers such as the Xprinter XP-365B (width × height, mm).
export const THERMAL_PRESETS: Size[] = [
  { w: 40, h: 30 },
  { w: 50, h: 25 },
  { w: 50, h: 30 },
  { w: 58, h: 40 },
  { w: 60, h: 40 },
];
const A4_LABEL: Size = { w: 70, h: 37.125 };
const STORAGE_KEY = 'althobe.labels.v1';

export type Format = 'thermal' | 'a4';

export interface Settings {
  format: Format;
  thermal: Size;
  border: boolean;
}

const DEFAULTS: Settings = { format: 'thermal', thermal: { w: 50, h: 30 }, border: false };

/** Remembered per computer: the printer and its roll do not change between visits. */
export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export function saveSettings(settings: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage unavailable (private window): settings simply are not remembered.
  }
}

export const sizeKey = (s: Size) => `${s.w}x${s.h}`;
export const validMm = (n: number) => Number.isFinite(n) && n >= 15 && n <= 120;
export const labelSizeOf = (s: Settings) => (s.format === 'thermal' ? s.thermal : A4_LABEL);

/**
 * Labels through the print agent, one per page, each different one drawn once at 203 dpi however
 * many copies. False when this PC has no agent: the caller falls back to the browser's print.
 */
export async function sendLabels<T extends { id: string }>(
  items: T[],
  size: Size,
  render: (item: T) => ReactElement,
) {
  return printWithAgent('labels', async () => {
    const drawn = new Map<string, string>();
    for (const item of items) {
      if (!drawn.has(item.id)) {
        drawn.set(item.id, png(await captureElement(render(item), size.w, 203, size.h)));
      }
    }
    return {
      pages: items.map((item) => drawn.get(item.id)!),
      widthMm: size.w,
      heightMm: size.h,
    };
  });
}

/**
 * What the browser prints: one label per page of the roll, or 24 to an A4 sheet. Drawn only while
 * printing: a thousand hidden barcodes froze the page on a slow laptop, each time one was changed.
 */
export function LabelSheets<T>({
  items,
  settings,
  render,
}: {
  items: T[];
  settings: Settings;
  render: (item: T) => ReactElement;
}) {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    // The browser takes the page as it is when `beforeprint` returns, so it is drawn at once.
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  const a4 = settings.format === 'a4';
  const size = labelSizeOf(settings);
  const pages = printing ? chunk(items, a4 ? 24 : 1) : [];
  const pageRule = a4 ? 'A4' : `${size.w}mm ${size.h}mm`;
  return (
    <>
      {/* The @page rule sets the paper to exactly one label (or A4). */}
      <style>{`@media print { @page { size: ${pageRule}; margin: 0; } html, body { margin: 0; padding: 0; background: #fff; } }`}</style>
      {/* LTR so every label sits in the top-left corner of the paper, where the printer starts,
          even if the driver's paper is larger than the label. The label content stays RTL. */}
      <div className="hidden print:block" dir="ltr">
        {pages.map((page, i) => (
          <div
            key={i}
            className={a4 ? 'grid grid-cols-3' : ''}
            style={{
              // No break after the last label: that would feed one blank label.
              breakAfter: i < pages.length - 1 ? 'page' : 'auto',
              overflow: 'hidden',
              ...(a4
                ? { width: '210mm', height: '297mm', gridTemplateRows: 'repeat(8, 37.125mm)' }
                : { width: `${size.w}mm`, height: `${size.h}mm` }),
            }}
          >
            {page.map((item, j) => (
              <div key={j}>{render(item)}</div>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
