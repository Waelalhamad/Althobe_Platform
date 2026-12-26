import {
  Alert,
  Button,
  Card,
  Chip,
  EmptyState,
  Field,
  Input,
  NextStep,
  PageTitle,
  Select,
} from '@althobe/ui/components';
import { useQueries, useQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { toSVG } from 'bwip-js/browser';
import { memo, useEffect, useMemo, useState } from 'react';
import { api, type Variant } from '../api';
import { errorText, normalizeDigits } from '../format';
import { PAGES } from '../help';
import {
  balancesQuery,
  can,
  categoriesQuery,
  meQuery,
  myLocationsQuery,
  productsQuery,
  sessionQuery,
  variantsQuery,
} from '../queries';
import {
  labelSizeOf,
  LabelSheets,
  loadSettings,
  saveSettings,
  sendLabels,
  sizeKey,
  THERMAL_PRESETS,
  validMm,
  type Format,
  type Settings,
  type Size,
} from '../label-sheets';
import { agentErrorText } from '../print-agent';
import { markLabelsPrinted } from '../setup';
import { bySize } from '../size-order';
import { useVariantFilters } from '../stock-filters';
import { categoryPath, categoryTree } from './Categories';

const route = getRouteApi('/app/labels');

// docs/barcode.md → label specification. Printed from the browser so any printer driver works:
// a thermal label printer (one label per page, size chosen to match the roll) or ordinary A4
// sticker sheets (3 × 8 = 24 labels of 70 × 37 mm). The price is never on this label: it has its own
// (pages/Pricing.tsx, ADR-028), of the same size.

/** Where the pieces to label are: a receipt, what a location holds, or products not in yet. */
type Source = 'receipt' | 'catalogue' | `at:${string}`;

/** A size to label, and how many labels it gets unless another number is typed. */
interface Row {
  variant: Variant;
  copies: number;
}

/** Labels per print job, so a big run shows its progress and loses little if the printer stops. */
const JOB = 200;

const day = new Intl.DateTimeFormat('ar-SY-u-nu-latn', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Damascus',
});

export function LabelsPage() {
  const search = route.useSearch();
  const { data: user } = useQuery(meQuery);
  const { data: myLocations = [] } = useQuery(myLocationsQuery);
  const locations = myLocations.filter((l) => l.kind !== 'TRANSIT' && l.isActive);
  const home = locations.find((l) => l.kind === 'STORE') ?? locations[0];
  const seesStock = can(user, 'inventory.view');

  const linked = search.sessionId
    ? 'receipt'
    : search.categoryId || search.productIds
      ? 'catalogue'
      : null;
  const [chosenSource, setSource] = useState<Source | null>(linked);
  const source: Source =
    chosenSource ?? (seesStock && home ? (`at:${home.id}` as const) : 'catalogue');
  const locationId = source.startsWith('at:') ? source.slice(3) : '';

  // ── What each source holds ─────────────────────────────────────────────────────────────────
  const { data: receipts = [] } = useQuery({
    queryKey: ['receipts', 'recent'],
    queryFn: api.recentReceipts,
    enabled: source === 'receipt',
  });
  const [pickedReceipt, setPickedReceipt] = useState(search.sessionId ?? '');
  const receiptId = pickedReceipt || receipts[0]?.id || '';
  const receipt = useQuery({
    ...sessionQuery(receiptId),
    enabled: source === 'receipt' && Boolean(receiptId),
  });
  const stock = useQuery({ ...balancesQuery(locationId), enabled: Boolean(locationId) });
  const { data: categories = [] } = useQuery(categoriesQuery);
  const { data: allProducts = [] } = useQuery(productsQuery());
  const [categoryId, setCategoryId] = useState(search.categoryId ?? '');
  // Ticked products stay ticked while others are looked for; none ticked = all that is shown.
  const [ticked, setTicked] = useState(
    () => new Set(search.productIds ? search.productIds.split(',') : []),
  );
  const needed = [
    ...new Set([
      ...(categoryId ? [categoryId] : []),
      ...allProducts.filter((p) => ticked.has(p.id)).map((p) => p.category.id),
    ]),
  ];
  const catalogue = useQueries({
    queries: (source === 'catalogue' ? needed : []).map((id) => variantsQuery({ categoryId: id })),
  });

  const rows: Row[] =
    source === 'receipt'
      ? (receipt.data?.received ?? [])
          .filter((r) => r.quantity > 0)
          .map((r) => ({ variant: r.variant, copies: r.quantity }))
      : source === 'catalogue'
        ? catalogue
            .flatMap((q) => q.data ?? [])
            .filter((v) => v.isActive)
            .map((variant) => ({ variant, copies: 1 }))
        : (stock.data ?? [])
            .filter((r) => r.balance.quantity > 0)
            .map((r) => ({ variant: r.variant, copies: r.balance.quantity }));
  const failed = [receipt, stock, ...catalogue].find((q) => q.isError);
  const loading = receipt.isLoading || stock.isLoading || catalogue.some((q) => q.isLoading);

  // ── Narrowing it ───────────────────────────────────────────────────────────────────────────
  const inCategory = new Set(
    allProducts.filter((p) => p.category.id === categoryId).map((p) => p.id),
  );
  const here =
    source === 'catalogue' && categoryId
      ? rows.filter((r) => inCategory.has(r.variant.product.id))
      : rows;
  const filters = useVariantFilters(here.map((r) => r.variant));
  // A whole warehouse is never what is meant: something is chosen first. A receipt is a choice.
  const chosen = source === 'receipt' || source === 'catalogue' || filters.filtering;
  const visible = chosen ? here.filter((r) => filters.matches(r.variant)) : [];
  const target = ticked.size
    ? rows.filter(
        (r) =>
          ticked.has(r.variant.product.id) && (!filters.size || r.variant.size === filters.size),
      )
    : visible;
  const products = new Map<string, Row[]>();
  for (const r of visible) {
    const id = r.variant.product.id;
    products.set(id, [...(products.get(id) ?? []), r]);
  }

  const [copies, setCopies] = useState<Record<string, number>>({});
  const copiesOf = (r: Row) => copies[r.variant.id] ?? r.copies;
  const [allCopies, setAllCopies] = useState('');
  const changeSource = (next: Source) => {
    setSource(next);
    setTicked(new Set());
    setCopies({});
    filters.clear();
  };

  // ── Paper and printing ─────────────────────────────────────────────────────────────────────
  const [settings, setSettings] = useState<Settings>(loadSettings);
  useEffect(() => saveSettings(settings), [settings]);
  const labelSize = labelSizeOf(settings);
  const labels = target.flatMap((r) => Array.from({ length: copiesOf(r) }, () => r.variant));
  const [printing, setPrinting] = useState<string | null>(null);
  const [printMsg, setPrintMsg] = useState<{ ok: boolean; text: string } | null>(null);

  /**
   * Thermal labels go to the XP-365B through the print agent; A4 sheets, or a PC without the
   * agent, use the browser's print.
   */
  const print = async () => {
    markLabelsPrinted();
    setPrintMsg(null);
    if (settings.format !== 'thermal') {
      window.print();
      return;
    }
    let sent = 0;
    try {
      while (sent < labels.length) {
        setPrinting(`${sent} من ${labels.length}`);
        const job = labels.slice(sent, sent + JOB);
        const done = await sendLabels(job, labelSize, (v) => (
          <Label variant={v} size={labelSize} border={settings.border} />
        ));
        if (!done) {
          window.print();
          return;
        }
        sent += job.length;
      }
      setPrintMsg({ ok: true, text: `انبعت ${sent} ملصق للطابعة` });
    } catch (e) {
      setPrintMsg({
        ok: false,
        text: `${agentErrorText(e)}${sent ? ` (انبعت ${sent} قبلها)` : ''}`,
      });
    } finally {
      setPrinting(null);
    }
  };

  const nameOf = (id: string) => locations.find((l) => l.id === id)?.nameAr ?? '';
  const pieces = (product: string) =>
    here.filter((r) => r.variant.product.nameAr === product).reduce((n, r) => n + r.copies, 0);

  return (
    <>
      <div className="print:hidden">
        <PageTitle
          intro={PAGES.labels}
          actions={
            <Button
              size="lg"
              onClick={() => void print()}
              disabled={labels.length === 0 || printing !== null}
            >
              {printing ? `عم يطبع… ${printing}` : `اطبع ${labels.length} ملصق`}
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

        <Card className="flex flex-col gap-4">
          <div>
            <h2 className="mb-2 font-bold">1. وين القطع يلي بدها ملصقات؟</h2>
            <div className="flex flex-wrap gap-2">
              {seesStock && (
                <>
                  <Chip selected={source === 'receipt'} onClick={() => changeSource('receipt')}>
                    📦 من استلام
                  </Chip>
                  {locations.map((l) => (
                    <Chip
                      key={l.id}
                      selected={locationId === l.id}
                      onClick={() => changeSource(`at:${l.id}`)}
                    >
                      الموجود ب{l.nameAr}
                    </Chip>
                  ))}
                </>
              )}
              <Chip selected={source === 'catalogue'} onClick={() => changeSource('catalogue')}>
                بضاعة جديدة لسا ما دخلت
              </Chip>
            </div>
          </div>

          <div>
            <h2 className="mb-2 font-bold">
              {source === 'receipt' ? '2. أي استلام؟' : '2. أي تصنيف؟'}
            </h2>
            {source === 'receipt' && (
              <div className="mb-3 max-w-2xl">
                <Select
                  value={receiptId}
                  onChange={(e) => {
                    setPickedReceipt(e.target.value);
                    setTicked(new Set());
                    setCopies({});
                    filters.clear();
                  }}
                  aria-label="أي استلام"
                >
                  {receipts.length === 0 && <option value="">ما في استلامات</option>}
                  {receiptId && !receipts.some((r) => r.id === receiptId) && (
                    <option value={receiptId}>الاستلام المختار</option>
                  )}
                  {receipts.map((r) => (
                    <option key={r.id} value={r.id}>
                      {day.format(new Date(r.committedAt))} · {nameOf(r.locationId)} · {r.pieces}{' '}
                      قطعة · {r.products.slice(0, 3).join('، ')}
                      {r.products.length > 3 ? '…' : ''}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            {source === 'catalogue' ? (
              <div className="flex flex-wrap gap-2">
                {categoryTree(categories)
                  .filter(({ category: c }) => c.isActive && c.productCount > 0)
                  .map(({ category: c }) => (
                    <Chip
                      key={c.id}
                      selected={categoryId === c.id}
                      onClick={() => {
                        setCategoryId(categoryId === c.id ? '' : c.id);
                        filters.clear();
                      }}
                    >
                      {categoryPath(categories, c.id)}
                    </Chip>
                  ))}
              </div>
            ) : (
              filters.productChips(pieces)
            )}
          </div>

          {here.length > 0 && (
            <div className="grid gap-3 border-t border-stone/60 pt-3 sm:grid-cols-2 lg:grid-cols-4">
              {filters.optionFields}
              {filters.searchField}
            </div>
          )}
        </Card>

        {products.size > 0 && (
          <Card className="mt-4 overflow-x-auto p-0">
            <div className="flex flex-wrap items-end gap-3 p-3">
              <p className="pb-2 font-semibold">
                {ticked.size
                  ? `محدّد ${ticked.size} منتج · ${labels.length} ملصق`
                  : `${products.size} منتج · ${labels.length} ملصق`}
              </p>
              {ticked.size > 0 && (
                <Button variant="ghost" onClick={() => setTicked(new Set())}>
                  شيل التحديد
                </Button>
              )}
              <div className="ms-auto flex items-end gap-2">
                <div className="w-32">
                  <Field label="نسخ لكل مقاس">
                    <Input
                      type="number"
                      min={0}
                      max={500}
                      dir="ltr"
                      value={allCopies}
                      placeholder={source === 'catalogue' ? '1' : 'قد الكمية'}
                      onChange={(e) => {
                        setAllCopies(e.target.value);
                        const n = clampCopies(e.target.value);
                        setCopies(
                          e.target.value.trim()
                            ? (c) => ({
                                ...c,
                                ...Object.fromEntries(target.map((r) => [r.variant.id, n])),
                              })
                            : {},
                        );
                      }}
                    />
                  </Field>
                </div>
              </div>
            </div>
            <table className="w-full">
              <tbody>
                {[...products].map(([id, own]) => (
                  <ProductRow
                    key={id}
                    rows={own}
                    ticked={ticked.has(id)}
                    // Ticking some leaves the rest out: say so.
                    dimmed={ticked.size > 0 && !ticked.has(id)}
                    onTick={() =>
                      setTicked((t) => {
                        const next = new Set(t);
                        if (!next.delete(id)) next.add(id);
                        return next;
                      })
                    }
                    copiesOf={copiesOf}
                    onCopies={(variantId, n) => setCopies((c) => ({ ...c, [variantId]: n }))}
                  />
                ))}
              </tbody>
            </table>
          </Card>
        )}

        {products.size === 0 && (
          <div className="mt-4">
            {loading ? (
              <p className="p-6 text-center text-ink-muted">جارٍ التحميل…</p>
            ) : failed ? (
              <Alert>
                {errorText(failed.error)}{' '}
                <Button variant="secondary" onClick={() => void failed.refetch()}>
                  جرّب مرة تانية
                </Button>
              </Alert>
            ) : (
              <EmptyState title={rows.length ? 'اختار تصنيف من فوق' : 'ما في قطع هون'}>
                {source === 'catalogue'
                  ? 'اكبس على التصنيف، وبيطلعوا منتجاته ومقاساتها.'
                  : 'عدد الملصقات بيجي لحاله قد عدد القطع، وفيك تغيّره لأي مقاس.'}
              </EmptyState>
            )}
          </div>
        )}

        {labels.length > 0 && (
          <>
            <h2 className="mb-2 mt-6 font-bold">
              معاينة ({labelSize.w} × {labelSize.h} مم)
            </h2>
            <div className="flex flex-wrap gap-3">
              {[...new Map(labels.map((v) => [v.id, v])).values()].slice(0, 4).map((v) => (
                <div key={v.id} className="outline outline-1 outline-dashed outline-mauve">
                  <Label variant={v} size={labelSize} border={false} />
                </div>
              ))}
            </div>
          </>
        )}
        <PaperSettings settings={settings} onChange={setSettings} />
        {source === 'catalogue' && labels.length > 0 && (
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
            بعد لصق الملصقات، أدخل القطع للمخزون بالمسح: «جرد افتتاحي» أول مرة، أو «استلام» للبضاعة
            الجديدة — من الرئيسية.
          </NextStep>
        )}
      </div>

      <LabelSheets
        items={labels}
        settings={settings}
        render={(v) => <Label variant={v} size={labelSize} border={settings.border} />}
      />
    </>
  );
}

const clampCopies = (text: string) =>
  Math.max(0, Math.min(500, Math.trunc(Number(normalizeDigits(text))) || 0));

/** One product on one line, its sizes side by side with how many labels each gets. */
function ProductRow({
  rows,
  ticked,
  dimmed,
  onTick,
  copiesOf,
  onCopies,
}: {
  rows: Row[];
  ticked: boolean;
  dimmed: boolean;
  onTick: () => void;
  copiesOf: (r: Row) => number;
  onCopies: (variantId: string, n: number) => void;
}) {
  const v = rows[0]!.variant;
  const details = v.options
    .filter((o) => o.groupKey !== 'SIZE')
    .map((o) => o.value)
    .join(' · ');
  const sorted = [...rows].sort((a, b) => bySize(a.variant.size ?? '', b.variant.size ?? ''));
  return (
    <tr className={`border-t border-stone ${dimmed ? 'opacity-40' : ''}`}>
      <td className="w-10 p-3">
        <input
          type="checkbox"
          className="size-5"
          checked={ticked}
          onChange={onTick}
          aria-label={`حدّد ${details || v.product.nameAr}`}
        />
      </td>
      <td className="p-3">
        <div className="font-semibold">{v.product.nameAr}</div>
        <div className="text-sm text-ink-muted">{details}</div>
      </td>
      <td className="p-2">
        <div className="flex flex-wrap gap-2">
          {sorted.map((r) => (
            <label
              key={r.variant.id}
              className="flex flex-col items-center gap-0.5 text-sm font-semibold"
            >
              {r.variant.size ?? 'العدد'}
              <Input
                type="number"
                min={0}
                max={500}
                dir="ltr"
                className="w-16 text-center"
                value={copiesOf(r)}
                onChange={(e) => onCopies(r.variant.id, clampCopies(e.target.value))}
              />
            </label>
          ))}
        </div>
      </td>
    </tr>
  );
}

/** The roll and its size: set once per computer, so closed until needed. */
function PaperSettings({
  settings,
  onChange,
}: {
  settings: Settings;
  onChange: (next: Settings) => void;
}) {
  const [customW, setCustomW] = useState(String(settings.thermal.w));
  const [customH, setCustomH] = useState(String(settings.thermal.h));
  const update = (patch: Partial<Settings>) => onChange({ ...settings, ...patch });
  const isPreset = THERMAL_PRESETS.some((p) => sizeKey(p) === sizeKey(settings.thermal));
  const applyCustom = () => {
    const w = Number(customW);
    const h = Number(customH);
    if (validMm(w) && validMm(h)) update({ thermal: { w, h } });
  };
  return (
    <Card className="mt-6">
      <details>
        <summary className="cursor-pointer font-bold">
          ⚙️ الورق:{' '}
          {settings.format === 'thermal'
            ? `رول ${settings.thermal.w} × ${settings.thermal.h} مم`
            : 'A4 لاصق، 24 ملصق'}
        </summary>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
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
        </div>
      </details>
    </Card>
  );
}

/**
 * One label, laid out in millimetres so it prints at exactly the chosen size. Everything scales
 * with the label (50 × 30 mm is the reference). The size is the largest text: it is what store
 * staff look for first; the other options (cut, buttons, fabric, colour, …) are listed under the
 * product name.
 */
/**
 * One barcode label straight from the till, for a piece whose own is gone (ADR-033). False when this
 * computer has no label printer: the browser's print would come out on the receipt roll.
 */
export async function printOneLabel(variant: Variant): Promise<boolean> {
  const settings = loadSettings();
  const size = settings.thermal;
  return sendLabels([variant], size, (v) => (
    <Label variant={v} size={size} border={settings.border} />
  ));
}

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
