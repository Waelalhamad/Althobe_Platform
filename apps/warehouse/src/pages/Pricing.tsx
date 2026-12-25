import {
  Alert,
  Button,
  Card,
  Chip,
  ConfirmButton,
  EmptyState,
  Field,
  Input,
  PageTitle,
  Select,
  useToast,
} from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Fragment, useState } from 'react';
import { api, type PriceChanges, type PricingRow } from '../api';
import {
  errorText,
  formatMoney,
  formatQuantity,
  fromMinorUnits,
  normalizeDigits,
  toMinorUnits,
  toUsdCents,
} from '../format';
import { PAGES } from '../help';
import { labelSizeOf, LabelSheets, loadSettings, sendLabels, type Size } from '../label-sheets';
import { PhotoThumb } from '../photo';
import { agentErrorText } from '../print-agent';
import { can, meQuery, pricingQuery, shopRateQuery } from '../queries';
import { useVariantFilters } from '../stock-filters';
import { useNoResult } from '../usage';
import { EditableAmount } from './catalogue-parts';
import { useStore } from './Pos';

// «تسعير المحل» (ADR-028): dollar prices for what the store holds, the pounds they become at the
// shop's own rate, and a price label for every piece whose label is missing or out of date.

type Status = '' | 'NO_PRICE' | 'NEEDS' | 'OK';
const STATUS: Record<Status, string> = {
  '': 'الكل',
  NO_PRICE: 'بلا سعر',
  NEEDS: 'بدها ستيكر',
  OK: 'ستيكرها صح',
};
const statusOf = (r: PricingRow): Status =>
  r.need === 'NO_PRICE' ? 'NO_PRICE' : r.need === 'NONE' ? 'OK' : 'NEEDS';

/** Labels sent to the agent in one job: a big run is several, each marked once it went. */
const JOB = 200;
/** A dollar a piece is what receipts use while the real cost is unknown. */
const PLACEHOLDER_COST = 100n;

interface Group {
  id: string;
  rows: PricingRow[];
}

export function PricingPage() {
  const store = useStore();
  const locationId = store?.id ?? '';
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: user } = useQuery(meQuery);
  const { data: shop } = useQuery(shopRateQuery);
  const { data: rows = [], isLoading, error } = useQuery(pricingQuery(locationId));
  const canPrice = can(user, 'prices.write');
  const showCost = can(user, 'inventory.cost.view');

  const [status, setStatus] = useState<Status>('');
  const [open, setOpen] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  // Copies typed by hand, by size; otherwise as many as the size needs.
  const [copies, setCopies] = useState<Record<string, number>>({});
  const filters = useVariantFilters(rows.map((r) => r.variant));
  const matching = rows.filter((r) => filters.matches(r.variant));
  const visible = matching.filter((r) => !status || statusOf(r) === status);
  useNoResult(!isLoading && rows.length > 0 && visible.length === 0);

  const groups: Group[] = [];
  const byProduct = new Map<string, Group>();
  for (const r of visible) {
    const id = r.variant.product.id;
    const g = byProduct.get(id) ?? { id, rows: [] };
    if (!byProduct.has(id)) {
      byProduct.set(id, g);
      groups.push(g);
    }
    g.rows.push(r);
  }
  // Ticked products; with none ticked, everything shown.
  const ticked = groups.filter((g) => checked.has(g.id));
  const target = ticked.length ? ticked : groups;

  const refresh = async () => {
    await Promise.all(
      [['pricing'], ['products'], ['variants'], ['balances']].map(async (queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
  };

  // ── Printing ───────────────────────────────────────────────────────────────────────────────
  const settings = loadSettings();
  const size = labelSizeOf(settings);
  const copiesOf = (r: PricingRow) => (r.price === null ? 0 : (copies[r.variant.id] ?? r.labels));
  const toPrint = target.flatMap((g) => g.rows).filter((r) => copiesOf(r) > 0);
  const labels = toPrint.flatMap((r) =>
    Array.from({ length: copiesOf(r) }, () => ({ id: r.variant.id, row: r })),
  );
  const [printing, setPrinting] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  // After the browser's own print nobody can tell us it worked: ask.
  const [asked, setAsked] = useState<PricingRow[] | null>(null);

  /** Only sizes whose labels are now all right: fewer copies than needed stay on the list. */
  const mark = async (printed: PricingRow[]) => {
    const whole = printed.filter((r) => copiesOf(r) >= r.labels);
    if (whole.length) {
      await api.markPriceLabels({
        locationId,
        labels: whole.map((r) => ({ variantId: r.variant.id, price: r.price! })),
      });
    }
    setCopies((c) => {
      const done = new Set(printed.map((r) => r.variant.id));
      return Object.fromEntries(Object.entries(c).filter(([id]) => !done.has(id)));
    });
    await queryClient.invalidateQueries({ queryKey: ['pricing'] });
  };

  const print = async () => {
    setPrintError(null);
    setAsked(null);
    const browser = () => {
      window.print();
      setAsked(toPrint);
    };
    if (settings.format !== 'thermal') {
      browser();
      return;
    }
    // Whole sizes per job, so each job can be marked by itself.
    const jobs: PricingRow[][] = [[]];
    let count = 0;
    for (const r of toPrint) {
      if (count && count + copiesOf(r) > JOB) {
        jobs.push([]);
        count = 0;
      }
      jobs.at(-1)!.push(r);
      count += copiesOf(r);
    }
    let sent = 0;
    try {
      for (const job of jobs) {
        setPrinting(`${sent} من ${labels.length}`);
        const items = job.flatMap((r) =>
          Array.from({ length: copiesOf(r) }, () => ({ id: r.variant.id, row: r })),
        );
        const done = await sendLabels(items, size, (l) => <PriceLabel row={l.row} size={size} />);
        if (!done) {
          browser();
          return;
        }
        await mark(job);
        sent += items.length;
      }
      toast(`انبعت ${sent} ستيكر للطابعة`);
    } catch (e) {
      setPrintError(`${agentErrorText(e)}${sent ? ` (انطبع ${sent} قبلها)` : ''}`);
    } finally {
      setPrinting(null);
    }
  };

  if (!store) return <EmptyState title="ما في متجر مفعّل">فعّله من «المواقع».</EmptyState>;

  const countOf = (s: Status) =>
    new Set(matching.filter((r) => !s || statusOf(r) === s).map((r) => r.variant.product.id)).size;

  return (
    <>
      <div className="print:hidden">
        <PageTitle
          intro={PAGES.pricing}
          actions={
            <Button
              disabled={labels.length === 0 || printing !== null}
              onClick={() => void print()}
            >
              {printing ? `عم يطبع… ${printing}` : `اطبع ${labels.length} ستيكر سعر`}
            </Button>
          }
        >
          تسعير المحل
        </PageTitle>
        {error && <Alert>{errorText(error)}</Alert>}
        {printError && (
          <div className="mb-4">
            <Alert>{printError}</Alert>
          </div>
        )}
        {asked && (
          <Card className="mb-4 flex flex-wrap items-center gap-3">
            <span className="font-semibold">انطبعوا الستيكرات صح؟</span>
            <Button
              onClick={() =>
                void mark(asked)
                  .then(() => setAsked(null))
                  .catch((e: unknown) => setPrintError(errorText(e)))
              }
            >
              إي، انطبعوا
            </Button>
            <Button variant="ghost" onClick={() => setAsked(null)}>
              لا
            </Button>
          </Card>
        )}

        <ShopRateCard locationId={locationId} canSet={can(user, 'admin.rates.write')} />

        <Card className="mb-4 grid gap-3 md:grid-cols-2">
          <div className="flex flex-wrap gap-2 md:col-span-2">
            {(Object.keys(STATUS) as Status[]).map((s) => (
              <Chip key={s} selected={status === s} onClick={() => setStatus(s)}>
                {STATUS[s]} ({formatQuantity(countOf(s))})
              </Chip>
            ))}
          </div>
          {filters.searchField}
          <div className="grid gap-3 sm:grid-cols-2 md:col-span-2 lg:grid-cols-4">
            {filters.selectFields}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted md:col-span-2">
            <span>
              {ticked.length
                ? `محدّد ${ticked.length} منتج`
                : `${groups.length} منتج ظاهر — الأزرار بتشتغل على كلهن، أو حدّد منهن`}
            </span>
            {ticked.length > 0 && (
              <Button variant="ghost" onClick={() => setChecked(new Set())}>
                شيل التحديد
              </Button>
            )}
            {filters.filtering && (
              <Button variant="ghost" onClick={filters.clear}>
                مسح الفلاتر
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() =>
                setCopies((c) => ({
                  ...c,
                  ...Object.fromEntries(
                    target.flatMap((g) => g.rows).map((r) => [r.variant.id, r.quantity]),
                  ),
                }))
              }
            >
              ستيكر لكل القطع من جديد
            </Button>
          </div>
          {canPrice && target.length > 0 && (
            <BulkPrice groups={target} size={filters.size} showCost={showCost} onDone={refresh} />
          )}
        </Card>

        <Card className="overflow-x-auto p-0">
          <table className="w-full">
            <thead className="bg-blush text-sm text-ink-muted">
              <tr>
                <th className="w-10 p-3" />
                <th className="p-3 text-start">المنتج</th>
                <th className="p-3 text-start">الكمية</th>
                {showCost && <th className="p-3 text-start">التكلفة</th>}
                <th className="p-3 text-start">السعر ($)</th>
                <th className="p-3 text-start">بالمحل (ل.س)</th>
                <th className="p-3 text-start">الستيكر</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.id}>
                  <ProductRow
                    group={g}
                    size={filters.size}
                    rate={shop?.rate ?? null}
                    showCost={showCost}
                    canPrice={canPrice}
                    checked={checked.has(g.id)}
                    onCheck={() =>
                      setChecked((c) => {
                        const next = new Set(c);
                        if (!next.delete(g.id)) next.add(g.id);
                        return next;
                      })
                    }
                    open={open === g.id}
                    onOpen={() => setOpen(open === g.id ? null : g.id)}
                    onSaved={refresh}
                  />
                  {open === g.id &&
                    g.rows.map((r) => (
                      <SizeRow
                        key={r.variant.id}
                        row={r}
                        showCost={showCost}
                        canPrice={canPrice}
                        copies={copiesOf(r)}
                        onCopies={(n) => setCopies((c) => ({ ...c, [r.variant.id]: n }))}
                        onSaved={refresh}
                      />
                    ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          {!isLoading && groups.length === 0 && (
            <p className="p-6 text-center text-ink-muted">ما في منتجات هون</p>
          )}
          {isLoading && <p className="p-6 text-center text-ink-muted">جارٍ التحميل…</p>}
        </Card>

        {toPrint[0] && (
          <div className="mt-6">
            <h2 className="mb-2 font-bold">
              ستيكر السعر ({size.w} × {size.h} مم)
            </h2>
            <div className="flex flex-wrap gap-3">
              {toPrint.slice(0, 3).map((r) => (
                <div key={r.variant.id} className="outline outline-1 outline-dashed outline-mauve">
                  <PriceLabel row={r} size={size} />
                </div>
              ))}
            </div>
            <p className="mt-2 text-sm text-ink-muted">
              نفس قياس ملصق الباركود ونفس الرول. بيتغيّر من{' '}
              <Link
                to="/labels"
                search={{ categoryId: undefined, productIds: undefined }}
                className="text-brand underline"
              >
                الملصقات
              </Link>
              .
            </p>
          </div>
        )}
      </div>
      <LabelSheets
        items={labels}
        settings={settings}
        render={(l) => <PriceLabel row={l.row} size={size} />}
      />
    </>
  );
}

// ─── The shop's rate ─────────────────────────────────────────────────────────────────────────

function ShopRateCard({ locationId, canSet }: { locationId: string; canSet: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: shop } = useQuery(shopRateQuery);
  const [text, setText] = useState('');
  const clean = normalizeDigits(text).replace(/[,\s]/g, '');
  const valid = /^\d{1,12}(\.\d{1,6})?$/.test(clean) && Number(clean) > 0;
  const { data: preview } = useQuery({
    queryKey: ['pricing', 'preview', locationId, clean],
    queryFn: async () => api.shopRatePreview(locationId, clean),
    enabled: canSet && valid,
  });
  const save = useMutation({
    mutationFn: async () => api.setShopRate(clean),
    onSuccess: async (r) => {
      setText('');
      queryClient.setQueryData(shopRateQuery.queryKey, r);
      await queryClient.invalidateQueries({ queryKey: ['pricing'] });
      toast(`صرف المحل صار: 1 $ = ${Number(r.rate)} ل.س`);
    },
  });
  return (
    <Card className="mb-4 flex flex-wrap items-end gap-4">
      <div className="min-w-56 flex-1">
        <h2 className="font-bold">
          صرف المحل:{' '}
          {shop?.rate ? <span className="tabular">1 $ = {Number(shop.rate)} ل.س</span> : 'مو محدد'}
        </h2>
        <p className="text-sm text-ink-muted">
          {shop?.own
            ? 'أسعار المحل بتنحسب عليه، وما بيتغيّر لما يتغيّر صرف الحسابات.'
            : 'لسا ماشي على صرف الحسابات: كل ما تغيّر، بتتغيّر أسعار المحل والستيكرات. ثبّته من هون.'}
        </p>
      </div>
      {canSet && (
        <>
          <div className="w-40">
            <Field label="صرف جديد (ل.س لكل 1 $)">
              <Input
                dir="ltr"
                inputMode="decimal"
                value={text}
                placeholder={shop?.rate ? String(Number(shop.rate)) : '144'}
                onChange={(e) => setText(e.target.value)}
              />
            </Field>
          </div>
          <ConfirmButton
            disabled={!valid || Number(clean) >= 1000 || save.isPending}
            onConfirm={() => save.mutate()}
          >
            احفظ الصرف
          </ConfirmButton>
          {valid && Number(clean) >= 1000 ? (
            <p className="w-full text-sm text-warn">
              هاد يبدو سعر الليرة القديمة. بالليرة الجديدة: حوالي {Math.round(Number(clean) / 100)}.
            </p>
          ) : (
            valid &&
            preview && (
              <p className="w-full text-sm font-semibold">
                {preview.products
                  ? `رح يتغيّر سعر ${preview.products} منتج، وبدهن ${preview.pieces} ستيكر جديد.`
                  : 'ما بيتغيّر ولا سعر، وما في ستيكرات بدها تغيير.'}
              </p>
            )
          )}
        </>
      )}
      {save.error && <Alert>{errorText(save.error)}</Alert>}
    </Card>
  );
}

// ─── Prices ──────────────────────────────────────────────────────────────────────────────────

/** A dollar price replaces any pound price typed by hand, which would otherwise win (ADR-027). */
const inDollars = (cents: string | null): PriceChanges => ({ retailUsd: cents, retailSyp: null });

/**
 * The products' dollar price; or, with one size filtered to, that size's own, leaving the others:
 * what is on the screen is what is priced.
 */
async function setDollars(groups: Group[], size: string, cents: string | null) {
  if (size) {
    const variantIds = groups.flatMap((g) => g.rows).map((r) => r.variant.id);
    await api.setPrices({ variantIds, ...inDollars(cents) });
  } else {
    await api.setProductPrices({ productIds: groups.map((g) => g.id), ...inDollars(cents) });
  }
}

/** Average cost of a product's pieces at the store, USD cents. */
function costOf(rows: PricingRow[]): bigint | null {
  let value = 0n;
  let pieces = 0n;
  for (const r of rows) {
    if (r.cost === null) return null;
    value += BigInt(r.cost) * BigInt(r.quantity);
    pieces += BigInt(r.quantity);
  }
  return pieces ? value / pieces : null;
}

/** One dollar price for many products, or each its cost and a percentage. */
function BulkPrice({
  groups,
  size,
  showCost,
  onDone,
}: {
  groups: Group[];
  size: string;
  showCost: boolean;
  onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const [mode, setMode] = useState<'fixed' | 'margin'>('fixed');
  const [text, setText] = useState('');
  const cents = toMinorUnits(text, 'USD');
  const percent = Number(normalizeDigits(text).trim());
  const valid =
    mode === 'fixed'
      ? cents !== null && cents !== '0'
      : text.trim() !== '' && Number.isInteger(percent) && percent >= 0 && percent <= 1000;

  const save = useMutation({
    mutationFn: async () => {
      if (mode === 'fixed') {
        await setDollars(groups, size, cents);
        return { done: groups.length, skipped: 0 };
      }
      const byPrice = new Map<string, Group[]>();
      let skipped = 0;
      for (const g of groups) {
        const cost = costOf(g.rows);
        if (!cost || cost === PLACEHOLDER_COST) {
          skipped++;
          continue;
        }
        const price = ((cost * BigInt(100 + percent) + 99n) / 100n).toString();
        byPrice.set(price, [...(byPrice.get(price) ?? []), g]);
      }
      for (const [price, some] of byPrice) await setDollars(some, size, price);
      return { done: groups.length - skipped, skipped };
    },
    onSuccess: ({ done, skipped }) => {
      setText('');
      toast(
        `تسعّر ${done} منتج${skipped ? ` · ${skipped} انتركوا: تكلفتهن مو محددة (1 $ مؤقتة)` : ''}`,
      );
    },
    // Some may have been saved before a failure: show what is there now.
    onSettled: onDone,
  });

  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-stone/60 pt-3 md:col-span-2">
      {showCost && (
        <div className="w-44">
          <Field label="طريقة التسعير">
            <Select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as 'fixed' | 'margin');
                setText('');
              }}
            >
              <option value="fixed">سعر واحد للكل</option>
              <option value="margin">التكلفة + نسبة</option>
            </Select>
          </Field>
        </div>
      )}
      <div className="w-32">
        <Field label={mode === 'fixed' ? 'السعر ($)' : 'النسبة (%)'}>
          <Input
            dir="ltr"
            inputMode="decimal"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
      </div>
      <ConfirmButton
        variant="secondary"
        disabled={!valid || save.isPending}
        onConfirm={() => save.mutate()}
      >
        {save.isPending
          ? 'عم يحفظ…'
          : size
            ? `سعّر مقاس ${size} بس (${groups.length} منتج)`
            : `سعّر ${groups.length} منتج`}
      </ConfirmButton>
      {save.error && <Alert>{errorText(save.error)}</Alert>}
    </div>
  );
}

const usd = (cents: string | undefined) => (cents ? formatMoney(cents, 'USD') : '+ سعر');

/** One amount, or «من … لـ …» when the sizes differ. */
function range(amounts: (string | null)[]): string {
  const known = amounts.filter((a): a is string => a !== null).map(BigInt);
  if (!known.length) return '—';
  const min = known.reduce((a, b) => (a < b ? a : b));
  const max = known.reduce((a, b) => (a > b ? a : b));
  return min === max
    ? formatMoney(min.toString(), 'SYP')
    : `${formatMoney(min.toString(), 'SYP')} – ${formatMoney(max.toString(), 'SYP')}`;
}

function ProductRow({
  group,
  size,
  rate,
  showCost,
  canPrice,
  checked,
  onCheck,
  open,
  onOpen,
  onSaved,
}: {
  group: Group;
  /** The size filtered to: the price typed here is then that size's alone. */
  size: string;
  rate: string | null;
  showCost: boolean;
  canPrice: boolean;
  checked: boolean;
  onCheck: () => void;
  open: boolean;
  onOpen: () => void;
  onSaved: () => Promise<void>;
}) {
  const { rows } = group;
  const v = rows[0]!.variant;
  // The product's own price shows on a size that has none of its own.
  const shared = size
    ? v.prices.retailUsd
    : rows.find((r) => !r.variant.ownPrices.retailUsd)?.variant.prices.retailUsd;
  const own = rows.filter(
    (r) => r.variant.ownPrices.retailUsd || r.variant.ownPrices.retailSyp,
  ).length;
  const cost = costOf(rows);
  const under =
    cost !== null &&
    rate !== null &&
    rows.some((r) => r.price !== null && BigInt(toUsdCents(r.price, 'SYP', rate)) < cost);
  const need = rows.reduce((n, r) => n + r.labels, 0);
  const unpriced = rows.some((r) => r.price === null);
  const typed = rows.some((r) => r.variant.prices.retailSyp);
  const details = v.options
    .filter((o) => o.groupKey !== 'SIZE')
    .map((o) => o.value)
    .join(' · ');
  return (
    <tr className="border-t border-stone">
      <td className="p-3">
        <input type="checkbox" checked={checked} onChange={onCheck} aria-label="حدّد" />
      </td>
      <td className="p-3">
        <div className="flex items-center gap-3">
          <PhotoThumb id={v.photoId} size={44} />
          <div>
            <div className="font-semibold">{v.product.nameAr}</div>
            <div className="text-sm text-ink-muted">{details}</div>
          </div>
        </div>
      </td>
      <td className="tabular p-3">{formatQuantity(rows.reduce((n, r) => n + r.quantity, 0))}</td>
      {showCost && (
        <td className="tabular p-3">
          {formatMoney(cost?.toString() ?? null)}
          {cost === PLACEHOLDER_COST && <div className="text-xs text-warn">تكلفة مؤقتة؟</div>}
        </td>
      )}
      <td className="tabular p-3 font-semibold">
        <EditableAmount
          text={usd(shared?.amount)}
          initial={shared ? fromMinorUnits(shared.amount, 'USD') : ''}
          label="السعر بالدولار"
          currency="USD"
          editable={canPrice}
          muted={!shared}
          onSave={async (amount) => {
            await setDollars([group], size, amount);
            await onSaved();
          }}
        />
        {size && <div className="text-xs text-ink-muted">لمقاس {size} بس</div>}
        {!size && own > 0 && <div className="text-xs text-ink-muted">{own} مقاس سعره لحاله</div>}
      </td>
      <td className="tabular p-3 font-bold">
        {range(rows.map((r) => r.price))}
        {typed && <div className="text-xs font-normal text-ink-muted">مكتوب بالليرة باليد</div>}
        {under && <div className="text-xs font-normal text-bad">أقل من التكلفة!</div>}
      </td>
      <td className="p-3 text-sm">
        {need > 0 ? (
          <span className="rounded-full bg-warn-soft px-3 py-1 font-semibold text-warn">
            بدها {need}
          </span>
        ) : unpriced ? (
          <span className="text-ink-muted">بلا سعر</span>
        ) : (
          <span className="text-ok">✓ صح</span>
        )}
      </td>
      <td className="p-2">
        <Button variant="ghost" onClick={onOpen}>
          {open ? 'سكّر' : `المقاسات (${rows.length})`}
        </Button>
      </td>
    </tr>
  );
}

const NEED: Record<PricingRow['need'], string> = {
  NONE: '✓ صح',
  NEVER: 'ما انطبعلها',
  CHANGED: 'تغيّر السعر',
  ARRIVED: 'وصلت قطع جديدة',
  NO_PRICE: 'بلا سعر',
};

function SizeRow({
  row: r,
  showCost,
  canPrice,
  copies,
  onCopies,
  onSaved,
}: {
  row: PricingRow;
  showCost: boolean;
  canPrice: boolean;
  copies: number;
  onCopies: (n: number) => void;
  onSaved: () => Promise<void>;
}) {
  const v = r.variant;
  const price = v.prices.retailUsd;
  return (
    <tr className="border-t border-stone/50 bg-surface text-sm">
      <td />
      <td className="p-2 ps-6">
        <bdi className="font-semibold">{v.size ? `مقاس ${v.size}` : v.title}</bdi>
        <bdi className="tabular ms-3 inline-block text-ink-muted">{v.barcode}</bdi>
      </td>
      <td className="tabular p-2">{formatQuantity(r.quantity)}</td>
      {showCost && <td className="tabular p-2">{formatMoney(r.cost)}</td>}
      <td className="tabular p-2">
        <EditableAmount
          text={usd(price?.amount)}
          initial={v.ownPrices.retailUsd && price ? fromMinorUnits(price.amount, 'USD') : ''}
          label="سعر هالمقاس بالدولار"
          currency="USD"
          editable={canPrice}
          muted={!v.ownPrices.retailUsd}
          onSave={async (amount) => {
            await api.setPrices({ variantIds: [v.id], ...inDollars(amount) });
            await onSaved();
          }}
        />
      </td>
      <td className="tabular p-2">{r.price ? formatMoney(r.price, 'SYP') : '—'}</td>
      <td className="p-2">
        {NEED[r.need]}
        {r.need === 'CHANGED' && r.printedPrice && (
          <span className="text-ink-muted"> (مطبوع {formatMoney(r.printedPrice, 'SYP')})</span>
        )}
      </td>
      <td className="p-2">
        {r.price && (
          <label className="flex items-center gap-1">
            <Input
              type="number"
              dir="ltr"
              min={0}
              max={500}
              className="w-20"
              value={copies}
              onChange={(e) =>
                onCopies(Math.max(0, Math.min(500, Math.trunc(Number(e.target.value)) || 0)))
              }
            />
            ستيكر
          </label>
        )}
      </td>
    </tr>
  );
}

// ─── The label ───────────────────────────────────────────────────────────────────────────────

/**
 * The price label: the barcode label's size, on the same roll, but all price. The name, design and
 * size are there to put it on the right piece. In millimetres, scaled from 50 × 30.
 */
function PriceLabel({ row, size }: { row: PricingRow; size: Size }) {
  const v = row.variant;
  const k = Math.min(size.h / 30, size.w / 50) || 1;
  const mm = (n: number) => `${(n * k).toFixed(2)}mm`;
  const details = v.options
    .filter((o) => o.groupKey !== 'SIZE')
    .map((o) => o.value)
    .join(' · ');
  const price = formatMoney(row.price, 'SYP').replace(/\s*ل\.س$/, '');
  // As large as fits the width beside «ل.س»: a digit is about 0.58 of its font size wide.
  const font = Math.min(12, (size.w / k - 13) / (price.length * 0.58));
  return (
    <div
      dir="rtl"
      className="flex flex-col overflow-hidden bg-white text-black"
      style={{
        width: `${size.w}mm`,
        height: `${size.h}mm`,
        padding: mm(1.8),
        boxSizing: 'border-box',
      }}
    >
      <div className="flex shrink-0 items-center justify-between gap-1 leading-none">
        <div className="min-w-0 flex-1 truncate text-start font-bold" style={{ fontSize: mm(3.4) }}>
          {v.product.nameAr}
        </div>
        <div className="shrink-0 font-bold" style={{ fontSize: mm(5) }}>
          {v.size}
        </div>
      </div>
      <div
        className="line-clamp-2 shrink-0 font-semibold"
        style={{ fontSize: mm(2.4), lineHeight: 1.25, marginTop: mm(0.6) }}
      >
        {details}
      </div>
      <div
        className="flex min-h-0 flex-1 items-center justify-center font-bold leading-none"
        style={{ gap: mm(1.2) }}
      >
        <span dir="ltr" style={{ fontSize: mm(font) }}>
          {price}
        </span>
        <span style={{ fontSize: mm(4) }}>ل.س</span>
      </div>
    </div>
  );
}
