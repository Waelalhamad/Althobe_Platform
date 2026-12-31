import type { Currency } from '../../shared/money.js';

/** سند قبض · سند صرف · تحويل · صرافة · قيد يومية · قيد مخزون · إعادة تقييم · قيد عكسي */
export const VOUCHER_TYPES = [
  'RECEIPT',
  'PAYMENT',
  'TRANSFER',
  'EXCHANGE',
  'JOURNAL',
  'INVENTORY',
  'REVALUATION',
  'REVERSAL',
  // A closed POS shift (ADR-014).
  'RETAIL',
  // An approved pay sheet: the period's salary expense (ADR-015).
  'PAYROLL',
  // A sale or credit note on account: wholesale, the store's على الحساب (ADR-016).
  'INVOICE',
] as const;
export type VoucherType = (typeof VOUCHER_TYPES)[number];

/** One company, two countries (ADR-013): every line says which one it belongs to. */
export const BRANCHES = ['SY', 'LY'] as const;
export type Branch = (typeof BRANCHES)[number];

export type AccountKind = 'GENERAL' | 'CASH' | 'INVENTORY';

/** The accounts code posts to by itself. */
export type SystemRole =
  | 'CASH_PARENT'
  | 'INVENTORY_PARENT'
  | 'INVENTORY_TRANSIT'
  | 'RECEIVABLE'
  | 'PAYABLE'
  | 'CAPITAL'
  | 'OWNER_CURRENT'
  | 'RETAINED'
  | 'OPENING_EQUITY'
  | 'COGS'
  | 'DAMAGE'
  | 'STOCK_ADJUSTMENT'
  | 'FX_REALIZED'
  | 'FX_UNREALIZED'
  // The store drawer, one account per currency, and its counted differences (ADR-014).
  | 'STORE_CASH_SYP'
  | 'STORE_CASH_USD'
  | 'STORE_CASH_TRY'
  | 'CASH_OVER_SHORT'
  // The shop's Sham Cash wallet (ADR-036).
  | 'SHAM_CASH_SYP'
  | 'SHAM_CASH_USD'
  | 'RETAIL_SALES_SY'
  | 'SALES_RETURNS'
  // Payroll (ADR-015). Advances and salaries owed are posted by the payroll module only.
  | 'EMPLOYEE_ADVANCES'
  | 'SALARIES_PAYABLE'
  | 'SALARIES_EXPENSE'
  // Wholesale sales on account (ADR-016).
  | 'WHOLESALE_SALES'
  // Where a manual adjustment goes by its reason (developer report F-03).
  | 'MARKETING_EXPENSE'
  | 'MISC_EXPENSE'
  | 'GIFTS_EXPENSE'
  // What it costs to take money out of the wallet (ADR-045).
  | 'TRANSFER_FEES'
  // Sent between branches and never arrived (F-04).
  | 'SHIPPING_LOSS'
  // Membership points (ADR-021): the store's debt to members, and what the points cost.
  | 'LOYALTY_POINTS'
  | 'LOYALTY_EXPENSE'
  // The other side of a cost put right on stock (ADR-029): equity, never the profit.
  | 'STOCK_COST_SETTLEMENT';

/** A line about to be posted. amountBase is USD cents, debit positive. */
export interface DraftLine {
  accountId: string;
  amountBase: bigint;
  currency: Currency;
  /** The same amount in `currency`, minor units, same sign. Equal to amountBase for USD. */
  amountCurrency: bigint;
  /** Units of `currency` per 1 USD; "1" for USD. */
  rate: string;
  branch?: Branch | null;
  locationId?: string | null;
  memo?: string | null;
}

export interface DraftEntry {
  voucherType: VoucherType;
  /** YYYY-MM-DD, the business date. */
  entryDate: string;
  memo?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  reversesId?: string | null;
  createdById: string;
  lines: DraftLine[];
}

export interface AccountView {
  id: string;
  code: string;
  nameAr: string;
  class: number;
  parentId: string | null;
  isPostable: boolean;
  currency: Currency | null;
  kind: AccountKind;
  systemRole: SystemRole | null;
  locationId: string | null;
  branch: Branch | null;
  isActive: boolean;
}

export interface LineView {
  lineNo: number;
  account: { id: string; code: string; nameAr: string };
  amountBase: bigint;
  currency: Currency;
  amountCurrency: bigint;
  rate: string;
  branch: Branch | null;
  locationId: string | null;
  memo: string | null;
}

export interface EntryView {
  id: string;
  voucherType: VoucherType;
  voucherYear: number;
  voucherNo: number;
  entryDate: string;
  memo: string | null;
  sourceType: string | null;
  sourceId: string | null;
  reversesId: string | null;
  reversedById: string | null;
  createdBy: { id: string; nameAr: string };
  createdAt: Date;
  lines: LineView[];
}
