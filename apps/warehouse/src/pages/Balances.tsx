import {
  Alert,
  Button,
  Card,
  Code,
  EmptyState,
  Field,
  Input,
  PageTitle,
  Select,
  useToast,
} from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { api, type AdjustmentReason, type Balance, type Variant } from '../api';
import {
  ADJUSTMENT_REASON,
  errorText,
  formatMoney,
  formatQuantity,
  formatRetail,
  normalizeDigits,
} from '../format';
import { PAGES } from '../help';
import { useVariantFilters } from '../stock-filters';
import { balancesQuery, can, myLocationsQuery, meQuery, shelvesQuery } from '../queries';

const route = getRouteApi('/app/balances');

export function BalancesPage() {
  const { locationId: selected } = route.useSearch();
  const navigate = useNavigate();
  const { data: user } = useQuery(meQuery);
  const { data: locations = [] } = useQuery(myLocationsQuery);
  const locationId = selected ?? locations[0]?.id;
  const { data: rows = [], isLoading } = useQuery({
    ...balancesQuery(locationId ?? ''),
    enabled: Boolean(locationId),
  });
  const { data: shelves = new Map<string, string>() } = useQuery({
    ...shelvesQuery(locationId ?? ''),
    enabled: Boolean(locationId),
  });
  const [status, setStatus] = useState<StockStatus>('');
  const [shelf, setShelf] = useState('');
  const showCost = can(user, 'inventory.cost.view');
  const canAdjust = can(user, 'inventory.adjust');
  // Whoever puts goods away: receiving or moving stock (ADR-025).
  const canShelve = can(user, 'inventory.receive') || can(user, 'inventory.transfer');
  const filters = useVariantFilters(rows.map((r) => r.variant));
  const shelfOf = (v: Variant) => shelves.get(v.product.id) ?? '';
  const shelfNames = [...new Set(shelves.values())].sort((a, b) =>
    a.localeCompare(b, 'ar', { numeric: true }),
  );
  const visible = rows.filter(
    ({ variant: v, balance: b }) =>
      filters.matches(v) &&
      matchesStatus(status, v, b) &&
      (!shelf || (shelf === NO_SHELF ? !shelfOf(v) : shelfOf(v) === shelf)),
  );
  const filtering = filters.filtering || Boolean(status) || Boolean(shelf);
  const clear = () => {
    filters.clear();
    setStatus('');
    setShelf('');
  };
  const total = visible.reduce((sum, r) => sum + r.balance.quantity, 0);
  const totalValue = visible.reduce((sum, r) => sum + Number(r.balance.valueBaseAmount ?? 0), 0);

  return (
    <>
      <PageTitle intro={PAGES.balances}>الأرصدة</PageTitle>
      <Card className="mb-4 grid gap-3 md:grid-cols-2">
        <Field label="الموقع">
          <Select
            value={locationId ?? ''}
            onChange={(e) =>
              void navigate({ to: '/balances', search: { locationId: e.target.value } })
            }
          >
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        {filters.searchField}
        <div className="grid gap-3 sm:grid-cols-2 md:col-span-2 lg:grid-cols-4">
          {filters.selectFields}
          <Field label="الحالة">
            <Select value={status} onChange={(e) => setStatus(e.target.value as StockStatus)}>
              {Object.entries(STOCK_STATUS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="الرف">
            <Select value={shelf} onChange={(e) => setShelf(e.target.value)}>
              <option value="">الكل</option>
              <option value={NO_SHELF}>بدون رف</option>
              {shelfNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="flex items-center justify-between gap-2 md:col-span-2">
          <p className="text-sm text-ink-muted">
            {filtering
              ? `${formatQuantity(visible.length)} من ${formatQuantity(rows.length)} مقاس`
              : `${formatQuantity(rows.length)} مقاس`}
          </p>
          {filtering && (
            <Button variant="ghost" onClick={clear}>
              مسح الفلاتر
            </Button>
          )}
        </div>
        {canShelve && filtering && visible.length > 0 && locationId && (
          <ShelveShown
            locationId={locationId}
            productIds={[...new Set(visible.map((r) => r.variant.product.id))]}
          />
        )}
      </Card>

      <Card className="overflow-x-auto p-0">
        <table className="w-full">
          <thead className="bg-blush text-sm text-ink-muted">
            <tr>
              <th className="p-3 text-start">المنتج</th>
              <th className="p-3 text-start">الصنف</th>
              <th className="p-3 text-start">الرف</th>
              <th className="p-3 text-start">الباركود</th>
              <th className="p-3 text-start">الكمية</th>
              <th className="p-3 text-start">المتاح</th>
              <th className="p-3 text-start">سعر المفرق</th>
              {showCost && <th className="p-3 text-start">متوسط التكلفة</th>}
              {showCost && <th className="p-3 text-start">القيمة</th>}
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {visible.map(({ variant: v, balance: b }) => (
              <BalanceRow
                key={v.id}
                variant={v}
                balance={b}
                locationId={locationId ?? ''}
                shelf={shelfOf(v)}
                canShelve={canShelve}
                showCost={showCost}
                canAdjust={canAdjust}
              />
            ))}
            {isLoading && (
              <tr>
                <td colSpan={9} className="p-6 text-center text-ink-muted">
                  جارٍ التحميل…
                </td>
              </tr>
            )}
            {!isLoading && visible.length === 0 && (
              <tr>
                <td colSpan={9} className="p-3">
                  {filtering ? (
                    <p className="p-3 text-center text-ink-muted">ما في نتائج بهالفلاتر</p>
                  ) : (
                    <EmptyState title="لا توجد قطع في هذا الموقع بعد">
                      الرصيد يزيد عندما تُدخل القطع بالمسح: «جرد افتتاحي» للبضاعة الموجودة أصلاً، أو
                      «استلام» للبضاعة الجديدة — من الصفحة الرئيسية.
                    </EmptyState>
                  )}
                </td>
              </tr>
            )}
          </tbody>
          {visible.length > 0 && (
            <tfoot className="border-t-2 border-stone bg-surface">
              <tr>
                <td colSpan={4} className="p-3 font-bold">
                  المجموع
                </td>
                <td className="tabular p-3 font-bold">{formatQuantity(total)}</td>
                <td colSpan={3} />
                {showCost && (
                  <td className="tabular p-3 font-bold">{formatMoney(String(totalValue))}</td>
                )}
                {showCost && <td />}
              </tr>
            </tfoot>
          )}
        </table>
      </Card>
    </>
  );
}

/** The shelf filter's «بدون رف»: a value no typed shelf can be. */
const NO_SHELF = '\u0000none';

/**
 * Everything the filters show goes on one shelf: the quick way to set shelves up — filter a
 * category or a colour, type «رف 3», apply. Shelves are per product, so all its sizes go.
 */
function ShelveShown({ locationId, productIds }: { locationId: string; productIds: string[] }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const save = useMutation({
    mutationFn: async () => api.setShelf({ locationId, productIds, shelf: name }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['shelves', locationId] });
      toast(
        name.trim()
          ? `${productIds.length} منتج صار على «${name.trim()}»`
          : `انشال الرف عن ${productIds.length} منتج`,
      );
      setName('');
    },
  });
  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-stone/60 pt-3 md:col-span-2">
      <div className="w-56">
        <Field label={`حط الظاهرين (${productIds.length} منتج) على رف`}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثل: رف 3" />
        </Field>
      </div>
      <Button variant="secondary" disabled={save.isPending} onClick={() => save.mutate()}>
        {name.trim() ? 'حطهم' : 'شيل الرف عنهم'}
      </Button>
      {save.error && <Alert>{errorText(save.error)}</Alert>}
    </div>
  );
}

/** A product's shelf here, changed in place; it is the same for all its sizes. */
function ShelfCell({
  locationId,
  productId,
  shelf,
  editable,
}: {
  locationId: string;
  productId: string;
  shelf: string;
  editable: boolean;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(shelf);
  const save = useMutation({
    mutationFn: async () => api.setShelf({ locationId, productIds: [productId], shelf: name }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['shelves', locationId] });
      setEditing(false);
    },
  });
  if (!editing) {
    return editable ? (
      <button
        type="button"
        onClick={() => {
          setName(shelf);
          setEditing(true);
        }}
        className={`rounded-lg px-2 py-1 text-start hover:bg-blush ${shelf ? 'font-semibold' : 'text-sm text-ink-muted'}`}
        title="لكل مقاسات هالمنتج بهالموقع"
      >
        {shelf || '+ رف'}
      </button>
    ) : (
      <span className="font-semibold">{shelf || '—'}</span>
    );
  }
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
        className="w-28"
        placeholder="رف 3"
      />
      <Button type="submit" variant="secondary" disabled={save.isPending}>
        حفظ
      </Button>
      {save.error && <span className="text-sm text-bad">{errorText(save.error)}</span>}
    </form>
  );
}

type StockStatus = '' | 'IN_STOCK' | 'EMPTY' | 'LOW' | 'NO_PRICE';

const STOCK_STATUS: Record<StockStatus, string> = {
  '': 'الكل',
  IN_STOCK: 'فيها قطع',
  LOW: 'قليلة (٣ أو أقل)',
  EMPTY: 'خالصة (صفر)',
  NO_PRICE: 'بدون سعر مفرق',
};

function matchesStatus(status: StockStatus, v: Variant, b: Balance): boolean {
  switch (status) {
    case 'IN_STOCK':
      return b.quantity > 0;
    case 'LOW':
      return b.quantity > 0 && b.quantity <= 3;
    case 'EMPTY':
      return b.quantity <= 0;
    case 'NO_PRICE':
      return v.prices.retailSyp === null && v.prices.retailLyd === null;
    default:
      return true;
  }
}

function BalanceRow({
  variant: v,
  balance: b,
  locationId,
  shelf,
  canShelve,
  showCost,
  canAdjust,
}: {
  variant: Variant;
  balance: Balance;
  locationId: string;
  shelf: string;
  canShelve: boolean;
  showCost: boolean;
  canAdjust: boolean;
}) {
  const [adjusting, setAdjusting] = useState(false);
  const columns = showCost ? 10 : 8;
  return (
    <>
      <tr className="border-t border-stone">
        <td className="p-3 font-medium">{v.product.nameAr}</td>
        <td className="p-3">{v.title}</td>
        <td className="p-2">
          <ShelfCell
            locationId={locationId}
            productId={v.product.id}
            shelf={shelf}
            editable={canShelve}
          />
        </td>
        <td className="p-3">
          <Code>{v.barcode}</Code>
        </td>
        <td className="tabular p-3 font-bold">{formatQuantity(b.quantity)}</td>
        <td className="tabular p-3">{formatQuantity(b.availableQuantity)}</td>
        <td className="tabular p-3">{formatRetail(v.prices)}</td>
        {showCost && <td className="tabular p-3">{formatMoney(b.averageCostBaseAmount)}</td>}
        {showCost && <td className="tabular p-3">{formatMoney(b.valueBaseAmount)}</td>}
        <td className="p-2">
          <div className="flex justify-end gap-1">
            <Link
              to="/movements"
              search={{ variantId: v.id, locationId }}
              className="rounded-lg px-2 py-1 text-sm text-ink-muted hover:bg-blush"
            >
              السجل
            </Link>
            {canAdjust && !adjusting && (
              <Button variant="ghost" onClick={() => setAdjusting(true)}>
                تعديل
              </Button>
            )}
          </div>
        </td>
      </tr>
      {adjusting && (
        <tr className="bg-blush">
          <td colSpan={columns} className="p-3">
            <AdjustForm
              variantId={v.id}
              locationId={locationId}
              onDone={() => setAdjusting(false)}
            />
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * A correction that is not a count, with a required reason (docs/inventory.md). Counting goes
 * through a stocktake so its evidence is kept. One idempotency key per form: a double click or a
 * retried request cannot adjust twice.
 */
function AdjustForm({
  variantId,
  locationId,
  onDone,
}: {
  variantId: string;
  locationId: string;
  onDone: () => void;
}) {
  const [delta, setDelta] = useState('');
  const [reasonCode, setReasonCode] = useState<AdjustmentReason | ''>('');
  const [note, setNote] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const queryClient = useQueryClient();
  const toast = useToast();

  const n = Number(normalizeDigits(delta));
  // Only a count difference adds stock; a gift says who got it (developer report F-03).
  const valid =
    Number.isInteger(n) &&
    n !== 0 &&
    reasonCode !== '' &&
    (n < 0 || reasonCode === 'COUNT_DIFFERENCE') &&
    (reasonCode !== 'GIFT' || note.trim().length > 0);

  const adjust = useMutation({
    mutationFn: async () =>
      api.adjust(
        {
          variantId,
          locationId,
          delta: n,
          reasonCode: reasonCode as AdjustmentReason,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        key,
      ),
    onSuccess: async (r) => {
      toast(
        r.status === 'PENDING'
          ? 'انبعت الطلب — ما بيتغير المخزون لحتى يوافق عليه شخص تاني'
          : 'تم التعديل',
      );
      await queryClient.invalidateQueries({ queryKey: ['balances'] });
      onDone();
    },
  });

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-ink-muted">
        لعدّ البضاعة استخدم «الجرد». غلطة بالاستلام بتنصلّح من صفحة الاستلام نفسه («تصحيح
        الاستلام»)، مش من هون. الزيادة، أو أكتر من 3 قطع أو 50 $، بتستنى موافقة شخص تاني — إلا إذا
        ما في غيرك بيقدر يوافق، فبتمشي فوراً.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-32">
          <Field label="التغيير (+ أو −)">
            <Input
              dir="ltr"
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
              placeholder="-2"
            />
          </Field>
        </div>
        <div className="w-56">
          <Field label="السبب (إلزامي)">
            <Select
              value={reasonCode}
              onChange={(e) => setReasonCode(e.target.value as AdjustmentReason)}
            >
              <option value="">— اختر —</option>
              {Object.entries(ADJUSTMENT_REASON)
                .filter(([k]) => (n < 0 || k === 'COUNT_DIFFERENCE') && k !== 'GIFT')
                .map(([k, r]) => (
                  <option key={k} value={k}>
                    {r.label}
                  </option>
                ))}
            </Select>
          </Field>
        </div>
        <div className="min-w-48 flex-1">
          <Field label={reasonCode === 'GIFT' ? 'لمين؟ (إلزامي)' : 'ملاحظة'}>
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        <Button disabled={!valid || adjust.isPending} onClick={() => adjust.mutate()}>
          حفظ التعديل
        </Button>
        <Button variant="ghost" onClick={onDone}>
          رجوع
        </Button>
      </div>
      {adjust.isError && <Alert>{errorText(adjust.error)}</Alert>}
    </div>
  );
}
