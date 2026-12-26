import type { Balance, ScanSession, Variant } from './api';
import { formatMoney, toUsdCents } from './format';

// Is a cost on a receipt a typo? It goes straight into the stock's value and the profit (F-07,
// ADR-034), so the receipt asks before it is confirmed.

/** What pieces already cost where the goods arrive, USD cents: by size, by product, by category. */
export interface StockCosts {
  variants: Map<string, bigint>;
  products: Map<string, bigint>;
  categories: Map<string, bigint>;
}

export function stockCosts(rows: readonly { variant: Variant; balance: Balance }[]): StockCosts {
  const variants = new Map<string, bigint>();
  const sums = { products: new Map<string, Sum>(), categories: new Map<string, Sum>() };
  for (const { variant, balance } of rows) {
    if (!balance.averageCostBaseAmount || balance.quantity <= 0) continue;
    const cost = BigInt(balance.averageCostBaseAmount);
    variants.set(variant.id, cost);
    add(sums.products, variant.product.id, cost, balance.quantity);
    add(sums.categories, variant.product.nameAr, cost, balance.quantity);
  }
  return { variants, products: average(sums.products), categories: average(sums.categories) };
}

type Sum = { value: bigint; pieces: bigint };
function add(sums: Map<string, Sum>, key: string, cost: bigint, quantity: number) {
  const s = sums.get(key) ?? { value: 0n, pieces: 0n };
  sums.set(key, { value: s.value + cost * BigInt(quantity), pieces: s.pieces + BigInt(quantity) });
}
const average = (sums: Map<string, Sum>) =>
  new Map([...sums].map(([key, s]) => [key, s.value / s.pieces]));

/** |a − b| is more than 15% of b. */
const far = (a: bigint, b: bigint) => (a < b ? b - a : a - b) * 100n > 15n * b;

/**
 * Lines whose cost looks wrong, each said in words: more than 15% from what the same size costs
 * here, or from the other sizes of its product on this receipt; or, for a size not here yet, less
 * than half of what its product costs here, or else its category («عقال» at 1 $ among those at 3 $).
 */
export function costOutliers(session: ScanSession, here: StockCosts): string[] {
  const usd = session.lines.map((l) =>
    l.unitCost
      ? BigInt(toUsdCents(l.unitCost.amount, l.unitCost.currency, l.unitCost.rateToBase))
      : null,
  );
  return session.lines.flatMap((l, i) => {
    const mine = usd[i];
    if (mine === null || mine === undefined) return [];
    const say = (words: string, other: bigint) => [
      `${l.variant.product.nameAr} ${l.variant.title}: ${formatMoney(mine.toString())} ${words} ${formatMoney(other.toString())}`,
    ];
    const same = here.variants.get(l.variant.id);
    if (same && far(mine, same)) return say('والموجود منو هون بـ', same);

    const others = usd.filter(
      (c, j): c is bigint =>
        j !== i && c !== null && session.lines[j]!.variant.product.id === l.variant.product.id,
    );
    const rest = others.length ? others.reduce((a, b) => a + b, 0n) / BigInt(others.length) : null;
    if (rest && far(mine, rest)) return say('وباقي قياساتها بالاستلام حوالي', rest);
    if (same) return [];

    const product = here.products.get(l.variant.product.id);
    if (product) return mine * 2n < product ? say('ونفس الموديل هون بحوالي', product) : [];
    const category = here.categories.get(l.variant.product.nameAr);
    return category && mine * 2n < category
      ? say(`ومتوسط «${l.variant.product.nameAr}» هون حوالي`, category)
      : [];
  });
}
