import {
  Alert,
  Button,
  Card,
  Code,
  EmptyState,
  Field,
  Input,
  NextStep,
  PageTitle,
  Select,
} from '@althobe/ui/components';
import { useQueries, useQuery } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { toSVG } from 'bwip-js/browser';
import { memo, useEffect, useMemo, useState } from 'react';
import type { Variant } from '../api';
import { PAGES } from '../help';
import { categoriesQuery, productsQuery, variantsQuery } from '../queries';
import { captureElement, png, printWithAgent } from '../print';
import { agentErrorText } from '../print-agent';
import { markLabelsPrinted } from '../setup';
import { categoryPath, categoryTree } from './Categories';

const route = getRouteApi('/app/labels');

// docs/barcode.md → label specification. Printed from the browser so any printer driver works:
// a thermal label printer (one label per page, size chosen to match the roll) or ordinary A4
// sticker sheets (3 × 8 = 24 labels of 70 × 37 mm). Price is never on the label.

interface Size {
  w: number;
  h: number;
}

// Common thermal rolls for 2–3" printers such as the Xprinter XP-365B (width × height, mm).
const THERMAL_PRESETS: Size[] = [
  { w: 40, h: 30 },
  { w: 50, h: 25 },
  { w: 50, h: 30 },
  { w: 58, h: 40 },
  { w: 60, h: 40 },
];
const A4_LABEL: Size = { w: 70, h: 37.125 };
const STORAGE_KEY = 'althobe.labels.v1';

type Format = 'thermal' | 'a4';

interface Settings {
  format: Format;
  thermal: Size;
  border: boolean;
}

const DEFAULTS: Settings = { format: 'thermal', thermal: { w: 50, h: 30 }, border: false };

/** Remembered per computer: the printer and its roll do not change between visits. */
function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

function saveSettings(settings: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage unavailable (private window): settings simply are not remembered.
  }
}

const sizeKey = (s: Size) => `${s.w}x${s.h}`;
const validMm = (n: number) => Number.isFinite(n) && n >= 15 && n <= 120;

export function LabelsPage() {
  const { categoryId, productIds } = route.useSearch();
  const navigate = useNavigate();
  const { data: categories = [] } = useQuery(categoriesQuery);
  const { data: allProducts = [] } = useQuery(productsQuery());
  const products = allProducts.filter((p) => p.category.id === categoryId);
  // The chosen products, from any categories; none chosen = every product of the category.
  const selected = new Set(productIds ? productIds.split(',') : products.map((p) => p.id));
  const chosen = allProducts.filter((p) => selected.has(p.id));
  // Sizes load per category (one request each), then keep only the chosen products'.
  const variantQueries = useQueries({
    queries: [...new Set(chosen.map((p) => p.category.id))].map((id) =>
      variantsQuery({ categoryId: id }),
    ),
  });
  const order = new Map(chosen.map((p, i) => [p.id, i]));
  const variants = variantQueries
    .flatMap((q) => q.data ?? [])
    .filter((v) => selected.has(v.product.id))
    .sort((a, b) => (order.get(a.product.id) ?? 0) - (order.get(b.product.id) ?? 0));
  const loadingVariants = variantQueries.some((q) => q.isLoading);
  const select = (ids: string[]) =>
    void navigate({
      to: '/labels',
      search: { categoryId, productIds: ids.length ? ids.join(',') : undefined },
      replace: true,
    });
  const toggle = (id: string) =>
    select(selected.has(id) ? [...selected].filter((x) => x !== id) : [...selected, id]);
  const [allCopies, setAllCopies] = useState('1');
  const [copies, setCopies] = useState<Record<string, number>>({});
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [customW, setCustomW] = useState(String(settings.thermal.w));
  const [customH, setCustomH] = useState(String(settings.thermal.h));

  useEffect(() => saveSettings(settings), [settings]);
  const update = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }));

  const isPreset = THERMAL_PRESETS.some((p) => sizeKey(p) === sizeKey(settings.thermal));
  const labelSize = settings.format === 'thermal' ? settings.thermal : A4_LABEL;
  const perPage = settings.format === 'thermal' ? 1 : 24;

  const labels = useMemo(
    () => variants.flatMap((v) => Array.from({ length: copies[v.id] ?? 1 }, () => v)),
    [variants, copies],
  );
  const pages = chunk(labels, perPage);
  const [printing, setPrinting] = useState(false);
  const [printMsg, setPrintMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const pageRule =
    settings.format === 'thermal' ? `${settings.thermal.w}mm ${settings.thermal.h}mm` : 'A4';

  const applyCustom = () => {
    const w = Number(customW);
    const h = Number(customH);
    if (validMm(w) && validMm(h)) update({ thermal: { w, h } });
  };

  /**
   * Thermal labels go to the XP-365B through the print agent, each drawn once at 203 dpi however
   * many copies; A4 sheets, or a PC without the agent, use the browser's print.
   */
  const print = async () => {
    markLabelsPrinted();
    setPrintMsg(null);
    if (settings.format !== 'thermal') {
      window.print();
      return;
    }
    setPrinting(true);
    try {
      const done = await printWithAgent('labels', async () => {
        const drawn = new Map<string, string>();
        for (const v of labels) {
          if (!drawn.has(v.id)) {
            const canvas = await captureElement(
              <Label variant={v} size={labelSize} border={settings.border} />,
              labelSize.w,
              203,
              labelSize.h,
            );
            drawn.set(v.id, png(canvas));
          }
        }
        return {
          pages: labels.map((v) => drawn.get(v.id)!),
          widthMm: labelSize.w,
          heightMm: labelSize.h,
        };
      });
      if (done) setPrintMsg({ ok: true, text: `انبعت ${labels.length} ملصق للطابعة` });
      else window.print();
    } catch (e) {
      setPrintMsg({ ok: false, text: agentErrorText(e) });
    } finally {
      setPrinting(false);
    }
  };

  return (
    <>
      <div className="print:hidden">
        <PageTitle
          intro={PAGES.labels}
          actions={
            <Button onClick={() => void print()} disabled={labels.length === 0 || printing}>
              {printing ? 'عم يطبع…' : `طباعة ${labels.length} ملصق`}
            </Button>
          }
        >
          طباعة الملصقات
        </PageTitle>
        {printMsg && (
          <div className="mb-4">
            <Alert tone={printMsg.ok ? 'ok' : 'bad'}>{printMsg.text}</Alert>
          </div>
        )}

        <Card className="grid gap-3 md:grid-cols-2">
          <Field label="التصنيف">
            <Select
              value={categoryId ?? ''}
              onChange={(e) =>
                void navigate({
                  to: '/labels',
                  search: {
                    categoryId: e.target.value || undefined,
                    // Products already chosen stay chosen; with none, the whole category is.
                    productIds,
                  },
                })
              }
            >
              <option value="">اختر تصنيفاً…</option>
              {categoryTree(categories).map(({ category: c }) => (
                <option key={c.id} value={c.id}>
                  {categoryPath(categories, c.id)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="نوع الورق">
            <Select
              value={settings.format}
              onChange={(e) => update({ format: e.target.value as Format })}
            >
              <option value="thermal">طابعة ملصقات حرارية (رول)</option>
              <option value="a4">ورق A4 لاصق — 24 ملصق (70×37 مم)</option>
            </Select>
          </Field>

          {settings.format === 'thermal' && (
            <>
              <Field label="مقاس الملصق (العرض × الارتفاع)" hint="يجب أن يطابق مقاس ملصقات الرول">
                <Select
                  value={isPreset ? sizeKey(settings.thermal) : 'custom'}
                  onChange={(e) => {
                    const preset = THERMAL_PRESETS.find((p) => sizeKey(p) === e.target.value);
                    if (preset) {
                      update({ thermal: preset });
                      setCustomW(String(preset.w));
                      setCustomH(String(preset.h));
                    }
                  }}
                >
                  {THERMAL_PRESETS.map((p) => (
                    <option key={sizeKey(p)} value={sizeKey(p)}>
                      {p.w} × {p.h} مم
                    </option>
                  ))}
                  <option value="custom">مقاس آخر…</option>
                </Select>
              </Field>
              <div className="flex items-end gap-2">
                <div className="w-24">
                  <Field label="العرض (مم)">
                    <Input
                      type="number"
                      dir="ltr"
                      value={customW}
                      onChange={(e) => setCustomW(e.target.value)}
                      onBlur={applyCustom}
                    />
                  </Field>
                </div>
                <div className="w-24">
                  <Field label="الارتفاع (مم)">
                    <Input
                      type="number"
                      dir="ltr"
                      value={customH}
                      onChange={(e) => setCustomH(e.target.value)}
                      onBlur={applyCustom}
                    />
                  </Field>
                </div>
                <Button variant="secondary" onClick={applyCustom}>
                  تطبيق
                </Button>
              </div>
            </>
          )}

          <label className="flex items-center gap-2 text-sm md:col-span-2">
            <input
              type="checkbox"
              checked={settings.border}
              onChange={(e) => update({ border: e.target.checked })}
            />
            طباعة إطار للتجربة — لمعرفة أين تقع حدود الملصق عند ضبط الطابعة
          </label>
        </Card>

        {categoryId && products.length > 0 && (
          <Card className="mt-4">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 className="font-bold">منتجات {categoryPath(categories, categoryId)}</h2>
              <Button
                variant="ghost"
                onClick={() => select([...new Set([...selected, ...products.map((p) => p.id)])])}
              >
                تحديد الكل
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  const here = new Set(products.map((p) => p.id));
                  const rest = [...selected].filter((id) => !here.has(id));
                  // Nothing left would mean "the whole category" again: keep one marker.
                  select(rest.length ? rest : ['none']);
                }}
              >
                إلغاء الكل
              </Button>
            </div>
            <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {products.map((p) => (
                <label
                  key={p.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg p-2 hover:bg-surface"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(p.id)}
                    onChange={() => toggle(p.id)}
                  />
                  <span>
                    {p.title || p.category.nameAr}{' '}
                    <span className="text-sm text-ink-muted">({p.variantCount} مقاس)</span>
                  </span>
                </label>
              ))}
            </div>
          </Card>
        )}

        {chosen.length > 0 && (
          <Card className="mt-4">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 className="font-bold">
                المختار للطباعة: {chosen.length} منتج · {variants.length} مقاس
              </h2>
              <Button variant="ghost" onClick={() => select(['none'])}>
                مسح الاختيار
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {chosen.map((p) => (
                <span
                  key={p.id}
                  className="flex items-center gap-1 rounded-full bg-blush px-3 py-1 text-sm"
                >
                  {p.category.nameAr} · {p.title || p.code}
                  <button
                    type="button"
                    aria-label="إزالة"
                    className="text-ink-muted hover:text-bad"
                    onClick={() => toggle(p.id)}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
            <p className="mt-2 text-sm text-ink-muted">
              لإضافة منتجات من تصنيف آخر، اختر التصنيف من الأعلى وحدد منتجاته — يبقى ما اخترته هنا.
            </p>
          </Card>
        )}

        {variants.length > 0 && (
          <Card className="mt-4 overflow-x-auto p-0">
            <div className="flex flex-wrap items-end gap-2 p-3">
              <div className="w-28">
                <Field label="نسخ لكل مقاس">
                  <Input
                    type="number"
                    min={0}
                    max={500}
                    dir="ltr"
                    value={allCopies}
                    onChange={(e) => setAllCopies(e.target.value)}
                  />
                </Field>
              </div>
              <Button
                variant="secondary"
                onClick={() => {
                  const n = Math.max(0, Math.min(500, Number(allCopies) || 0));
                  setCopies(Object.fromEntries(variants.map((v) => [v.id, n])));
                }}
              >
                تطبيق على الكل
              </Button>
            </div>
            <table className="w-full">
              <thead className="bg-blush text-sm text-ink-muted">
                <tr>
                  <th className="p-3 text-start">الصنف</th>
                  <th className="p-3 text-start">الباركود</th>
                  <th className="w-32 p-3 text-start">عدد النسخ</th>
                </tr>
              </thead>
              <tbody>
                {variants.map((v) => (
                  <tr key={v.id} className="border-t border-stone">
                    <td className="p-3">{v.title}</td>
                    <td className="p-3">
                      <Code>{v.barcode}</Code>
                    </td>
                    <td className="p-2">
                      <Input
                        type="number"
                        min={0}
                        max={500}
                        dir="ltr"
                        value={copies[v.id] ?? 1}
                        onChange={(e) =>
                          setCopies((c) => ({
                            ...c,
                            [v.id]: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                          }))
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}

        {chosen.length === 0 && !loadingVariants && (
          <div className="mt-4">
            <EmptyState title="اختر ما تريد طباعته">
              اختر تصنيفاً من الأعلى، ثم حدد منتجاً أو أكثر — ويمكنك إضافة منتجات من تصنيفات أخرى.
              ثم حدد عدد النسخ لكل مقاس (عدد القطع الموجودة منه) واضغط «طباعة». في نافذة الطباعة
              اختر المقياس 100% وبدون هوامش.
            </EmptyState>
          </div>
        )}

        {labels.length > 0 && (
          <>
            <h2 className="mb-2 mt-6 font-bold">
              معاينة بالمقاس الحقيقي ({labelSize.w} × {labelSize.h} مم)
            </h2>
            <div className="flex flex-wrap gap-3">
              {labels.slice(0, 6).map((v, i) => (
                <div key={i} className="outline outline-1 outline-dashed outline-mauve">
                  <Label variant={v} size={labelSize} border={false} />
                </div>
              ))}
            </div>
            <NextStep
              action={
                <Link
                  to="/stock"
                  className="rounded-lg bg-brand px-4 py-2 font-semibold text-white hover:bg-brand-dark"
                >
                  عمل المخزون ←
                </Link>
              }
            >
              بعد لصق الملصقات، أدخل القطع للمخزون بالمسح: «جرد افتتاحي» أول مرة، أو «استلام»
              للبضاعة الجديدة — من الرئيسية.
            </NextStep>
          </>
        )}
      </div>

      {/* Print output only. The @page rule sets the paper to exactly one label (or A4). */}
      <style>{`@media print { @page { size: ${pageRule}; margin: 0; } html, body { margin: 0; padding: 0; background: #fff; } }`}</style>
      {/* LTR so every label sits in the top-left corner of the paper, where the printer starts,
          even if the driver's paper is larger than the label. The label content stays RTL. */}
      <div className="hidden print:block" dir="ltr">
        {pages.map((page, i) => (
          <div
            key={i}
            className={settings.format === 'a4' ? 'grid grid-cols-3' : ''}
            style={{
              // No break after the last label: that would feed one blank label.
              breakAfter: i < pages.length - 1 ? 'page' : 'auto',
              overflow: 'hidden',
              ...(settings.format === 'a4'
                ? { width: '210mm', height: '297mm', gridTemplateRows: 'repeat(8, 37.125mm)' }
                : { width: `${labelSize.w}mm`, height: `${labelSize.h}mm` }),
            }}
          >
            {page.map((v, j) => (
              <Label key={j} variant={v} size={labelSize} border={settings.border} />
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

/**
 * One label, laid out in millimetres so it prints at exactly the chosen size. Everything scales
 * with the label (50 × 30 mm is the reference). The size is the largest text: it is what store
 * staff look for first; the other options (cut, buttons, fabric, colour, …) are listed under the
 * product name.
 */
const Label = memo(function Label({
  variant,
  size,
  border,
}: {
  variant: Variant;
  size: Size;
  border: boolean;
}) {
  const k = Math.min(size.h / 30, size.w / 50) || 1;
  const details = variant.options
    .filter((o) => o.groupKey !== 'SIZE')
    .map((o) => o.value)
    .join(' · ');
  const mm = (n: number) => `${(n * k).toFixed(2)}mm`;
  const svg = useMemo(
    () =>
      toSVG({
        bcid: 'ean13',
        text: variant.barcode,
        height: 10,
        scale: 1,
      })
        // Stretch only vertically: the width is set exactly below, in whole printer dots.
        .replace('<svg ', '<svg preserveAspectRatio="none" shape-rendering="crispEdges" '),
    [variant.barcode],
  );
  const bars = barWidthMm(size.w - 2 * 1.5 * k);

  return (
    <div
      dir="rtl"
      className="flex flex-col overflow-hidden bg-white text-black"
      style={{
        width: `${size.w}mm`,
        height: `${size.h}mm`,
        padding: mm(1.5),
        boxSizing: 'border-box',
        ...(border ? { outline: '0.2mm solid black', outlineOffset: '-0.2mm' } : {}),
      }}
    >
      <div className="flex shrink-0 items-center justify-between gap-1 leading-none">
        <div className="min-w-0 flex-1 truncate text-start font-bold" style={{ fontSize: mm(3) }}>
          {variant.product.nameAr}
        </div>
        <div className="shrink-0 text-center font-bold leading-none" style={{ fontSize: mm(5.2) }}>
          {variant.size}
        </div>
      </div>
      {/* Every option but the size, across the full width. The text shrinks with its length so
          a long design (cut · buttons · zip · fabric · colour …) is printed whole, never cut. */}
      <div
        className="line-clamp-3 shrink-0 font-semibold"
        style={{ fontSize: mm(detailsFont(details, size.w / k - 3)), lineHeight: 1.15 }}
      >
        {details}
      </div>
      {/* Safe: bwip-js builds this SVG locally from a validated 13-digit barcode; no user HTML. */}
      <div className="flex min-h-0 w-full flex-1 justify-center" style={{ marginTop: mm(0.8) }}>
        <div
          className="h-full [&>svg]:h-full [&>svg]:w-full"
          style={{ width: `${bars}mm` }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
      {/* The digits as text, larger and sharper than bwip-js's built-in ones. */}
      <div
        dir="ltr"
        className="shrink-0 text-center font-bold leading-none"
        style={{ fontSize: mm(2.9), letterSpacing: mm(0.25), marginTop: mm(0.4) }}
      >
        {variant.barcode}
      </div>
      <div
        dir="ltr"
        className="shrink-0 text-center font-mono leading-none"
        style={{ fontSize: mm(1.9), marginTop: mm(0.3) }}
      >
        {variant.sku}
      </div>
    </div>
  );
});

// Label printers such as the XP-365B print at 203 dpi: 8 dots per mm. A bar that is not a whole
// number of dots is rounded differently each time and the scanner cannot read it, so every
// module (the thinnest bar) is exactly 2–4 dots wide. EAN-13 is 95 modules plus quiet zones
// (11 left, 7 right) that must stay white.
const DOTS_PER_MM = 8;
const EAN13_MODULES = 96; // bwip-js draws 95 modules on a 96-unit canvas
const QUIET_MODULES = 18;

/** Width of the bars in mm: the widest whole-dot module that fits with its quiet zones. */
function barWidthMm(availableMm: number): number {
  const dots = Math.floor((availableMm * DOTS_PER_MM) / (EAN13_MODULES + QUIET_MODULES));
  return (EAN13_MODULES * Math.min(4, Math.max(2, dots))) / DOTS_PER_MM;
}

/**
 * Font size (reference mm) for the options line: as large as possible up to 2.4, small enough
 * that the whole text fits in three lines of `widthMm`. An Arabic letter averages about half
 * its font size wide; 0.85 leaves room for words that do not break evenly.
 */
function detailsFont(text: string, widthMm: number): number {
  const fits = (0.85 * 3 * widthMm) / (Math.max(1, text.length) * 0.5);
  return Math.min(2.4, Math.max(1.6, fits));
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
