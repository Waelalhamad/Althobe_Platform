import {
  Alert,
  Button,
  Card,
  Chip,
  Code,
  ConfirmButton,
  DangerZone,
  EmptyState,
  Field,
  Input,
  NextStep,
  PageTitle,
  Select,
  useToast,
} from '@althobe/ui/components';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import {
  api,
  PRICE_KEYS,
  type Category,
  type OptionGroup,
  type PriceKey,
  type Product,
  type SplitResult,
} from '../api';
import { errorText, formatPrice, formatQuantity, fromMinorUnits, PRICE_META } from '../format';
import { PAGES } from '../help';
import { PhotoThumb } from '../photo';
import {
  can,
  categoriesQuery,
  meQuery,
  optionGroupsQuery,
  productsQuery,
  variantsQuery,
} from '../queries';
import { categoryPath, categoryTree } from './Categories';
import { TermHint } from './Help';
import { useNoResult } from '../usage';
import {
  EditableAmount,
  GroupPicker,
  MAX_COMBINATIONS,
  EMPTY_PRICES,
  PriceFields,
  pricesValid,
  typedPrices,
  type PriceTexts,
  useCatalogueRefresh,
  useChosen,
} from './catalogue-parts';

const route = getRouteApi('/app/categories/$categoryId');

const isSize = (g: OptionGroup) => g.key === 'SIZE';

export function CategoryPage() {
  const { categoryId } = route.useParams();
  const { data: user } = useQuery(meQuery);
  const { data: categories = [] } = useQuery(categoriesQuery);
  const { data: groups = [] } = useQuery(optionGroupsQuery);
  const { data: products = [], isLoading: productsLoading } = useQuery(productsQuery(categoryId));
  const category = categories.find((c) => c.id === categoryId);
  const categoryGroups = groups.filter((g) => category?.groupIds.includes(g.id));
  const canWrite = can(user, 'products.write');
  const canPrice = can(user, 'prices.write');
  const { edit: editFromList } = route.useSearch();
  const [editing, setEditing] = useState(Boolean(editFromList));

  return (
    <>
      <PageTitle
        intro={PAGES.category}
        actions={
          <>
            {canWrite && category && !editing && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                ✏️ تعديل التصنيف
              </Button>
            )}
            <Link to="/labels" search={{ categoryId, productIds: undefined }}>
              <Button variant="secondary">طباعة الملصقات</Button>
            </Link>
          </>
        }
      >
        {category ? categoryPath(categories, category.id) : '…'} <Code>{category?.code}</Code>
      </PageTitle>
      <Link to="/products" className="mb-4 inline-block text-sm text-brand underline">
        ← كل التصنيفات
      </Link>

      {category && !category.isActive && (
        <div className="mb-4">
          <Alert tone="warn">
            هذا التصنيف موقوف: منتجاته لا تُستلم ولا تُباع، ولا تُضاف منتجات جديدة حتى يُعاد تفعيله.
          </Alert>
        </div>
      )}

      {canWrite && category && editing && (
        <CategorySettings
          category={category}
          categories={categories}
          groups={groups}
          onClose={() => setEditing(false)}
        />
      )}
      {canWrite && category?.isActive && (
        <ProductBuilder categoryId={categoryId} groups={categoryGroups} canPrice={canPrice} />
      )}
      <ProductsTable
        groups={categoryGroups}
        products={products}
        loading={productsLoading}
        canPrice={canPrice}
        storageKey={categoryId}
      />
      {products.length > 0 && (
        <NextStep
          action={
            <Link
              to="/labels"
              search={{ categoryId, productIds: undefined }}
              className="rounded-lg bg-brand px-4 py-2 font-semibold text-white hover:bg-brand-dark"
            >
              طباعة الملصقات ←
            </Link>
          }
        >
          ضع الأسعار في الجدول (واضغط على المنتج لإضافة صوره)، ثم اطبع ملصقات هذا التصنيف.
        </NextStep>
      )}
      {canWrite && category && <CategoryDanger category={category} />}
    </>
  );
}

/** Stop, restart or delete the category, at the bottom of its page. */
function CategoryDanger({ category }: { category: Category }) {
  const refresh = useCatalogueRefresh();
  const navigate = useNavigate();
  const toast = useToast();
  const update = useMutation({
    mutationFn: async (isActive: boolean) => api.updateCategory(category.id, { isActive }),
    onSuccess: async (_, isActive) => {
      toast(isActive ? 'أُعيد تفعيل التصنيف' : 'أُوقف التصنيف — منتجاته لا تُستلم ولا تُباع');
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async () => api.deleteCategory(category.id),
    onSuccess: async () => {
      toast(`حُذف التصنيف «${category.nameAr}»`);
      await refresh();
      await navigate({ to: '/products' });
    },
  });
  return (
    <DangerZone note="الإيقاف يوقف استلام وبيع كل منتجاته ويحفظ تاريخها، ويمكن إعادته. الحذف فقط لتصنيف لم يدخل أي من منتجاته المخزون، وليس داخله تصنيفات فرعية.">
      <Button
        variant="secondary"
        disabled={update.isPending}
        onClick={() => update.mutate(!category.isActive)}
      >
        {category.isActive ? 'إيقاف التصنيف' : 'إعادة تفعيل التصنيف'}
      </Button>
      <ConfirmButton variant="danger" disabled={remove.isPending} onConfirm={() => remove.mutate()}>
        حذف التصنيف
      </ConfirmButton>
      {(update.isError || remove.isError) && (
        <div className="w-full">
          <Alert>{errorText(update.error ?? remove.error)}</Alert>
        </div>
      )}
    </DangerZone>
  );
}

/**
 * Pick values per option type and the sizes: one product per design, one size each. Designs and
 * sizes that already exist are not made twice.
 */
function ProductBuilder({
  categoryId,
  groups,
  canPrice,
}: {
  categoryId: string;
  groups: OptionGroup[];
  canPrice: boolean;
}) {
  const refresh = useCatalogueRefresh();
  const toast = useToast();
  const { data: variants = [] } = useQuery(variantsQuery({ categoryId }));
  const { chosen, toggle, setAll } = useChosen();
  // Types left out of these designs («بدون»): a thobe has buttons or a zip, not both.
  const [skipped, setSkipped] = useState<string[]>([]);
  const [prices, setPrices] = useState<PriceTexts>(EMPTY_PRICES);

  const designGroups = groups.filter((g) => !isSize(g) && !skipped.includes(g.id));
  const used = groups.filter((g) => !skipped.includes(g.id));
  const sizeGroup = groups.find(isSize);
  const designs = designGroups.reduce<string[][]>(
    (acc, g) => acc.flatMap((combo) => (chosen[g.id] ?? []).map((id) => [...combo, id])),
    [[]],
  );
  const sizes = sizeGroup ? (chosen[sizeGroup.id] ?? []) : [''];
  const total = groups.length ? designs.length * sizes.length : 0;

  // What exists already: "<design value ids>|<size value id>".
  const existing = new Set(
    variants.map((v) => {
      const size = v.options.find((o) => o.groupKey === 'SIZE')?.valueId ?? '';
      const design = v.options.filter((o) => o.groupKey !== 'SIZE').map((o) => o.valueId);
      return `${[...design].sort().join(',')}|${size}`;
    }),
  );
  const already =
    total > MAX_COMBINATIONS
      ? 0
      : designs
          .flatMap((d) => sizes.map((s) => `${[...d].sort().join(',')}|${s}`))
          .filter((k) => existing.has(k)).length;
  const fresh = total - already;

  const generate = useMutation({
    mutationFn: async () => {
      const typed = typedPrices(prices);
      return api.generateProducts(categoryId, {
        selections: used.map((g) => ({ groupId: g.id, valueIds: chosen[g.id] ?? [] })),
        ...(typed ? { prices: typed } : {}),
      });
    },
    onSuccess: async (result) => {
      toast(
        `أُنشئ ${result.created.length} مقاس في ${result.products.length} منتج — التالي: الأسعار في الجدول بالأسفل`,
      );
      await refresh();
    },
  });

  return (
    <Card>
      <h2 className="mb-1 text-lg font-bold">
        إضافة منتجات <TermHint term="product" />
      </h2>
      <p className="mb-4 text-sm text-ink-muted">
        اختر من كل نوع قيمة أو أكثر، ثم المقاسات. يُنشأ منتج لكل تصميم، وداخله مقاس لكل قياس اخترته،
        ولكل مقاس باركود خاص. الموجود لا يتكرر. نوع لا يخص هذه التصاميم (مثل السحاب لثوب بأزرار)
        اختر له «بدون».
      </p>
      {groups.length === 0 && (
        <Alert tone="warn">لم تُحدَّد أنواع خيارات لهذا التصنيف — اخترها من «تعديل التصنيف».</Alert>
      )}
      <div className="flex flex-col gap-4">
        {groups.map((g) => (
          <GroupPicker
            key={g.id}
            group={g}
            chosen={chosen[g.id] ?? []}
            onToggle={(valueId) => toggle(g.id, valueId)}
            onSetAll={(ids) => setAll(g.id, ids)}
            skipped={skipped.includes(g.id)}
            onSkip={
              isSize(g)
                ? undefined
                : (on) => setSkipped((s) => (on ? [...s, g.id] : s.filter((id) => id !== g.id)))
            }
          />
        ))}
      </div>

      {canPrice && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <PriceFields values={prices} onChange={setPrices} />
          <span className="pb-2 text-sm text-ink-muted">
            أسعار المنتجات الجديدة — اختياري، يمكن التسعير لاحقاً
          </span>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-stone pt-4">
        <Button
          size="lg"
          disabled={
            fresh === 0 || total > MAX_COMBINATIONS || !pricesValid(prices) || generate.isPending
          }
          onClick={() => generate.mutate()}
        >
          {fresh > 0 ? `إنشاء ${fresh} مقاس` : 'إنشاء المنتجات'}
        </Button>
        <span className="text-ink-muted">
          {total === 0
            ? 'اختر من كل نوع قيمة واحدة على الأقل، أو «بدون»'
            : `${designs.length} تصميم × ${sizes.length} مقاس${already ? ` · ${already} موجود مسبقاً` : ''}`}
        </span>
        {total > MAX_COMBINATIONS && (
          <span className="font-medium text-bad">
            الحد {MAX_COMBINATIONS} في المرة الواحدة — قلّل الاختيارات
          </span>
        )}
        {total > 100 && total <= MAX_COMBINATIONS && (
          <span className="font-medium text-warn">عدد كبير — تأكد أنك تصنع كل هذه التصاميم</span>
        )}
        {generate.isSuccess && (
          <span className="text-ok">
            أُنشئ {generate.data.created.length} مقاس في {generate.data.products.length} منتج
          </span>
        )}
      </div>
      {generate.isError && (
        <div className="mt-3">
          <Alert>{errorText(generate.error)}</Alert>
        </div>
      )}
    </Card>
  );
}

/** '' = all; a price key = products missing that price; 'complete' = every price set. */
type PriceFilter = '' | PriceKey | 'complete';

/** Filters survive leaving the page and coming back (per tab); storage may be unavailable. */
function useRemembered<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = sessionStorage.getItem(key);
      return saved ? (JSON.parse(saved) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = (next: T) => {
    setValue(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Not remembered; the filter still works.
    }
  };
  return [value, set] as const;
}

/**
 * Products with a filter per option type, a search, and price state. `showCategory` is the
 * all-products list: it adds the category column and a category filter.
 */
export function ProductsTable({
  groups,
  products,
  loading,
  canPrice,
  storageKey,
  showCategory = false,
}: {
  groups: OptionGroup[];
  products: Product[];
  loading: boolean;
  canPrice: boolean;
  storageKey: string;
  showCategory?: boolean;
}) {
  const refresh = useCatalogueRefresh();
  const [filters, setFilters] = useRemembered<Record<string, string>>(`pf:${storageKey}`, {});
  const [search, setSearch] = useRemembered(`ps:${storageKey}`, '');
  const [price, setPrice] = useRemembered<PriceFilter>(`pp:${storageKey}`, '');
  const [categoryId, setCategoryId] = useRemembered(`pc:${storageKey}`, '');
  const designGroups = groups.filter(
    (g) => !isSize(g) && products.some((p) => p.options.some((o) => o.groupId === g.id)),
  );
  // A type left out of a design reads «بدون», the word used when building it.
  const valueOf = (p: Product, groupId: string) =>
    p.options.find((o) => o.groupId === groupId)?.value ?? 'بدون';
  const categories = [...new Map(products.map((p) => [p.category.id, p.category])).values()];
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visible = products.filter(
    (p) =>
      (!categoryId || p.category.id === categoryId) &&
      Object.entries(filters).every(
        ([groupId, value]) => !value || valueOf(p, groupId) === value,
      ) &&
      (price === '' ||
        // The hand-typed pound price is an exception (ADR-027): complete does not need it.
        (price === 'complete'
          ? PRICE_KEYS.every((k) => k === 'retailSyp' || p.prices[k])
          : !p.prices[price])) &&
      words.every((w) => `${p.title} ${p.code} ${p.category.nameAr}`.toLowerCase().includes(w)),
  );
  const filtered = Boolean(
    categoryId || search.trim() || price || Object.values(filters).some(Boolean),
  );
  useNoResult(filtered && !loading && visible.length === 0);
  const clear = () => {
    setFilters({});
    setSearch('');
    setPrice('');
    setCategoryId('');
  };
  const savePrice = (product: Product, list: PriceKey) => async (amount: string | null) => {
    await api.setProductPrices({ productIds: [product.id], [list]: amount });
    await refresh();
  };
  const columns = (showCategory ? 5 : 4) + PRICE_KEYS.length;

  return (
    <Card className="mt-4 overflow-x-auto p-0">
      <div className="flex flex-wrap items-end gap-3 p-3">
        <h2 className="w-full text-lg font-bold">{showCategory ? 'كل المنتجات' : 'المنتجات'}</h2>
        <div className="w-48">
          <Field label="بحث">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="اسم أو رمز"
            />
          </Field>
        </div>
        {showCategory && categories.length > 1 && (
          <div className="w-36">
            <Field label="التصنيف">
              <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">الكل</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        {designGroups.map((g) => {
          const values = [...new Set(products.map((p) => valueOf(p, g.id)))].sort((a, b) =>
            a.localeCompare(b, 'ar'),
          );
          if (values.length < 2) return null;
          return (
            <div key={g.id} className="w-36">
              <Field label={g.nameAr}>
                <Select
                  value={filters[g.id] ?? ''}
                  onChange={(e) => setFilters({ ...filters, [g.id]: e.target.value })}
                >
                  <option value="">الكل</option>
                  {values.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          );
        })}
        <div className="w-36">
          <Field label="السعر">
            <Select value={price} onChange={(e) => setPrice(e.target.value as PriceFilter)}>
              <option value="">الكل</option>
              {PRICE_KEYS.map((key) => (
                <option key={key} value={key}>
                  بلا {PRICE_META[key].short}
                </option>
              ))}
              <option value="complete">كل الأسعار موجودة</option>
            </Select>
          </Field>
        </div>
        {filtered && (
          <Button variant="ghost" onClick={clear}>
            مسح الفلاتر
          </Button>
        )}
        <span className="ms-auto pb-2 text-sm text-ink-muted">
          {visible.length} من {products.length} منتج
        </span>
        {visible.length > 0 && (
          <Link
            to="/labels"
            search={{
              categoryId: visible[0]?.category.id,
              productIds: visible.map((p) => p.id).join(','),
            }}
          >
            <Button variant="secondary">طباعة ملصقات المعروض ({visible.length})</Button>
          </Link>
        )}
      </div>
      {canPrice && visible.length > 0 && <BulkProductPrices products={visible} />}
      <table className="w-full">
        <thead className="bg-blush text-sm text-ink-muted">
          <tr>
            <th className="w-16 p-3" />
            {showCategory && <th className="p-3 text-start">التصنيف</th>}
            <th className="p-3 text-start">التصميم</th>
            <th className="p-3 text-start">
              الرمز <TermHint term="sku" />
            </th>
            <th className="p-3 text-start">
              المقاسات <TermHint term="size" />
            </th>
            {PRICE_KEYS.map((key) => (
              <th key={key} className="p-3 text-start">
                {PRICE_META[key].short} <TermHint term={PRICE_META[key].term} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visible.map((p) => (
            <tr key={p.id} className={`border-t border-stone ${p.isActive ? '' : 'opacity-50'}`}>
              <td className="p-2">
                <PhotoThumb id={p.mainPhotoId} size={44} />
              </td>
              {showCategory && (
                <td className="p-3 text-sm">
                  <Link
                    to="/categories/$categoryId"
                    params={{ categoryId: p.category.id }}
                    className="text-brand"
                  >
                    {p.category.nameAr}
                  </Link>
                </td>
              )}
              <td className="p-3">
                <Link
                  to="/products/$productId"
                  params={{ productId: p.id }}
                  className="font-medium text-brand"
                >
                  {p.title || p.category.nameAr}
                </Link>
                {!p.isActive && <span className="ms-2 text-sm text-warn">موقوف</span>}
              </td>
              <td className="p-3">
                <Code>{p.code}</Code>
              </td>
              <td className="tabular p-3">{p.variantCount}</td>
              {PRICE_KEYS.map((list) => (
                <td key={list} className="tabular p-3">
                  <EditableAmount
                    text={formatPrice(p.prices[list])}
                    initial={
                      p.prices[list]
                        ? fromMinorUnits(p.prices[list].amount, PRICE_META[list].currency)
                        : ''
                    }
                    label={PRICE_META[list].label}
                    currency={PRICE_META[list].currency}
                    editable={canPrice}
                    muted={!p.prices[list]}
                    onSave={savePrice(p, list)}
                  />
                </td>
              ))}
            </tr>
          ))}
          {loading && (
            <tr>
              <td colSpan={columns} className="p-6 text-center text-ink-muted">
                جارٍ التحميل…
              </td>
            </tr>
          )}
          {!loading && products.length > 0 && visible.length === 0 && (
            <tr>
              <td colSpan={columns} className="p-6 text-center text-ink-muted">
                لا منتجات تطابق الفلاتر —{' '}
                <button type="button" className="text-brand underline" onClick={clear}>
                  مسح الفلاتر
                </button>
              </td>
            </tr>
          )}
          {!loading && products.length === 0 && !showCategory && (
            <tr>
              <td colSpan={columns} className="p-3">
                <EmptyState title="لا توجد منتجات في هذا التصنيف بعد">
                  في «إضافة منتجات» أعلاه اختر من كل نوع قيمة أو أكثر، ثم المقاسات، واضغط «إنشاء».
                  يُنشأ كل تصميم كمنتج، وداخله مقاساته بباركود لكل مقاس.
                </EmptyState>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Card>
  );
}

/** Same price for every product the filters show; an empty field leaves that price alone. */
function BulkProductPrices({ products }: { products: Product[] }) {
  const refresh = useCatalogueRefresh();
  const [prices, setPrices] = useState<PriceTexts>(EMPTY_PRICES);
  const typed = typedPrices(prices);
  const toast = useToast();

  const apply = useMutation({
    mutationFn: async () =>
      api.setProductPrices({ productIds: products.map((p) => p.id), ...typed }),
    onSuccess: async () => {
      toast(`تم تسعير ${products.length} منتج`);
      setPrices(EMPTY_PRICES);
      await refresh();
    },
  });

  return (
    <div className="mx-3 mb-3 flex flex-wrap items-end gap-3 rounded-lg bg-blush p-3">
      <span className="pb-2 font-medium">تسعير المنتجات المعروضة ({products.length}):</span>
      <PriceFields values={prices} onChange={setPrices} />
      <ConfirmButton
        disabled={!typed || !pricesValid(prices) || apply.isPending}
        onConfirm={() => apply.mutate()}
      >
        تعيين السعر لـ {products.length} منتج
      </ConfirmButton>
      {apply.isError && <span className="pb-2 text-bad">{errorText(apply.error)}</span>}
    </div>
  );
}

/** Rename, recode, move in the tree, choose the option types. */
function CategorySettings({
  category,
  categories,
  groups,
  onClose,
}: {
  category: Category;
  categories: Category[];
  groups: OptionGroup[];
  onClose: () => void;
}) {
  const refresh = useCatalogueRefresh();
  const toast = useToast();
  const [nameAr, setNameAr] = useState(category.nameAr);
  const [code, setCode] = useState(category.code);
  const [parentId, setParentId] = useState(category.parentId ?? '');
  const [groupIds, setGroupIds] = useState(category.groupIds);
  // Hidden types stay listed only while the category still has them.
  const offered = groups.filter((g) => g.isActive || category.groupIds.includes(g.id));
  // Not under itself or its own branch.
  const inBranch = (id: string) => {
    for (
      let p = categories.find((x) => x.id === id);
      p;
      p = categories.find((x) => x.id === p.parentId)
    ) {
      if (p.id === category.id) return true;
    }
    return false;
  };
  const parents = categoryTree(categories).filter(
    ({ category: c, level }) => level < 2 && !inBranch(c.id),
  );

  const update = useMutation({
    mutationFn: async (patch: Parameters<typeof api.updateCategory>[1]) =>
      api.updateCategory(category.id, patch),
    onSuccess: async () => {
      toast('تم حفظ التصنيف');
      onClose();
      await refresh();
    },
  });

  return (
    <Card className="mb-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="اسم التصنيف">
          <Input value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <Field label="الرمز" hint="أول جزء من SKU — للمنتجات الجديدة فقط">
          <Input dir="ltr" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        </Field>
        <Field label="داخل تصنيف">
          <Select value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">— تصنيف رئيسي —</option>
            {parents.map(({ category: c }) => (
              <option key={c.id} value={c.id}>
                {categoryPath(categories, c.id)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="mt-4">
        <span className="text-sm font-medium text-ink-muted">أنواع الخيارات لمنتجاته</span>
        <div className="mt-1 flex flex-wrap gap-2">
          {offered.map((g) => (
            <Chip
              key={g.id}
              selected={groupIds.includes(g.id)}
              onClick={() =>
                setGroupIds((ids) =>
                  ids.includes(g.id) ? ids.filter((id) => id !== g.id) : [...ids, g.id],
                )
              }
            >
              {g.nameAr}
            </Chip>
          ))}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          disabled={!nameAr.trim() || !code.trim() || groupIds.length === 0 || update.isPending}
          onClick={() =>
            update.mutate({
              nameAr: nameAr.trim(),
              groupIds,
              ...(code.trim() !== category.code ? { code: code.trim() } : {}),
              ...((parentId || null) !== category.parentId ? { parentId: parentId || null } : {}),
            })
          }
        >
          حفظ
        </Button>
        <Button variant="ghost" onClick={onClose}>
          إغلاق
        </Button>
      </div>
      {update.isError && (
        <div className="mt-3">
          <Alert>{errorText(update.error)}</Alert>
        </div>
      )}
      <SplitCategory
        category={category}
        groups={groups.filter((g) => category.groupIds.includes(g.id) && g.key !== 'SIZE')}
        onDone={onClose}
      />
    </Card>
  );
}

/**
 * Turns one option type into sub-categories (موديل الطقم → سفاري، رسمي…): first says what would
 * move where, then does it. Barcodes, SKUs, stock and prices stay with each product.
 */
function SplitCategory({
  category,
  groups,
  onDone,
}: {
  category: Category;
  groups: OptionGroup[];
  onDone: () => void;
}) {
  const refresh = useCatalogueRefresh();
  const toast = useToast();
  const [groupId, setGroupId] = useState('');
  const [preview, setPreview] = useState<SplitResult | null>(null);

  const look = useMutation({
    mutationFn: async (id: string) => api.splitCategory(category.id, { groupId: id, dryRun: true }),
    onSuccess: setPreview,
  });
  const split = useMutation({
    mutationFn: async () => api.splitCategory(category.id, { groupId }),
    onSuccess: async (r) => {
      toast(
        `صار في ${formatQuantity(r.parts.length)} تصنيف داخلي تحت «${category.nameAr}» — الباركودات والمخزون ما تغيروا`,
      );
      onDone();
      await refresh();
    },
  });
  if (!groups.length) return null;

  return (
    <div className="mt-6 border-t border-stone pt-4">
      <h3 className="font-bold">حوّل خيار لتصنيفات داخلية</h3>
      <p className="mt-1 text-sm text-ink-muted">
        مثلاً «موديل الطقم»: بيصير تحت «{category.nameAr}» تصنيف داخلي لكل قيمة (سفاري، رسمي…)، وكل
        منتج بينتقل لتصنيفو وبينشال منو هالخيار. الباركود و SKU والمخزون والأسعار والصور بيضلّوا متل
        ما هنن، والملصقات المطبوعة بتضل صالحة.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="w-56">
          <Field label="الخيار">
            <Select
              value={groupId}
              onChange={(e) => {
                setGroupId(e.target.value);
                setPreview(null);
                if (e.target.value) look.mutate(e.target.value);
              }}
            >
              <option value="">— اختر —</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
      {look.isPending && <p className="mt-3 text-sm text-ink-muted">جارٍ الحساب…</p>}
      {preview && preview.dryRun && (
        <div className="mt-3">
          <table className="w-full max-w-xl text-sm">
            <thead className="bg-blush text-ink-muted">
              <tr>
                <th className="p-2 text-start">التصنيف الداخلي</th>
                <th className="p-2 text-start">المنتجات</th>
                <th className="p-2 text-start">القطع بالمخزون</th>
              </tr>
            </thead>
            <tbody>
              {preview.parts.map((p) => (
                <tr key={p.valueId} className="border-t border-stone">
                  <td className="p-2 font-medium">
                    {category.nameAr} › {p.nameAr}
                    {p.existing && <span className="text-ink-muted"> (موجود من قبل)</span>}
                  </td>
                  <td className="tabular p-2">{formatQuantity(p.products)}</td>
                  <td className="tabular p-2">{formatQuantity(p.pieces)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {preview.staying > 0 && (
            <p className="mt-2 text-sm text-ink-muted">
              {formatQuantity(preview.staying)} منتج ما إلو «{preview.group}» — بيضل بـ «
              {category.nameAr}» نفسو.
            </p>
          )}
          <div className="mt-3">
            <ConfirmButton disabled={split.isPending} onConfirm={() => split.mutate()}>
              حوّل «{preview.group}» لتصنيفات داخلية
            </ConfirmButton>
          </div>
        </div>
      )}
      {(look.isError || split.isError) && (
        <div className="mt-3">
          <Alert>{errorText(look.error ?? split.error)}</Alert>
        </div>
      )}
    </div>
  );
}
