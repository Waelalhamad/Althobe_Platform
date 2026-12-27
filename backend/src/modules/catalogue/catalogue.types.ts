import type { PriceList, UnitOfMeasure } from '@prisma/client';
import { rateToMicros, type Currency } from '../../shared/money.js';

// ADR-011: category (ثوب) → product (one design) → variant (one size of it).

/** One chosen option of a product or variant, e.g. القصة: سعودية. */
export interface VariantOption {
  groupId: string;
  /** Built-in types only (CUT, BUTTON, ZIPPER, SLEEVE, FABRIC, COLOUR, SIZE); null for added types. */
  groupKey: string | null;
  group: string;
  valueId: string;
  /** With what it details: "جوخ هندي مشخط". */
  value: string;
}

/** A selling price: minor units of `currency` (ADR-004). Crosses the wire as a string. */
export interface PriceView {
  amount: bigint;
  currency: string;
}

/**
 * ADR-012: retail in Syrian pounds (Syria) and Libyan dinars (Libya), wholesale in dollars. Each
 * key is one price list in one currency; the database checks the pairing too.
 */
export const PRICE_LISTS = {
  // ADR-027: retail in Syria is set in dollars; the store charges it in pounds (shopSypPrice).
  retailUsd: { list: 'RETAIL_USD', currency: 'USD' },
  retailSyp: { list: 'RETAIL_SYP', currency: 'SYP' },
  retailLyd: { list: 'RETAIL_LYD', currency: 'LYD' },
  wholesale: { list: 'WHOLESALE', currency: 'USD' },
} as const satisfies Record<string, { list: PriceList; currency: Currency }>;

export type PriceKey = keyof typeof PRICE_LISTS;
export const PRICE_KEYS = Object.keys(PRICE_LISTS) as PriceKey[];

export type Prices = Record<PriceKey, PriceView | null>;

/** ADR-027: a converted pound price is rounded up to this: 100 ل.س, in minor units. */
export const SYP_ROUNDING = 100_00n;

/**
 * ADR-027: what the store charges in Syrian pounds (minor units). A pound price typed by hand
 * wins; otherwise the dollar retail price at the owner's rate, rounded up to 100 ل.س so the store
 * never sells under the dollar price. Null: neither price, or no rate to convert with.
 */
export function shopSypPrice(prices: Prices, sypRate: string | null | undefined): bigint | null {
  if (prices.retailSyp) return prices.retailSyp.amount;
  if (!prices.retailUsd || !sypRate) return null;
  // cents × (pounds per dollar) = pound minor units (both currencies have 2 decimals).
  const minor = prices.retailUsd.amount * rateToMicros(sypRate);
  const step = SYP_ROUNDING * 1_000_000n;
  return ((minor + step - 1n) / step) * SYP_ROUNDING;
}

/**
 * ADR-036: what a customer paying in dollars pays, USD cents: the dollar price itself. Null when the
 * store charges a pound price typed by hand, or there is none: then the pounds are converted.
 */
export function dollarPrice(prices: Prices): bigint | null {
  return prices.retailSyp ? null : (prices.retailUsd?.amount ?? null);
}

/** One sub-category a split fills: one value of the option type it turns into categories. */
export interface SplitPart {
  valueId: string;
  /** The value's name, which becomes the sub-category's: سفاري. */
  nameAr: string;
  /** The sub-category, or null while only previewing a new one. */
  categoryId: string | null;
  /** A sub-category of this name already existed and is reused. */
  existing: boolean;
  products: number;
  /** Pieces in stock across every location; they move with their products. */
  pieces: number;
}

export interface SplitResult {
  dryRun: boolean;
  /** The option type that becomes sub-categories. */
  group: string;
  parts: SplitPart[];
  /** Products without a value of the type («بدون»): they stay in the category. */
  staying: number;
}

/** Everything a scan screen needs to show about a variant (one size of a product). */
export interface VariantView {
  id: string;
  sku: string;
  barcode: string;
  isActive: boolean;
  /** The product's design options, then the size; in type order. */
  options: VariantOption[];
  /** The option values joined: "سعودية · ملكي · جوخ هندي مشخط · أبيض · 56". */
  title: string;
  /** The SIZE value, printed large on labels; null if the category has no size type. */
  size: string | null;
  /** Effective selling prices: this size's own price, else the product's (ADR-009). */
  prices: Prices;
  /** Which of `prices` are this size's own rather than the product's. */
  ownPrices: Record<PriceKey, boolean>;
  /** The product's main photo (ADR-010); null if it has none. */
  photoId: string | null;
  product: {
    id: string;
    /** The product's SKU base, e.g. THB-SA-RY-MD-SN-JHST-WH. */
    code: string;
    /** The category's name, e.g. ثوب. */
    nameAr: string;
    nameEn: string | null;
    /** The design: "سعودية · ملكي · … · أبيض". */
    title: string;
    categoryId: string;
    unitOfMeasure: UnitOfMeasure;
    /** False when the product or its category is stopped. */
    isActive: boolean;
  };
}

export interface CategoryView {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  parentId: string | null;
  sortOrder: number;
  isActive: boolean;
  unitOfMeasure: UnitOfMeasure;
  /** The option types its products are made with, in type order. */
  groupIds: string[];
  productCount: number;
}

export interface ProductView {
  id: string;
  code: string;
  isActive: boolean;
  category: { id: string; code: string; nameAr: string; isActive: boolean };
  /** One per non-size option type, in type order. */
  options: VariantOption[];
  /** "سعودية · ملكي · … · أبيض". */
  title: string;
  prices: Prices;
  mainPhotoId: string | null;
  /** Sizes (variants) not deleted. */
  variantCount: number;
}

export interface OptionValueView {
  id: string;
  /** The value this one details (جوخ هندي for مشخط); null at the top. */
  parentId: string | null;
  valueAr: string;
  /** Short Latin code the SKU is built from. */
  code: string;
  sortOrder: number;
  isActive: boolean;
}

export interface OptionGroupView {
  id: string;
  key: string | null;
  nameAr: string;
  sortOrder: number;
  isActive: boolean;
  values: OptionValueView[];
}
