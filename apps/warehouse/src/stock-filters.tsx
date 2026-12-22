import { Chip, Field, Input, Select } from '@althobe/ui/components';
import { useState } from 'react';
import type { Variant } from './api';

const LETTER_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'XXXXL', 'XXXXXL'];

/** 52 before 54, S before M before XL; «3XL» with XXXL. Numbers first. */
export function bySize(a: string, b: string): number {
  const rank = (size: string) => {
    const s = size.trim().toUpperCase();
    if (/^\d+$/.test(s)) return Number(s);
    const n = /^([2-9])XL$/.exec(s);
    const at = LETTER_SIZES.indexOf(n ? `${'X'.repeat(Number(n[1]))}L` : s);
    return at < 0 ? 100_000 : 10_000 + at;
  };
  return rank(a) - rank(b) || a.localeCompare(b, 'ar', { numeric: true });
}

/** Asked of nearly every product; the other types (موديل السيف، ماركة العطر…) are one product's. */
const ALWAYS = ['SIZE', 'COLOUR', 'FABRIC'];

/**
 * Narrowing a list of sizes: by text, by product, by size, and by each option (اللون، القماش…).
 * The size comes right after the product. With many products listed, only the options they share
 * are offered until one is chosen; then all of its own. The choices come from the sizes given, so
 * no filter leads to an empty list. Used where stock is shown (الأرصدة), priced (تسعير المحل) and
 * picked without scanning (a shipment).
 */
export function useVariantFilters(variants: readonly Variant[]) {
  const [text, setText] = useState('');
  const [category, setCategory] = useState('');
  // One chosen value per option group, by group id.
  const [picked, setPicked] = useState<Record<string, string>>({});

  const categories = [...new Set(variants.map((v) => v.product.nameAr))].sort();
  const groupsOf = (product: string) => {
    const groups = new Map<string, { name: string; key: string | null; values: Set<string> }>();
    for (const v of variants) {
      if (product && v.product.nameAr !== product) continue;
      for (const o of v.options) {
        const g = groups.get(o.groupId) ?? { name: o.group, key: o.groupKey, values: new Set() };
        g.values.add(o.value);
        groups.set(o.groupId, g);
      }
    }
    const place = (key: string | null) => {
      const at = ALWAYS.indexOf(key ?? '');
      return at < 0 ? ALWAYS.length : at;
    };
    return new Map(
      [...groups]
        .filter(([, g]) => product || categories.length === 1 || ALWAYS.includes(g.key ?? ''))
        .sort(([, a], [, b]) => place(a.key) - place(b.key)),
    );
  };
  const groups = groupsOf(category);
  /** What was picked stays only where the newly chosen product has it. */
  const chooseCategory = (next: string) => {
    const offered = groupsOf(next);
    setCategory(next);
    setPicked((p) =>
      Object.fromEntries(
        Object.entries(p).filter(([id, value]) => offered.get(id)?.values.has(value)),
      ),
    );
  };

  const needle = text.trim().toLowerCase();
  const matches = (v: Variant) => {
    if (
      needle &&
      ![v.product.nameAr, v.product.code, v.sku, v.barcode, v.title].some((f) =>
        f.toLowerCase().includes(needle),
      )
    )
      return false;
    if (category && v.product.nameAr !== category) return false;
    for (const [groupId, value] of Object.entries(picked))
      if (value && !v.options.some((o) => o.groupId === groupId && o.value === value)) return false;
    return true;
  };

  const searchField = (
    <Field label="بحث" hint="بالاسم أو الباركود أو SKU أو القماش أو اللون أو القياس">
      <Input value={text} onChange={(e) => setText(e.target.value)} />
    </Field>
  );
  /** The products as buttons, each with how many pieces or sizes it has: one tap instead of a list. */
  const productChips = (countOf: (product: string) => number) => (
    <div className="flex flex-wrap gap-2">
      {categories.map((c) => (
        <Chip
          key={c}
          selected={category === c}
          onClick={() => chooseCategory(category === c ? '' : c)}
        >
          {c} <span className="tabular opacity-70">({countOf(c)})</span>
        </Chip>
      ))}
    </div>
  );
  const optionFields = (
    <>
      {[...groups].map(([groupId, g]) => (
        <Field key={groupId} label={g.name}>
          <Select
            value={picked[groupId] ?? ''}
            onChange={(e) => setPicked({ ...picked, [groupId]: e.target.value })}
          >
            <option value="">الكل</option>
            {[...g.values]
              .sort((x, y) =>
                g.key === 'SIZE' ? bySize(x, y) : x.localeCompare(y, 'ar', { numeric: true }),
              )
              .map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
          </Select>
        </Field>
      ))}
    </>
  );
  const selectFields = (
    <>
      <Field label="المنتج">
        <Select value={category} onChange={(e) => chooseCategory(e.target.value)}>
          <option value="">الكل</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </Field>
      {optionFields}
    </>
  );

  return {
    matches,
    /** The size chosen, or ''. */
    size: [...groups].map(([id, g]) => (g.key === 'SIZE' ? picked[id] : '')).find(Boolean) ?? '',
    filtering: Boolean(needle || category) || Object.values(picked).some(Boolean),
    clear: () => {
      setText('');
      setCategory('');
      setPicked({});
    },
    searchField,
    selectFields,
    optionFields,
    productChips,
  };
}
