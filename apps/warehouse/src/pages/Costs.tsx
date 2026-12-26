import {
  Alert,
  Button,
  Card,
  Chip,
  Code,
  ConfirmButton,
  Field,
  Input,
  PageTitle,
  useToast,
} from '@althobe/ui/components';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { api, type Product, type Variant } from '../api';
import {
  errorText,
  formatMoney,
  formatQuantity,
  fromMinorUnits,
  normalizeDigits,
  toMinorUnits,
  variantName,
} from '../format';
import { PAGES } from '../help';
import { balancesQuery, can, meQuery, myLocationsQuery, productsQuery } from '../queries';
import { bySize } from '../size-order';
import { useVariantFilters } from '../stock-filters';

// «تعديل الكلفة» (ADR-029): the real cost of pieces already in stock, typed product by product or
// pasted from a sheet. Only their value moves; the difference is equity, not profit.

/** Products per call: a long list goes in several, under one entry in the log. */
const CHUNK = 20;

interface Row {
  variant: Variant;
  quantity: number;
  /** USD cents, over the chosen locations. */
  value: bigint;
}

interface Group {
  id: string;
  rows: Row[];
  quantity: number;
  value: bigint;
}

const signed = (cents: bigint) => `${cents > 0n ? '+' : ''}${formatMoney(cents.toString())}`;
const average = (value: bigint, pieces: number) =>
  pieces ? (value + BigInt(pieces) / 2n) / BigInt(pieces) : 0n;

export function CostsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: user } = useQuery(meQuery);
  const { data: allLocations = [] } = useQuery(myLocationsQuery);
  const { data: products = [] } = useQuery(productsQuery());
  // The road between branches is left alone: its pieces get their cost where they arrive.
  const locations = allLocations.filter((l) => l.kind !== 'TRANSIT' && l.isActive);
  const [picked, setPicked] = useState<string[] | null>(null);
  const locationIds = picked ?? locations.filter((l) => l.branch === 'SY').map((l) => l.id);
  const stock = useQueries({ queries: locationIds.map((id) => balancesQuery(id)) });
  const loading = stock.some((q) => q.isLoading);

  const byVariant = new Map<string, Row>();
  for (const { variant, balance } of stock.flatMap((q) => q.data ?? [])) {
    if (balance.quantity === 0) continue;
    const row = byVariant.get(variant.id) ?? { variant, quantity: 0, value: 0n };
    row.quantity += balance.quantity;
    row.value += BigInt(balance.valueBaseAmount ?? 0);
    byVariant.set(variant.id, row);
  }
  const rows = [...byVariant.values()];

  // New costs as typed, by product id, and by size id where one differs.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const newCost = (r: Row): string | null => {
    const text = typed[r.variant.id]?.trim() ? typed[r.variant.id] : typed[r.variant.product.id];
    const cents = text?.trim() ? toMinorUnits(text, 'USD') : null;
    return cents && cents !== '0' ? cents : null;
  };
  const changeOf = (r: Row): bigint => {
    const cents = newCost(r);
    return cents ? BigInt(cents) * BigInt(r.quantity) - r.value : 0n;
  };

  const [only, setOnly] = useState<'' | 'dollar' | 'typed'>('');
  const filters = useVariantFilters(rows.map((r) => r.variant));
  const groups = new Map<string, Group>();
  for (const r of rows) {
    const id = r.variant.product.id;
    const g = groups.get(id) ?? { id, rows: [], quantity: 0, value: 0n };
    g.rows.push(r);
    g.quantity += r.quantity;
    g.value += r.value;
    groups.set(id, g);
  }
  const all = [...groups.values()];
  const isTyped = (g: Group) => g.rows.some((r) => newCost(r) !== null);
  const atDollar = (g: Group) => g.rows.some((r) => average(r.value, r.quantity) === 100n);
  const shown = all.filter(
    (g) =>
      g.rows.some((r) => filters.matches(r.variant)) &&
      (only === '' || (only === 'dollar' ? atDollar(g) : isTyped(g))),
  );
  const changing = all.filter((g) => g.rows.some((r) => changeOf(r) !== 0n));
  const difference = changing.flatMap((g) => g.rows).reduce((s, r) => s + changeOf(r), 0n);
  const pieces = changing
    .flatMap((g) => g.rows)
    .filter((r) => changeOf(r) !== 0n)
    .reduce((n, r) => n + r.quantity, 0);
  const invalid = Object.values(typed).some((t) => {
    const cents = t.trim() ? toMinorUnits(t, 'USD') : '1';
    return cents === null || cents === '0';
  });

  // ── Applying ───────────────────────────────────────────────────────────────────────────────
  const [reason, setReason] = useState('');
  const [progress, setProgress] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const apply = async () => {
    setFailure(null);
    const batchId = crypto.randomUUID();
    let done = 0;
    let moved = 0n;
    try {
      for (let i = 0; i < changing.length; i += CHUNK) {
        setProgress(`${done} من ${changing.length}`);
        const part = changing.slice(i, i + CHUNK);
        const result = await api.adjustCosts(
          {
            batchId,
            reason: reason.trim(),
            locationIds,
            // Size by size, exactly what the screen shows: nothing typed is ever guessed at.
            items: part.flatMap((g) =>
              g.rows.flatMap((r) => {
                const unitCost = newCost(r);
                return unitCost && changeOf(r) !== 0n
                  ? [{ variantId: r.variant.id, unitCost }]
                  : [];
              }),
            ),
          },
          crypto.randomUUID(),
        );
        done += part.length;
        moved += BigInt(result.difference);
      }
      toast(`تعدّلت كلفة ${done} منتج · ${signed(moved)}`);
      setTyped({});
      setReason('');
      setOnly('');
    } catch (e) {
      setFailure(
        `${errorText(e)}${done ? ` — تعدّل ${done} منتج قبلها، والباقي لسا مكتوب: اضغط من جديد وبيكمّل عليهن` : ''}`,
      );
    } finally {
      setProgress(null);
      await Promise.all(
        [['balances'], ['costs'], ['pricing']].map(async (queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    }
  };

  if (user && !can(user, 'inventory.cost.view')) {
    return <Alert>هالصفحة لمين بيشوف الكلفة بس.</Alert>;
  }

  return (
    <>
      <PageTitle intro={PAGES.costs}>تعديل الكلفة</PageTitle>
      <Card className="mb-4 flex flex-col gap-4">
        <div>
          <h2 className="mb-2 font-bold">القطع الموجودة بـ:</h2>
          <div className="flex flex-wrap gap-2">
            {locations.map((l) => (
              <Chip
                key={l.id}
                selected={locationIds.includes(l.id)}
                onClick={() =>
                  setPicked(
                    locationIds.includes(l.id)
                      ? locationIds.filter((id) => id !== l.id)
                      : [...locationIds, l.id],
                  )
                }
              >
                {l.nameAr}
              </Chip>
            ))}
          </div>
          <p className="mt-2 text-sm text-ink-muted">
            القطع يلي بالطريق بين الفروع ما بتتعدّل من هون.
          </p>
        </div>
        <PasteCosts
          products={products}
          rows={rows}
          onCosts={(costs) => {
            setTyped((t) => ({ ...t, ...costs }));
            setOnly('typed');
          }}
        />
      </Card>

      <Card className="mb-4 grid gap-3 md:grid-cols-2">
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <Chip selected={only === ''} onClick={() => setOnly('')}>
            الكل ({all.length})
          </Chip>
          <Chip selected={only === 'dollar'} onClick={() => setOnly('dollar')}>
            على 1 $ ({all.filter(atDollar).length})
          </Chip>
          <Chip selected={only === 'typed'} onClick={() => setOnly('typed')}>
            كتبتلها كلفة ({all.filter(isTyped).length})
          </Chip>
        </div>
        {filters.searchField}
        <div className="grid gap-3 sm:grid-cols-2 md:col-span-2 lg:grid-cols-4">
          {filters.selectFields}
        </div>
      </Card>

      {(changing.length > 0 || progress) && (
        <Card className="sticky top-2 z-10 mb-4 border-2 border-brand">
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <div className="text-lg font-bold">
                {changing.length} منتج · {formatQuantity(pieces)} قطعة
              </div>
              <div className="tabular text-ink-muted">
                قيمة البضاعة بتتغيّر <bdi className="font-bold">{signed(difference)}</bdi>، والفرق
                على «تسوية كلفة البضاعة»
              </div>
            </div>
            <div className="min-w-56 flex-1">
              <Field label="السبب">
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="مثل: الكلفة الصحيحة من حسام"
                />
              </Field>
            </div>
            <Button
              variant="ghost"
              disabled={progress !== null}
              onClick={() => {
                setTyped({});
                setOnly('');
              }}
            >
              امسح يلي كتبته
            </Button>
            <ConfirmButton
              size="lg"
              disabled={
                changing.length === 0 || invalid || reason.trim().length < 3 || progress !== null
              }
              onConfirm={() => void apply()}
            >
              {progress ? `عم يعدّل… ${progress}` : 'عدّل الكلفة'}
            </ConfirmButton>
          </div>
          {invalid && <p className="mt-2 text-sm text-bad">في كلفة مكتوبة غلط (أو صفر).</p>}
        </Card>
      )}
      {failure && (
        <div className="mb-4">
          <Alert>{failure}</Alert>
        </div>
      )}

      <Card className="overflow-x-auto p-0">
        <table className="w-full">
          <thead className="bg-blush text-sm text-ink-muted">
            <tr>
              <th className="p-3 text-start">المنتج</th>
              <th className="p-3 text-start">الكمية</th>
              <th className="p-3 text-start">الكلفة هلق</th>
              <th className="p-3 text-start">الكلفة الصحيحة ($)</th>
              <th className="p-3 text-start">المفرق ($)</th>
              <th className="p-3 text-start">فرق القيمة</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => {
              const v = g.rows[0]!.variant;
              const costs = g.rows.map((r) => average(r.value, r.quantity));
              const mixed = costs.some((c) => c !== costs[0]);
              const change = g.rows.reduce((s, r) => s + changeOf(r), 0n);
              const retail = v.prices.retailUsd?.amount;
              const over = retail && g.rows.some((r) => BigInt(newCost(r) ?? 0) >= BigInt(retail));
              return (
                <Fragment key={g.id}>
                  <tr className="border-t border-stone">
                    <td className="p-3">
                      <div className="font-semibold">{v.product.nameAr}</div>
                      <div className="text-sm text-ink-muted">
                        {v.options
                          .filter((o) => o.groupKey !== 'SIZE')
                          .map((o) => o.value)
                          .join(' · ')}
                      </div>
                      <Code>{v.product.code}</Code>
                    </td>
                    <td className="tabular p-3">{formatQuantity(g.quantity)}</td>
                    <td className="tabular p-3">
                      {mixed && 'وسطياً '}
                      {formatMoney(average(g.value, g.quantity).toString())}
                    </td>
                    <td className="p-2">
                      <CostInput
                        value={typed[g.id] ?? ''}
                        onChange={(text) => setTyped((t) => ({ ...t, [g.id]: text }))}
                      />
                    </td>
                    <td className="tabular p-3">
                      {retail ? formatMoney(retail) : '—'}
                      {over && <div className="text-xs text-bad">الكلفة مو أقل من المفرق!</div>}
                    </td>
                    <td className="tabular p-3 font-semibold" dir="ltr">
                      {change === 0n ? '' : signed(change)}
                    </td>
                    <td className="p-2">
                      {g.rows.length > 1 && (
                        <Button
                          variant="ghost"
                          onClick={() => setOpen(open === g.id ? null : g.id)}
                        >
                          {open === g.id ? 'سكّر' : `المقاسات (${g.rows.length})`}
                        </Button>
                      )}
                    </td>
                  </tr>
                  {open === g.id &&
                    [...g.rows]
                      .sort((a, b) => bySize(a.variant.size ?? '', b.variant.size ?? ''))
                      .map((r) => (
                        <tr
                          key={r.variant.id}
                          className="border-t border-stone/50 bg-surface text-sm"
                        >
                          <td className="p-2 ps-6 font-semibold">مقاس {r.variant.size}</td>
                          <td className="tabular p-2">{formatQuantity(r.quantity)}</td>
                          <td className="tabular p-2">
                            {formatMoney(average(r.value, r.quantity).toString())}
                          </td>
                          <td className="p-2">
                            <CostInput
                              value={typed[r.variant.id] ?? ''}
                              placeholder={typed[g.id] ?? ''}
                              onChange={(text) => setTyped((t) => ({ ...t, [r.variant.id]: text }))}
                            />
                          </td>
                          <td />
                          <td className="tabular p-2" dir="ltr">
                            {changeOf(r) === 0n ? '' : signed(changeOf(r))}
                          </td>
                          <td />
                        </tr>
                      ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 && (
          <p className="p-6 text-center text-ink-muted">
            {loading ? 'جارٍ التحميل…' : 'ما في منتجات هون'}
          </p>
        )}
      </Card>

      <CostLog nameOf={(id) => allLocations.find((l) => l.id === id)?.nameAr ?? ''} />
    </>
  );
}

function CostInput({
  value,
  placeholder = '',
  onChange,
}: {
  value: string;
  placeholder?: string;
  onChange: (text: string) => void;
}) {
  const cents = value.trim() ? toMinorUnits(value, 'USD') : '1';
  return (
    <Input
      dir="ltr"
      inputMode="decimal"
      className={`w-24 ${cents === null || cents === '0' ? 'border-bad' : ''}`}
      value={value}
      placeholder={placeholder}
      aria-label="الكلفة الصحيحة"
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/**
 * Rows copied from a sheet: on each, the product's code (or a size's SKU) and the first number after
 * it. The whole sheet can be pasted as it is — names, headings and the columns after are ignored.
 */
function PasteCosts({
  products,
  rows,
  onCosts,
}: {
  products: Product[];
  rows: Row[];
  onCosts: (costs: Record<string, string>) => void;
}) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<{
    matched: number;
    empty: string[];
    unknown: string[];
    twice: string[];
  } | null>(null);

  const read = () => {
    const productOf = new Map(products.map((p) => [p.code.toUpperCase(), p.id]));
    const sizeOf = new Map(rows.map((r) => [r.variant.sku.toUpperCase(), r.variant.id]));
    const stocked = new Set(rows.flatMap((r) => [r.variant.id, r.variant.product.id]));
    const costs: Record<string, string> = {};
    const empty: string[] = [];
    const unknown: string[] = [];
    const twice: string[] = [];
    for (const line of text.split(/\r?\n/)) {
      const cells = line
        .split(line.includes('\t') ? '\t' : /[;,\s]+/)
        .map((c) => normalizeDigits(c).trim());
      const at = cells.findIndex(
        (c) => productOf.has(c.toUpperCase()) || sizeOf.has(c.toUpperCase()),
      );
      const number = (c: string) => /^\$?\s*\d+(\.\d+)?\s*\$?$/.test(c);
      if (at < 0) {
        // A code that is not ours: said, never skipped in silence.
        const code = cells.find((c) => /^[A-Za-z0-9]+(-[A-Za-z0-9]+)+$/.test(c));
        if (code && cells.some(number)) unknown.push(code);
        continue;
      }
      const code = cells[at]!.toUpperCase();
      const cost = cells.slice(at + 1).find(number);
      const cents = cost ? toMinorUnits(cost.replace(/[$\s]/g, ''), 'USD') : null;
      if (!cents || cents === '0') {
        unknown.push(`${code} (بلا كلفة)`);
        continue;
      }
      const id = productOf.get(code) ?? sizeOf.get(code)!;
      const amount = fromMinorUnits(cents, 'USD');
      if (costs[id] !== undefined && costs[id] !== amount) twice.push(code);
      costs[id] = amount;
      if (!stocked.has(id)) empty.push(code);
    }
    for (const id of Object.keys(costs)) if (!stocked.has(id)) delete costs[id];
    setResult({ matched: Object.keys(costs).length, empty, unknown, twice });
    // The same code with two costs is not ours to choose between.
    if (Object.keys(costs).length && twice.length === 0) {
      onCosts(costs);
      setText('');
    }
  };

  return (
    <details className="border-t border-stone/60 pt-3">
      <summary className="cursor-pointer font-bold">📋 الصق الكلف من ملف إكسل</summary>
      <p className="my-2 text-sm text-ink-muted">
        بالإكسل حدّد الجدول كله وانسخه، والصقه هون. السيستم بياخد من كل سطر كود المنتج وأول رقم
        بعده، وبيعبّي الكلف بالجدول تحت لتراجعها. ما بيتعدّل شي قبل ما تكبس «عدّل الكلفة».
      </p>
      <textarea
        dir="ltr"
        rows={4}
        className="w-full rounded-lg border border-stone bg-white px-3 py-2 font-mono text-sm outline-none focus:border-brand focus:ring-2 focus:ring-blush"
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="الكلف من الإكسل"
      />
      <Button className="mt-2" variant="secondary" disabled={!text.trim()} onClick={read}>
        اقرا الكلف
      </Button>
      {result && (
        <div className="mt-3 flex flex-col gap-2">
          <Alert tone={result.unknown.length || result.twice.length ? 'warn' : 'ok'}>
            {result.twice.length
              ? `ما تعبّى شي: في أكواد إلها كلفتين مختلفتين: ${result.twice.join('، ')}`
              : `تعبّت كلفة ${result.matched} — راجعهن تحت`}
          </Alert>
          {result.unknown.length > 0 && (
            <Alert>
              أكواد ما لقيتها ({result.unknown.length}): {result.unknown.slice(0, 30).join('، ')}
            </Alert>
          )}
          {result.empty.length > 0 && (
            <p className="text-sm text-ink-muted">
              {result.empty.length} منتج ما إله قطع بهالمواقع، فما في شي ينعدّل:{' '}
              <bdi dir="ltr">{result.empty.slice(0, 20).join(', ')}</bdi>
            </p>
          )}
        </div>
      )}
    </details>
  );
}

const when = new Intl.DateTimeFormat('ar-SY-u-nu-latn', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Damascus',
});

/** Who put which costs right, when and why; a list opens to each cost before and after. */
function CostLog({ nameOf }: { nameOf: (locationId: string) => string }) {
  const [open, setOpen] = useState<string | null>(null);
  const { data: log = [] } = useQuery({ queryKey: ['costs', 'log'], queryFn: api.costLog });
  const { data: lines = [] } = useQuery({
    queryKey: ['costs', 'log', open],
    queryFn: async () => api.costLogLines(open!),
    enabled: open !== null,
  });
  if (log.length === 0) return null;
  return (
    <>
      <h2 className="mt-8 mb-2 text-lg font-bold">سجل تعديلات الكلفة</h2>
      <Card className="overflow-x-auto p-0">
        <table className="w-full">
          <thead className="bg-blush text-sm text-ink-muted">
            <tr>
              <th className="p-3 text-start">الوقت</th>
              <th className="p-3 text-start">بواسطة</th>
              <th className="p-3 text-start">السبب</th>
              <th className="p-3 text-start">القطع</th>
              <th className="p-3 text-start">فرق القيمة</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {log.map((b) => (
              <Fragment key={b.batchId}>
                <tr className="border-t border-stone">
                  <td className="p-3 text-sm">{when.format(new Date(b.createdAt))}</td>
                  <td className="p-3">{b.createdByName ?? '—'}</td>
                  <td className="p-3">{b.reason}</td>
                  <td className="tabular p-3">{formatQuantity(b.pieces)}</td>
                  <td className="tabular p-3 font-semibold" dir="ltr">
                    {signed(BigInt(b.difference))}
                  </td>
                  <td className="p-2">
                    <Button
                      variant="ghost"
                      onClick={() => setOpen(open === b.batchId ? null : b.batchId)}
                    >
                      {open === b.batchId ? 'سكّر' : 'التفاصيل'}
                    </Button>
                  </td>
                </tr>
                {open === b.batchId &&
                  lines.map((l) => (
                    <tr
                      key={`${l.variant.id}-${l.locationId}`}
                      className="border-t border-stone/50 bg-surface text-sm"
                    >
                      <td className="p-2 ps-6" colSpan={2}>
                        {variantName(l.variant)}
                      </td>
                      <td className="p-2">{nameOf(l.locationId)}</td>
                      <td className="tabular p-2">{formatQuantity(l.quantity)}</td>
                      <td className="tabular p-2" colSpan={2}>
                        {formatMoney(l.oldUnitCost)} ← {formatMoney(l.newUnitCost)}
                      </td>
                    </tr>
                  ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
