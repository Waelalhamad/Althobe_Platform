// Hand-typed client for the Phase 2 endpoints (docs/api.md). Phase 3 replaces this with a client
// generated from the OpenAPI document. Money and sequence numbers arrive as strings.

import { trackError } from './usage';

export type LocationKind = 'WAREHOUSE' | 'STORE' | 'TRANSIT';
export type SessionKind =
  'OPENING' | 'RECEIVE' | 'TRANSFER' | 'DAMAGE' | 'SALE' | 'RETURN' | 'GIFT' | 'SHIPMENT_IN';

/** Who receives gifts (F-06). */
export type RecipientKind =
  'SHIPPING' | 'CUSTOMER' | 'WHOLESALE' | 'INFLUENCER' | 'OFFICIAL' | 'EMPLOYEE' | 'OTHER';

export interface GiftRecipient {
  id: string;
  name: string;
  kind: RecipientKind;
  phone: string | null;
}

export interface Gift {
  sessionId: string;
  date: string;
  givenAt: string;
  locationId: string;
  recipient: GiftRecipient;
  occasion: string;
  reference: string | null;
  hasPhoto: boolean;
  createdBy: string;
  lines: { variant: Variant | null; quantity: number; valueBaseAmount: string }[];
  /** ADR-043: what was swapped since. */
  swaps: {
    id: string;
    at: string;
    reason: string;
    quantity: number;
    from: Variant | null;
    to: Variant | null;
  }[];
  quantity: number;
  valueBaseAmount: string;
  undone: boolean;
}
// ─── Hiring for كشخة (ADR-023) ────────────────────────────────────────────────────────────────

export type JobStatus = 'DRAFT' | 'OPEN' | 'CLOSED';
export type WorkType = 'FULL_TIME' | 'PART_TIME';
export type ApplicationStatus = 'NEW' | 'REVIEWING' | 'INTERVIEW' | 'ACCEPTED' | 'REJECTED';

/** One of a job's own questions (طولك، مقاسك، صورة للوجه…); its id is kept through edits. */
export interface JobQuestion {
  id: string;
  label: string;
  type: 'TEXT' | 'NUMBER' | 'CHOICE' | 'YES_NO' | 'PHOTOS';
  required: boolean;
  hint?: string;
  /** NUMBER: the answer's bounds; PHOTOS: how many photos. */
  min?: number;
  max?: number;
  options?: string[];
}

export type FieldMode = 'REQUIRED' | 'OPTIONAL' | 'HIDDEN';
export type ConfigurableField =
  | 'education'
  | 'experienceYears'
  | 'currentlyWorking'
  | 'experience'
  | 'skills'
  | 'expectedSalary'
  | 'availableFrom'
  | 'cv'
  | 'whatsapp'
  | 'email'
  | 'message';

export interface JobInput {
  title: string;
  place: string;
  workType: WorkType;
  description: string;
  requirements: string;
  /** Its own address on the careers page; empty: its id. */
  slug: string;
  questions: JobQuestion[];
  /** Only the fields asked differently from the usual. */
  fieldModes: Partial<Record<ConfigurableField, FieldMode>>;
  successMessage: string;
}

export interface Job extends Omit<
  JobInput,
  'requirements' | 'slug' | 'fieldModes' | 'successMessage'
> {
  id: string;
  requirements: string | null;
  slug: string | null;
  fieldModes: Record<ConfigurableField, FieldMode>;
  successMessage: string | null;
  status: JobStatus;
  publishedAt: string | null;
  createdAt: string;
  counts: Record<ApplicationStatus | 'total', number>;
}

export interface JobApplication {
  id: string;
  number: number;
  job: { id: string; title: string; questions: JobQuestion[] };
  fullName: string;
  gender: 'MALE' | 'FEMALE';
  age: number;
  city: string;
  phone: string;
  whatsapp: string | null;
  email: string | null;
  education: string | null;
  experienceYears: number | null;
  experience: string | null;
  skills: string | null;
  currentlyWorking: boolean | null;
  expectedSalary: string | null;
  availableFrom: string | null;
  message: string | null;
  hasCv: boolean;
  cvType: string | null;
  /** Answers to the job's own questions, by question id. */
  answers: Record<string, string | number | boolean>;
  /** Photos for its photo questions, in order. */
  photos: { id: string; questionId: string }[];
  status: ApplicationStatus;
  notes: string | null;
  createdAt: string;
}

/** ADR-028. */
export interface ShopRate {
  /** بيع. */
  rate: string | null;
  /** شراء (ADR-048): what a customer's dollars are taken at. */
  buyRate: string | null;
  own: boolean;
  updatedAt: string | null;
}

export interface PricingRow {
  variant: Variant;
  quantity: number;
  /** Average cost, USD cents; null without the right to see costs. */
  cost: string | null;
  /** What the store charges, SYP minor units. */
  price: string | null;
  printedPrice: string | null;
  need: 'NONE' | 'NEVER' | 'CHANGED' | 'ARRIVED' | 'NO_PRICE';
  /** How many labels to print for it. */
  labels: number;
}

/** A shelf of a location's fixed list (ADR-025): «A-2-3» = aisle A, cabinet 2, shelf 3. */
export interface Shelf {
  id: string;
  code: string;
  label: string | null;
  isActive: boolean;
  productCount: number;
}

export interface Placement {
  productId: string;
  shelfId: string;
  code: string;
}

export type Currency = 'SYP' | 'USD' | 'LYD' | 'TRY';

/** ADR-012: retail in SYP (Syria) and LYD (Libya), wholesale in USD. One currency per list. */
// ADR-027: retail in Syria is set in dollars (retailUsd); a pound price typed by hand wins.
export const PRICE_KEYS = ['retailUsd', 'retailSyp', 'retailLyd', 'wholesale'] as const;
export type PriceKey = (typeof PRICE_KEYS)[number];
/** Prices to set: undefined leaves one alone, null removes it. Minor units of its currency. */
export type PriceChanges = Partial<Record<PriceKey, string | null>>;

export interface User {
  id: string;
  email: string;
  nameAr: string;
  nameEn: string | null;
  roles: string[];
  permissions: string[];
  /** F-04: kept to one branch's stock; null: every branch. */
  branch: Branch | null;
}

export interface Location {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  kind: LocationKind;
  branch: Branch | null;
  isActive: boolean;
  /** Where this user works (F-04); the other branch's are destinations of a shipment. */
  mine: boolean;
}

/** Goods sent between branches (F-04). */
export interface Shipment {
  id: string;
  number: number;
  status: 'IN_TRANSIT' | 'RECEIVED';
  fromLocationId: string;
  toLocationId: string;
  sendSessionId: string;
  receiveSessionId: string | null;
  note: string | null;
  sentBy: string;
  sentAt: string;
  receivedBy: string | null;
  receivedAt: string | null;
  lines: { variant: Variant | null; sent: number; received: number | null }[];
  sent: number;
  received: number | null;
  lost: number | null;
  valueBaseAmount: string | null;
}

/** ثوب، طقم … in a tree up to three levels (ADR-011). */
export interface Category {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  parentId: string | null;
  sortOrder: number;
  isActive: boolean;
  /** The option types its products are made with, in type order. */
  groupIds: string[];
  productCount: number;
}

export type Prices = Record<PriceKey, Money | null>;

/** One design in a category; its sizes are its variants. */
export interface Product {
  id: string;
  /** SKU base, e.g. THB-SA-RY-MD-SN-JHST-WH. */
  code: string;
  isActive: boolean;
  category: { id: string; code: string; nameAr: string; isActive: boolean };
  /** One per non-size option type. */
  options: VariantOption[];
  /** "سعودية · ملكي · … · أبيض". */
  title: string;
  prices: Prices;
  mainPhotoId: string | null;
  variantCount: number;
}

export interface VariantOption {
  groupId: string;
  groupKey: string | null;
  group: string;
  valueId: string;
  value: string;
}

/** Minor units of `currency` as a string (ADR-004); LYD has 3 decimals, the others 2. */
export interface Money {
  amount: string;
  currency: Currency;
}

/** One sub-category a split fills: one value of the option type. */
export interface SplitPart {
  valueId: string;
  nameAr: string;
  /** null while only previewing a new one. */
  categoryId: string | null;
  /** A sub-category of this name already existed and is reused. */
  existing: boolean;
  products: number;
  /** Pieces in stock; they move with their products. */
  pieces: number;
}

export interface SplitResult {
  dryRun: boolean;
  group: string;
  parts: SplitPart[];
  /** Products without a value of the type: they stay in the category. */
  staying: number;
}

export interface UnsourcedReceipt {
  sessionId: string;
  committedAt: string;
  locationId: string;
  pieces: number;
  /** USD cents. */
  value: string;
  /** null: confirmed before sources were asked; OPENING: as stock owned before the system. */
  source: 'OPENING' | null;
  currencies: string[];
}

export interface ClaimResult {
  receipts: number;
  pieces: number;
  /** USD cents, as are the two below. */
  value: string;
  /** Still owed with no name: only named. */
  named: string;
  /** Had been counted as opening stock (3901): owed to the supplier instead. */
  fromOpening: string;
  journalEntryId: string | null;
}

export interface Variant {
  id: string;
  sku: string;
  barcode: string;
  isActive: boolean;
  /** One chosen value per option type, in type order. */
  options: VariantOption[];
  /** The values joined: "سعودية · ملكي · جوخ هندي · أبيض · 56". */
  title: string;
  /** The القياس value, printed large on labels. */
  size: string | null;
  /** This size's own price, else the product's; null = not priced yet. */
  prices: Prices;
  /** Which prices are this size's own. */
  ownPrices: Record<PriceKey, boolean>;
  /** The product's main photo. */
  photoId: string | null;
  product: {
    id: string;
    code: string;
    /** The category's name, e.g. ثوب. */
    nameAr: string;
    nameEn: string | null;
    /** The design: "سعودية · ملكي · … · أبيض". */
    title: string;
    categoryId: string;
    unitOfMeasure: string;
    isActive: boolean;
  };
}

export interface OptionValue {
  id: string;
  /** The value this one details (جوخ هندي for مشخط); null at the top. */
  parentId: string | null;
  valueAr: string;
  /** Short Latin code the SKU is built from (سعودية → SA). */
  code: string;
  sortOrder: number;
  isActive: boolean;
}

/** An option type: القصة، الزر، السحاب، الكم، القماش، اللون، القياس, or one the owner added. */
export interface OptionGroup {
  id: string;
  key: string | null;
  nameAr: string;
  sortOrder: number;
  isActive: boolean;
  values: OptionValue[];
}

export type Move = 'up' | 'down';

export interface Photo {
  id: string;
  width: number;
  height: number;
  sortOrder: number;
}

export interface Rate {
  currency: 'SYP' | 'LYD' | 'TRY';
  rate: string | null;
  /** The central bank's rate, for reference (ADR-013). */
  officialRate: string | null;
  updatedAt: string | null;
}

// ─── Accounting (ADR-013). Amounts: USD cents ("base") or minor units of `currency`. ──────────

export type VoucherType =
  | 'RECEIPT'
  | 'PAYMENT'
  | 'TRANSFER'
  | 'EXCHANGE'
  | 'JOURNAL'
  | 'INVENTORY'
  | 'REVALUATION'
  | 'REVERSAL'
  | 'RETAIL'
  | 'PAYROLL'
  | 'INVOICE';
export type Branch = 'SY' | 'LY';

// ─── Point of sale (ADR-014). SYP minor units unless a currency says otherwise. ───────────────

export type DrawerCurrency = 'SYP' | 'USD' | 'TRY';

/** How a customer paid: notes in the drawer, or the shop's Sham Cash wallet (ADR-036). */
export type PayMethod = 'CASH' | 'SHAM_CASH';
export interface Payment {
  method: PayMethod;
  currency: DrawerCurrency;
  amount: string;
}

/** The shop's Sham Cash wallet: what its QR code says, and whose it is. */
export interface Wallet {
  address: string;
  ownerName: string;
  isActive: boolean;
}

/** What money is taken out of the drawer for (ADR-047). */
export type DrawerExpenseKind =
  | 'ELECTRICITY'
  | 'HOSPITALITY'
  | 'TRANSPORT'
  | 'MAINTENANCE'
  | 'INTERNET'
  | 'RENT'
  | 'MARKETING'
  | 'OTHER'
  | 'OWNER';

export interface ShiftCash {
  currency: DrawerCurrency;
  opening: string;
  takings: string;
  change: string;
  refunds: string;
  /** In, or below zero out, by vouchers while it was open (ADR-045). */
  moved: string;
  expected: string;
  counted: string | null;
  difference: string | null;
}

export interface Shift {
  id: string;
  locationId: string;
  status: 'OPEN' | 'CLOSED';
  openedBy: { id: string; nameAr: string };
  openedAt: string;
  closedBy: { id: string; nameAr: string } | null;
  closedAt: string | null;
  /** Why it was closed far from what it should hold (ADR-032). */
  closeNote: string | null;
  /** Why it was opened with other money than the last count (ADR-034). */
  openingNote: string | null;
  journalEntryId: string | null;
  cash: ShiftCash[];
  /** Into the Sham Cash wallet, less what went back (ADR-036): compared with the app. */
  wallet: { currency: 'SYP' | 'USD'; net: string; count: number }[];
  /** All that is in the wallet now (ADR-045); null once the shift is closed. */
  walletLeft: { currency: 'SYP' | 'USD'; left: string }[] | null;
  /** The vouchers behind `moved`. */
  moves: {
    entryId: string;
    at: string;
    voucherType: string;
    voucherYear: number;
    voucherNo: number;
    memo: string | null;
    payroll: boolean;
    by: string;
    currency: DrawerCurrency;
    amount: string;
  }[];
  /** What was put right afterwards, newest first (ADR-034). */
  corrections: {
    id: string;
    kind: 'COUNT' | 'OPENING';
    currency: DrawerCurrency;
    before: string;
    after: string;
    reason: string;
    journalEntryId: string | null;
    createdBy: { id: string; nameAr: string };
    createdAt: string;
  }[];
  salesCount: number;
  cancelledCount: number;
  refundsCount: number;
  salesTotal: string;
  refundsTotal: string;
}

export interface PosSaleLine {
  lineNo: number;
  variant: {
    id: string;
    sku: string;
    barcode: string;
    title: string;
    size: string | null;
    productName: string;
  };
  quantity: number;
  unitPrice: string;
  /** Its price that day, when it was sold for more (ADR-037). */
  listPrice: string | null;
  netTotal: string;
  refundOfLine: number | null;
  refunded: number;
}

export interface ReceiptRef {
  id: string;
  receiptYear: number;
  receiptNo: number;
}

export interface PosSale {
  id: string;
  /** VOID: a sale of an earlier shift, cancelled in this one (ADR-041). */
  kind: 'SALE' | 'REFUND' | 'VOID';
  receiptYear: number;
  receiptNo: number;
  shiftId: string;
  locationId: string;
  refundOfId: string | null;
  subtotal: string;
  discount: string;
  total: string;
  totalBase: string;
  change: string;
  sypRate: string;
  /** على الحساب (ADR-016): what the customer owes for it; on a refund, what went back on it. */
  onAccount: string;
  /** ADR-038: the same in USD cents when their account is in dollars; '0' when in pounds. */
  onAccountUsd: string;
  party: { id: string; nameAr: string } | null;
  /** ADR-021: the member with their balance now; points spent (given back) and earned (taken). */
  member: { id: string; code: string; nameAr: string; points: number } | null;
  pointsSpent: number;
  pointsSyp: string;
  pointsEarned: number;
  note: string | null;
  createdBy: { id: string; nameAr: string };
  createdAt: string;
  /** ADR-041: made by mistake: neither sold nor refunded. */
  cancelled: { at: string; by: string; reason: string; replacedBy: ReceiptRef | null } | null;
  replaces: ReceiptRef | null;
  refundOf: ReceiptRef | null;
  /** ADR-026, on the till only: a sale kept while offline has this number until it is sent. */
  offlineNo?: string;
  /**
   * An exchange (ADR-032): on the new sale, the pieces that came back for it; on their refund, the
   * new sale. `cash`: SYP into the drawer for that half; below zero, out of it.
   */
  exchange?: {
    id: string;
    receiptYear: number;
    receiptNo: number;
    total: string;
    cash: string;
    lines: { variant: PosSaleLine['variant']; quantity: number; netTotal: string }[];
  } | null;
  lines: PosSaleLine[];
  payments: (Payment & { rate: string; base: string })[];
  /** It can go back the way it was paid (ADR-036); null: pounds from the drawer only. */
  sameWay: { method: PayMethod; currency: 'SYP' | 'USD' } | null;
}

/** العضوية (ADR-021). Money as strings: USD cents. */
export interface Member {
  id: string;
  memberNo: number;
  /** KSH-000127: the card's barcode and QR code. */
  code: string;
  nameAr: string;
  nameEn: string | null;
  phone: string;
  birthDate: string | null;
  notes: string | null;
  isActive: boolean;
  /** A photo for the card (phase 2). */
  hasPhoto: boolean;
  createdAt: string;
  points: number;
  pointsValue: string;
}

export type LoyaltyEntryKind =
  'EARN' | 'REDEEM' | 'REVERSE' | 'RETURN' | 'ADJUST' | 'EXPIRE' | 'BIRTHDAY';

export interface MemberDetail extends Member {
  /** Points that expire within 30 days unless spent first. */
  expiringSoon: number;
  entries: {
    id: string;
    kind: LoyaltyEntryKind;
    points: number;
    valueBase: string;
    saleId: string | null;
    note: string | null;
    createdBy: string;
    createdAt: string;
  }[];
}

export interface LoyaltySettings {
  enabled: boolean;
  pointsPerUsd: number;
  /** USD cents one point is worth. */
  pointValueCents: number;
  minRedeem: number;
  /** Months until a point expires; 0: never. */
  expiryMonths: number;
  /** Points in a member's birthday month; 0: none. */
  birthdayPoints: number;
  updatedAt: string;
}

export interface PosLookup {
  variant: Variant;
  /** SYP minor units, or null: no retail price yet. */
  price: string | null;
  /** USD cents to whoever pays in dollars (ADR-036); null: the pounds at the shop's rate. */
  priceUsd: string | null;
  available: number | null;
}

/** A line of a sale brought back; `damaged` of them are written off, not sold again. */
export interface ReturnedLine {
  lineNo: number;
  quantity: number;
  damaged: number;
}

export type CashCount = Partial<Record<DrawerCurrency, string>>;

/** ADR-026: every piece free at the store with a retail price, and the rates, as of `at`. */
export interface OfflinePack {
  at: string;
  rates: Partial<Record<Currency, string>>;
  variants: {
    id: string;
    sku: string;
    barcode: string;
    /** External barcodes (a supplier's, a maker's). */
    codes: string[];
    title: string;
    size: string | null;
    productId: string;
    productName: string;
    photoId: string | null;
    /** SYP minor units; null: no retail price yet (offline the till says so, as online). */
    price: string | null;
    available: number;
    /** Positions in `values`; absent in a copy kept by an older release. */
    options?: number[];
  }[];
  /** What pieces look like (ADR-033), each option value written once. */
  values?: { group: string; key: string | null; value: string }[];
}

/** One account of the chart (دليل الحسابات). */
/** ADR-046: what needs the owner; `hide` is how it may be answered, `until` when it was put off to. */
export type OwnerAlert = {
  key: string;
  hide: 'FOREVER' | 'WEEK' | null;
  until: string | null;
} & (
  | {
      kind: 'WALLET_MONEY_ON_DRAWER';
      entryId: string;
      memo: string;
      date: string;
      currency: 'SYP' | 'USD';
      amount: string;
      drawerId: string;
      walletId: string;
    }
  | { kind: 'BOX_NEGATIVE'; name: string; currency: Currency; amount: string }
  | { kind: 'SHIFT_OLD'; shiftId: string; days: number }
  | {
      kind: 'SHIFT_DIFFERENCE';
      shiftId: string;
      closedAt: string;
      cash: { currency: Currency; difference: string }[];
    }
  | { kind: 'BOOKS_OFF' | 'PAYROLL_BOOKS_OFF' }
  | { kind: 'COST_UNKNOWN'; pieces: number; products: { name: string; pieces: number }[] }
  | {
      kind: 'SHIPMENT_LATE';
      shipmentId: string;
      number: number;
      to: string;
      pieces: number;
      valueBase: string | null;
      days: number;
    }
  | { kind: 'SCANS_LEFT'; sessions: number; pieces: number }
  | { kind: 'UNPRICED'; variants: number }
  | { kind: 'RATE_MISSING'; currencies: string[] }
  | { kind: 'ADJUSTMENTS_WAITING'; count: number }
  | { kind: 'GOODS_WITHOUT_SUPPLIER'; valueBase: string }
  | { kind: 'PAY_UNPAID'; employees: number }
  | { kind: 'PAY_SHEET_MISSING'; month: string }
);

export interface GlAccount {
  id: string;
  code: string;
  nameAr: string;
  class: number;
  parentId: string | null;
  isPostable: boolean;
  currency: Currency | null;
  kind: 'GENERAL' | 'CASH' | 'INVENTORY';
  systemRole: string | null;
  locationId: string | null;
  branch: Branch | null;
  isActive: boolean;
}

export interface JournalLine {
  lineNo: number;
  account: { id: string; code: string; nameAr: string };
  amountBase: string;
  currency: Currency;
  amountCurrency: string;
  rate: string;
  branch: Branch | null;
  locationId: string | null;
  memo: string | null;
}

export interface JournalEntry {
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
  createdAt: string;
  lines: JournalLine[];
}

export interface CashBox {
  account: GlAccount;
  /** In the box's own currency. */
  balance: string;
  /** USD cents in the books. */
  bookValue: string;
  rate: string | null;
}

export type Voucher =
  | {
      kind: 'RECEIPT' | 'PAYMENT';
      date?: string;
      boxId: string;
      counterAccountId: string;
      amount: string;
      rate?: string;
      memo: string;
    }
  | {
      kind: 'TRANSFER';
      date?: string;
      fromBoxId: string;
      toBoxId: string;
      amount: string;
      rate?: string;
      memo?: string;
    }
  | {
      kind: 'EXCHANGE';
      date?: string;
      fromBoxId: string;
      fromAmount: string;
      toBoxId: string;
      toAmount: string;
      rate?: string;
      memo?: string;
    }
  | {
      kind: 'JOURNAL';
      date?: string;
      memo: string;
      branch?: Branch;
      lines: { accountId: string; debit?: string; credit?: string; memo?: string }[];
    };

export interface StatementRow {
  entry: Pick<
    JournalEntry,
    'id' | 'voucherType' | 'voucherYear' | 'voucherNo' | 'entryDate' | 'memo'
  >;
  memo: string | null;
  currency: Currency;
  amountCurrency: string;
  amountBase: string;
  rate: string;
  balanceBase: string;
  balanceCurrency: string;
}

export interface Statement {
  account: GlAccount;
  opening: { base: string; currency: string };
  rows: StatementRow[];
  closing: { base: string; currency: string };
}

export type AccountRef = Pick<GlAccount, 'id' | 'code' | 'nameAr' | 'class'>;

export interface TrialBalance {
  rows: { account: AccountRef; opening: string; debit: string; credit: string; closing: string }[];
  totals: { opening: string; debit: string; credit: string; closing: string };
}

export interface IncomeStatement {
  sections: {
    key: 'revenue' | 'costOfSales' | 'expenses' | 'exchange';
    rows: { account: AccountRef; amount: string }[];
    total: string;
  }[];
  grossProfit: string;
  netProfit: string;
}

export interface SheetGroup {
  rows: { account: AccountRef; amount: string }[];
  total: string;
}

export interface BalanceSheet {
  asOf: string;
  assets: SheetGroup;
  liabilities: SheetGroup;
  equity: SheetGroup;
  profit: string;
  totalLiabilitiesAndEquity: string;
}

export interface BooksCheck {
  ok: boolean;
  locations: {
    locationId: string;
    nameAr: string;
    books: string;
    stock: string;
    difference: string;
  }[];
  transit: string;
}

export interface ClosingStatus {
  closedThrough: string | null;
  next: string | null;
  rates: Record<string, string>;
  missingRates: string[];
  preview: { accountId: string; currency: Currency; amountBase: string; rate: string }[];
  closed: {
    period: string;
    endsOn: string;
    closedBy: string;
    closedAt: string;
    revaluationEntryId: string | null;
  }[];
}

export interface Range {
  from?: string;
  to?: string;
  branch?: Branch;
}

export interface UnitCost {
  amount: string;
  currency: Currency;
  rateToBase: string;
}

export interface ScanLine {
  variant: Variant;
  quantity: number;
  unitCost: UnitCost | null;
}

export interface ScanSessionHeader {
  id: string;
  kind: SessionKind;
  status: 'OPEN' | 'COMMITTED' | 'CANCELLED';
  locationId: string;
  toLocationId: string | null;
  reason: string | null;
  note: string | null;
  createdById: string;
  committedAt: string | null;
  totalQuantity: number;
}

export interface ScanSession extends ScanSessionHeader {
  lines: ScanLine[];
  /** A confirmed receipt: each variant as it stands after its corrections (F-02). */
  received?: {
    variant: Variant;
    quantity: number;
    /** The cost each piece carries now (F-07). */
    unitCost: { amount: string; currency: Currency; rateToBase: string } | null;
  }[];
  /** F-04: the shipment this session sent or receives. */
  shipment?: {
    id: string;
    number: number;
    status: 'IN_TRANSIT' | 'RECEIVED';
    fromLocationId: string;
    toLocationId: string;
    sent: { variant: Variant; quantity: number; received: number | null }[];
  };
}

export interface Balance {
  variantId: string;
  locationId: string;
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  valueBaseAmount: string | null;
  averageCostBaseAmount: string | null;
}

export interface Movement {
  id: string;
  seq: string;
  variantId: string;
  locationId: string;
  type: string;
  quantity: number;
  balanceAfter: number;
  referenceType: string;
  reason: string | null;
  note: string | null;
  /** Two halves of one thing: a transfer, a recode or a gift swap. */
  transferId: string | null;
  createdById: string;
  createdAt: string;
  /** ADJUSTMENT: its fixed reason; WRONG_CODE is half of «بدّل الكود» (ADR-032). */
  reasonCode: string | null;
  /** «تراجع»: the movement this one undoes. */
  reversesId: string | null;
}

export interface HistoryRow {
  movement: Movement;
  variant: Variant | null;
  createdByName: string | null;
  undoneById: string | null;
}

export interface SummaryRow {
  locationId: string;
  productId: string;
  productCode: string;
  productNameAr: string;
  variants: number;
  quantity: number;
  valueBaseAmount: string | null;
}

export interface Account {
  id: string;
  email: string;
  nameAr: string;
  roles: string[];
  branch: Branch | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export type StocktakeStatus = 'DRAFT' | 'COUNTING' | 'REVIEW' | 'APPLIED' | 'CANCELLED';

export interface StocktakeLine {
  variant: Variant;
  expectedQuantity: number;
  countedQuantity: number | null;
  difference: number | null;
}

export interface Stocktake {
  /** This user may apply a count they made: nobody else may (re-audit 2026-10-24). */
  applyAlone?: boolean;
  id: string;
  locationId: string;
  scope: 'FULL' | 'PARTIAL';
  status: StocktakeStatus;
  note: string | null;
  snapshotAt: string | null;
  createdById: string;
  appliedById: string | null;
  appliedAt: string | null;
  lines: StocktakeLine[];
  movementsSinceSnapshot: number;
}

export interface StocktakeSummary extends Omit<Stocktake, 'lines' | 'movementsSinceSnapshot'> {
  createdAt: string;
  lineCount: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** How the platform was used in one week, Saturday to Friday (ADR-031). */
export interface UsageSummary {
  week: string;
  /** Whether any screen reported that week; before that only the stock work is known. */
  recorded: boolean;
  views: number;
  minutes: number;
  pages: { page: string; views: number; minutes: number; devices: number }[];
  errors: { code: string; page: string; action: string | null; count: number }[];
  prints: { code: string; count: number }[];
  noResults: { page: string; count: number }[];
  people: { name: string; views: number; minutes: number; errors: number; devices: number }[];
  devices: { device: string; name: string; minutes: number; lastAt: string }[];
  sessions: {
    kind: SessionKind;
    opened: number;
    done: number;
    cancelled: number;
    left: number;
    leftEmpty: number;
  }[];
  scans: number;
  typed: number;
  corrections: number;
}

export interface UsageSuggestion {
  key: 'SHARED_ACCOUNT' | 'LEFT_OPEN' | 'CORRECTIONS' | 'TYPED' | 'ERROR' | 'PRINT' | 'NO_RESULT';
  count: number;
  of?: number;
  about?: string;
}

export interface UsageReport {
  weeks: string[];
  current: UsageSummary;
  previous: UsageSummary;
  suggestions: UsageSuggestion[];
}

/** What كشخة's online store shows of a product (ADR-024). */
export interface StoreListing {
  productId: string;
  /** The product's address in the store; null until first saved. */
  slug: string | null;
  title: string;
  defaultTitle: string;
  description: string | null;
  isPublished: boolean;
  publishedAt: string | null;
  /** Why the customer does not see it; empty: they do. */
  problems: ('NOT_PUBLISHED' | 'INACTIVE' | 'NO_PRICE')[];
  hasPhoto: boolean;
}

// ─── كشخة's online orders and store settings (ADR-024). Money: SYP minor units as strings. ───

export type OrderStatus = 'NEW' | 'CONFIRMED' | 'SHIPPED' | 'READY' | 'DELIVERED' | 'CANCELLED';
export type OrderAction = 'confirm' | 'dispatch' | 'deliver' | 'cancel';

export interface OrderSummary {
  id: string;
  number: number;
  status: OrderStatus;
  fulfilment: 'DELIVERY' | 'PICKUP';
  name: string;
  /** International digits, 9639XXXXXXXX. */
  phone: string;
  zone: { code: string; name: string } | null;
  total: string;
  pieces: number;
  createdAt: string;
}

export interface OrderView extends Omit<OrderSummary, 'pieces'> {
  /** The customer's own page of the order: <store>/order/<token>. */
  token: string;
  address: string | null;
  notes: string | null;
  /** The currency the customer chose to see prices in. */
  currency: 'SYP' | 'USD';
  sypRate: string | null;
  subtotal: string;
  /** Null: told when the order is confirmed (a delivery), or none (a pickup). */
  deliveryFee: string | null;
  saleId: string | null;
  cancelReason: string | null;
  lines: {
    lineNo: number;
    variantId: string;
    title: string;
    size: string | null;
    sku: string | null;
    barcode: string | null;
    quantity: number;
    unitPrice: string;
    total: string;
    /** Where its pieces are held now; empty once delivered or cancelled. */
    holds: { locationId: string; locationName: string; quantity: number }[];
  }[];
  events: {
    status: OrderStatus;
    note: string | null;
    by: { id: string; nameAr: string } | null;
    at: string;
  }[];
}

/** A piece in the cashier's hand that the system does not have (ADR-034). */
export interface MissingPiece {
  id: string;
  locationId: string;
  description: string;
  barcode: string | null;
  createdBy: { id: string; nameAr: string };
  createdAt: string;
  answer: string | null;
  answeredBy: { id: string; nameAr: string } | null;
  answeredAt: string | null;
}

/** How to reach the shop, as its online store says it (ADR-024). */
export interface ShopContact {
  whatsapp: string | null;
  phone: string | null;
  address: string | null;
}

export interface StoreSettings {
  whatsapp: string | null;
  phone: string | null;
  address: string | null;
  hours: string | null;
  instagram: string | null;
  facebook: string | null;
  tiktok: string | null;
  announcement: string | null;
  pickup: boolean;
  zones: {
    code: string;
    name: string;
    /** SYP minor units; null: told when the order is confirmed. */
    fee: string | null;
    days: string | null;
    isActive: boolean;
  }[];
}

/** What is saved: the same, without the governorates' names; blanks become null. */
export type StoreSettingsInput = Omit<StoreSettings, 'zones'> & {
  zones: Omit<StoreSettings['zones'][number], 'name'>[];
};

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
  timeoutMs?: number,
): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    method,
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    credentials: 'same-origin',
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...extraHeaders,
    },
    body: body === undefined ? null : JSON.stringify(body),
  }).catch((error: unknown) => {
    trackError('NETWORK', method, path);
    throw error;
  });
  const json = (await response.json().catch(() => ({}))) as {
    data?: T;
    error?: { code: string; message: string; details?: Record<string, unknown> };
  };
  if (!response.ok) {
    // 401: simply not logged in yet, or no longer.
    if (response.status !== 401) trackError(json.error?.code ?? 'NETWORK', method, path);
    throw new ApiError(
      response.status,
      json.error?.code ?? 'NETWORK',
      json.error?.message ?? response.statusText,
      json.error?.details,
    );
  }
  return json.data as T;
}

const get = async <T>(path: string) => request<T>('GET', path);
const post = async <T>(path: string, body: unknown = {}) => request<T>('POST', path, body);

// ─── Payroll (ADR-015). Amounts are minor units of the employee's currency. ────────────────────

export type Frequency = 'MONTHLY' | 'WEEKLY';

export interface Employee {
  id: string;
  nameAr: string;
  phone: string | null;
  jobTitle: string | null;
  branch: Branch;
  frequency: Frequency;
  isActive: boolean;
  /** Null without payroll.manage. */
  currency: Currency | null;
  salary: string | null;
  advanceBalance: string | null;
  notes: string | null;
}

export interface EmployeeDetail extends Employee {
  advances: {
    id: string;
    kind: 'GIVEN' | 'REPAID' | 'DEDUCTED' | 'RESTORED';
    amount: string;
    note: string | null;
    createdBy: string;
    createdAt: string;
    journalEntryId: string | null;
  }[];
  pay: {
    runId: string;
    frequency: Frequency;
    periodStart: string;
    periodEnd: string;
    status: PayrollRun['status'];
    gross: string;
    advanceDeduct: string;
    net: string;
    paidAt: string | null;
  }[];
}

export interface EmployeeInput {
  nameAr: string;
  phone?: string;
  jobTitle?: string;
  branch: Branch;
  currency: Currency;
  salary: string;
  frequency: Frequency;
  notes?: string;
}

export interface PayrollRun {
  id: string;
  frequency: Frequency;
  periodStart: string;
  periodEnd: string;
  status: 'DRAFT' | 'APPROVED' | 'CANCELLED';
  accrualEntryId: string | null;
  reversalEntryId: string | null;
  createdBy: string;
  createdAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  totals: { currency: Currency; gross: string; net: string; unpaid: string }[];
  employees: number;
  unpaidEmployees: number;
}

export interface PayrollLine {
  id: string;
  employee: { id: string; nameAr: string; jobTitle: string | null };
  currency: Currency;
  branch: Branch;
  salary: string;
  bonus: string;
  deduction: string;
  deductionNote: string | null;
  advanceDeduct: string;
  gross: string;
  net: string;
  advanceBalance: string;
  paid: { paymentId: string; boxName: string; paidAt: string } | null;
}

export type PayrollRunDetail = PayrollRun & { lines: PayrollLine[] };

export interface PayrollSummary {
  advances: { currency: Currency; amount: string }[];
  unpaid: { currency: Currency; amount: string }[];
  unpaidEmployees: number;
  drafts: number;
  missingMonth: string | null;
  books: {
    ok: boolean;
    advances: { books: string; detail: string };
    payable: { books: string; detail: string };
  };
}

export type LinePatch = Partial<{
  salary: string;
  bonus: string;
  deduction: string;
  deductionNote: string;
  advanceDeduct: string;
}>;

// ─── Suppliers and customers (ADR-016). Amounts are minor units of the party's currency. ──────

export type PartyKind = 'SUPPLIER' | 'CUSTOMER';
/** Where received goods came from (developer report F-01). */
export type ReceiptSource = 'SUPPLIER' | 'CASH' | 'OPENING' | 'OWNER';

export interface Party {
  id: string;
  kind: PartyKind;
  nameAr: string;
  phone: string | null;
  currency: Currency;
  branch: Branch;
  notes: string | null;
  isActive: boolean;
  /** What is outstanding (they owe us / we owe them). Null without parties.read. */
  balance: string | null;
}

export interface PartyDetail extends Party {
  entries: {
    id: string;
    kind:
      | 'BILL'
      | 'BILL_CORRECTION'
      | 'BILL_RECOST'
      | 'BILL_MOVED'
      | 'PAYMENT'
      | 'PAYMENT_UNDO'
      | 'INVOICE'
      | 'RECEIPT'
      | 'RECEIPT_UNDO'
      | 'POS_SALE'
      | 'POS_REFUND';
    amount: string;
    balance: string;
    sourceType: string;
    sourceId: string;
    journalEntryId: string | null;
    /** The day it was really paid, when written later (ADR-040). */
    paidOn: string | null;
    undone: boolean;
    note: string | null;
    createdBy: string;
    createdAt: string;
  }[];
}

/** ADR-030: a supplier's receipt, what it is billed at, and how far that is from its real cost. */
export interface SupplierReceipt {
  sessionId: string;
  committedAt: string;
  pieces: number;
  goods: string[];
  /** USD cents. */
  billed: string;
  difference: string;
}

export interface RecostResult {
  receipts: number;
  changed: number;
  pieces: number;
  billed: string;
  right: string;
  difference: string;
}

/** كشف حساب (ADR-040): amounts in the party's minor units; below zero settles. */
export interface StatementRow {
  date: string;
  kind: 'GOODS' | 'PAYMENT' | 'SALE' | 'RETURN' | 'ADJUSTMENT';
  text: string;
  quantity: number | null;
  amount: string;
  balance: string;
  items: {
    code: string;
    name: string;
    title: string;
    quantity: number;
    unit: string | null;
    amount: string;
  }[];
}

export interface PartyStatement {
  currency: Currency;
  from: string;
  to: string;
  opening: string;
  owed: string;
  settled: string;
  closing: string;
  rows: StatementRow[];
  confirmation: { through: string; balance: string; by: string | null } | null;
}

export interface PartiesSummary {
  customers: { currency: Currency; amount: string }[];
  suppliers: { currency: Currency; amount: string }[];
  books: Record<'receivable' | 'payable', { books: string; named: string; unassigned: string }>;
}

// ─── Manual adjustments (developer report F-03) ──────────────────────────────────────────────

export type AdjustmentReason = 'COUNT_DIFFERENCE' | 'DAMAGE' | 'SAMPLE' | 'INTERNAL_USE' | 'GIFT';

export interface AdjustmentRequest {
  id: string;
  variant: Variant | null;
  location: string;
  delta: number;
  reasonCode: AdjustmentReason;
  note: string | null;
  /** USD cents at the average cost when asked; null without inventory.cost.view. */
  valueEstimate: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  requestedBy: string;
  requestedById: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** Decided by the asker, with nobody else who may approve. */
  selfApproved: boolean;
  /** This user may decide their own requests: nobody else may approve. */
  decideAlone: boolean;
}

export const api = {
  mode: async () =>
    get<{ practice: boolean; photos: boolean; careersUrl: string; storeUrl: string }>('/mode'),
  login: async (email: string, password: string) => post<User>('/auth/login', { email, password }),
  logout: async () => post<{ ok: true }>('/auth/logout'),
  me: async () => get<User>('/auth/me'),

  locations: async () => get<Location[]>('/locations'),
  updateLocation: async (id: string, patch: { nameAr?: string; nameEn?: string | null }) =>
    request<Location>('PATCH', `/locations/${id}`, patch),

  categories: async () => get<Category[]>('/categories'),
  createCategory: async (input: {
    nameAr: string;
    code?: string;
    parentId?: string;
    groupIds?: string[];
  }) => post<Category>('/categories', input),
  updateCategory: async (
    id: string,
    patch: {
      nameAr?: string;
      code?: string;
      parentId?: string | null;
      groupIds?: string[];
      isActive?: boolean;
      move?: Move;
    },
  ) => request<Category>('PATCH', `/categories/${id}`, patch),
  deleteCategory: async (id: string) => request<{ ok: true }>('DELETE', `/categories/${id}`),
  /** One option type of the category becomes its sub-categories; `dryRun` only says how. */
  splitCategory: async (id: string, input: { groupId: string; dryRun?: boolean }) =>
    post<SplitResult>(`/categories/${id}/split`, input),
  generateProducts: async (
    categoryId: string,
    input: {
      selections: { groupId: string; valueIds: string[] }[];
      prices?: Partial<Record<PriceKey, string>>;
    },
  ) =>
    post<{ products: Product[]; created: Variant[]; existing: Variant[] }>(
      `/categories/${categoryId}/products/generate`,
      input,
    ),

  products: async (categoryId?: string) =>
    get<Product[]>(`/products${categoryId ? `?categoryId=${categoryId}` : ''}`),
  product: async (id: string) => get<{ product: Product; variants: Variant[] }>(`/products/${id}`),
  setProductActive: async (id: string, isActive: boolean) =>
    request<Product>('PATCH', `/products/${id}`, { isActive }),
  deleteProduct: async (id: string) => request<{ ok: true }>('DELETE', `/products/${id}`),
  /** Same price for every listed product (all their sizes); null removes it. Minor units. */
  setProductPrices: async (input: { productIds: string[] } & PriceChanges) =>
    post<Product[]>('/products/prices', input),

  // One product's or category's sizes all at once; a search shows the first 200.
  variants: async (params: { productId?: string; categoryId?: string; q?: string }) =>
    get<Variant[]>(
      `/variants?${new URLSearchParams({
        ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)),
        limit: params.productId || params.categoryId ? '2000' : '200',
      })}`,
    ),
  /** A size's own price, overriding the product's; null goes back to the product's. */
  setPrices: async (input: { variantIds: string[] } & PriceChanges) =>
    post<Variant[]>('/variants/prices', input),

  // Exchange rates (ADR-012): units of the currency per 1 USD; null until the owner sets one.
  rateHistory: async () =>
    get<
      {
        currency: Currency;
        rate: string;
        officialRate: string | null;
        setBy: string;
        setAt: string;
      }[]
    >('/rates/history'),
  rates: async () => get<Rate[]>('/rates'),
  setRate: async (currency: Rate['currency'], rate: string, officialRate?: string | null) =>
    request<Rate>('PUT', '/rates', { currency, rate, officialRate }),
  /** The rate the store prices at (ADR-028); `own` false: it follows the books' rate. */
  shopRate: async () => get<ShopRate>('/rates/shop'),
  setShopRate: async (rate: string, buyRate: string | null) =>
    request<ShopRate>('PUT', '/rates/shop', { rate, buyRate }),
  /** Every size in stock at a store: what it charges, and whether it needs a price label. */
  pricing: async (locationId: string) => get<PricingRow[]>(`/pricing?locationId=${locationId}`),
  shopRatePreview: async (locationId: string, rate: string) =>
    get<{ products: number; pieces: number }>(
      `/pricing/rate-preview?${query({ locationId, rate })}`,
    ),
  markPriceLabels: async (input: {
    locationId: string;
    labels: { variantId: string; price: string }[];
  }) => post<{ count: number }>('/pricing/labels', input),
  setVariantActive: async (id: string, isActive: boolean) =>
    request<Variant>('PATCH', `/variants/${id}`, { isActive }),
  deleteVariant: async (id: string) => request<{ ok: true }>('DELETE', `/variants/${id}`),

  storeListing: async (productId: string) => get<StoreListing>(`/products/${productId}/store`),
  setStoreListing: async (
    productId: string,
    listing: { published: boolean; title?: string; description?: string | null },
  ) => request<StoreListing>('PUT', `/products/${productId}/store`, listing),

  photos: async (productId: string) => get<Photo[]>(`/products/${productId}/photos`),
  uploadPhoto: async (
    productId: string,
    photo: { image: string; thumb: string; width: number; height: number; sourceName?: string },
  ) => post<Photo>(`/products/${productId}/photos`, photo),
  /** Files already sent from a folder (ADR-033). */
  photoFiles: async () => get<{ productId: string; sourceName: string }[]>('/products/photo-files'),
  updatePhoto: async (id: string, patch: { move: Move | 'first' }) =>
    request<Photo>('PATCH', `/photos/${id}`, patch),
  deletePhoto: async (id: string) => request<{ ok: true }>('DELETE', `/photos/${id}`),

  optionGroups: async () => get<OptionGroup[]>('/option-groups'),
  createOptionGroup: async (nameAr: string) => post<OptionGroup>('/option-groups', { nameAr }),
  updateOptionGroup: async (
    id: string,
    patch: { nameAr?: string; isActive?: boolean; move?: Move },
  ) => request<OptionGroup>('PATCH', `/option-groups/${id}`, patch),
  addOptionValue: async (groupId: string, valueAr: string, parentId?: string) =>
    post<OptionValue>(`/option-groups/${groupId}/values`, {
      valueAr,
      ...(parentId ? { parentId } : {}),
    }),
  updateOptionValue: async (
    id: string,
    patch: { valueAr?: string; code?: string; isActive?: boolean; move?: Move },
  ) => request<OptionValue>('PATCH', `/option-values/${id}`, patch),
  deleteOptionGroup: async (id: string) => request<{ ok: true }>('DELETE', `/option-groups/${id}`),
  deleteOptionValue: async (id: string) => request<{ ok: true }>('DELETE', `/option-values/${id}`),

  // A connection that drops silently never answers: after 20 s it is asked again, not waited for.
  balances: async (locationId: string) =>
    request<{ variant: Variant; balance: Balance }[]>(
      'GET',
      `/inventory/balances?locationId=${locationId}`,
      undefined,
      {},
      20_000,
    ),
  /** A location's shelf list (ADR-025), in code order. */
  shelves: async (locationId: string) =>
    get<Shelf[]>(`/inventory/shelves?locationId=${locationId}`),
  /** Numbers shelves aisle-cabinet-shelf(-slot): A-1-1…; codes already there are kept. */
  generateShelves: async (input: {
    locationId: string;
    aisles: number;
    cabinets: number;
    shelves: number;
    slots: number;
  }) => post<Shelf[]>('/inventory/shelves/generate', input),
  addShelf: async (input: { locationId: string; code: string; label?: string }) =>
    post<Shelf[]>('/inventory/shelves', input),
  updateShelf: async (id: string, patch: { label?: string | null; isActive?: boolean }) =>
    request<Shelf[]>('PATCH', `/inventory/shelves/${id}`, patch),
  /** Which shelf each product is on at a location. */
  placements: async (locationId: string) =>
    get<Placement[]>(`/inventory/placements?locationId=${locationId}`),
  /** Puts products on a shelf of the location; null takes them off. */
  place: async (input: { locationId: string; productIds: string[]; shelfId: string | null }) =>
    request<Placement[]>('PUT', '/inventory/placements', input),

  /** «تعديل الكلفة» (ADR-029): USD cents per piece for what is in stock at these locations. */
  adjustCosts: async (
    input: {
      batchId: string;
      reason: string;
      locationIds: string[];
      items: ({ productId: string; unitCost: string } | { variantId: string; unitCost: string })[];
    },
    idempotencyKey: string,
  ) =>
    request<{ changed: number; pieces: number; difference: string }>(
      'POST',
      '/inventory/costs',
      input,
      { 'idempotency-key': idempotencyKey },
    ),
  costLog: async () =>
    get<
      {
        batchId: string;
        createdByName: string | null;
        reason: string;
        createdAt: string;
        changed: number;
        pieces: number;
        difference: string;
      }[]
    >('/inventory/costs/log'),
  costLogLines: async (batchId: string) =>
    get<
      {
        variant: Variant;
        locationId: string;
        quantity: number;
        oldUnitCost: string;
        newUnitCost: string;
        difference: string;
      }[]
    >(`/inventory/costs/log/${batchId}`),
  /** The last confirmed receipts, newest first: which one to print labels for. */
  recentReceipts: async () =>
    get<
      {
        id: string;
        locationId: string;
        committedAt: string;
        pieces: number;
        products: string[];
      }[]
    >('/scan-sessions/receipts'),
  openSessions: async () => get<(ScanSessionHeader & { lineCount: number })[]>('/scan-sessions'),
  openSession: async (input: {
    kind: SessionKind;
    locationId: string;
    toLocationId?: string;
    reason?: string;
    note?: string;
  }) => post<ScanSession>('/scan-sessions', input),
  session: async (id: string) => get<ScanSession>(`/scan-sessions/${id}`),
  scan: async (id: string, barcode: string, scanId: string) =>
    post<{ duplicate: boolean; line: ScanLine }>(`/scan-sessions/${id}/scans`, { barcode, scanId }),
  setLine: async (
    id: string,
    variantId: string,
    patch: { quantity?: number; unitCost?: UnitCost },
  ) => request<ScanLine>('PATCH', `/scan-sessions/${id}/lines/${variantId}`, patch),
  removeLine: async (id: string, variantId: string) =>
    request<{ ok: true }>('DELETE', `/scan-sessions/${id}/lines/${variantId}`),
  commit: async (id: string) =>
    post<{ sessionId: string; movements: Movement[] }>(`/scan-sessions/${id}/commit`),
  cancel: async (id: string) => post<{ ok: true }>(`/scan-sessions/${id}/cancel`),
  /** A receipt confirmed with its supplier and what was paid on the spot (ADR-016). */
  commitReceipt: async (
    id: string,
    terms: {
      source: ReceiptSource;
      partyId?: string;
      invoiceNo?: string;
      paid?: { boxId: string; amount: string };
    },
  ) => post<{ sessionId: string; movements: Movement[] }>(`/parties/receipts/${id}`, terms),
  /** A gift confirmed with who received it and why (F-06). */
  confirmGift: async (
    id: string,
    body: {
      recipientId?: string;
      recipient?: { name: string; kind: RecipientKind; phone?: string };
      occasion: string;
      reference?: string;
    },
  ) => post<Gift>(`/gifts/${id}`, body),
  giftPhoto: async (id: string, image: string) => post<Gift>(`/gifts/${id}/photo`, { image }),
  /** ADR-043: a gifted piece for another. */
  swapGift: async (
    id: string,
    input: {
      variantId: string;
      toVariantId: string;
      locationId: string;
      quantity: number;
      reason: string;
      damaged: boolean;
    },
    idempotencyKey: string,
  ) => request<Gift>('POST', `/gifts/${id}/swap`, input, { 'idempotency-key': idempotencyKey }),
  gift: async (id: string) => get<Gift>(`/gifts/${id}`),
  // Hiring (ADR-023)
  jobs: async () => get<Job[]>('/hiring/jobs'),
  createJob: async (input: JobInput) => post<Job>('/hiring/jobs', input),
  updateJob: async (id: string, input: JobInput) =>
    request<Job>('PATCH', `/hiring/jobs/${id}`, input),
  setJobStatus: async (id: string, status: JobStatus) =>
    post<Job>(`/hiring/jobs/${id}/status`, { status }),
  /** `answers`: JSON of [{ question, min?, max?, equals? }], within one job. */
  applications: async (params: { jobId?: string; status?: string; q?: string; answers?: string }) =>
    get<JobApplication[]>(`/hiring/applications?${query(params)}`),
  application: async (id: string) => get<JobApplication>(`/hiring/applications/${id}`),
  /** An image address for an application's photo (a short-lived link behind the session). */
  applicationPhotoUrl: (id: string, photoId: string) =>
    `/api/v1/hiring/applications/${id}/photos/${photoId}`,
  updateApplication: async (id: string, patch: { status?: ApplicationStatus; notes?: string }) =>
    request<JobApplication>('PATCH', `/hiring/applications/${id}`, patch),
  newApplications: async () => get<{ count: number }>('/hiring/new-count'),
  // Online orders and the store's settings (ADR-024)
  orders: async (params: { status?: string; q?: string }) =>
    get<{ orders: OrderSummary[]; counts: Record<OrderStatus, number> }>(
      `/orders?${query(params)}`,
    ),
  order: async (id: string) => get<OrderView>(`/orders/${id}`),
  newOrders: async () => get<{ count: number }>('/orders/new-count'),
  orderAction: async (
    id: string,
    action: OrderAction,
    body: { note?: string; reason?: string; deliveryFee?: string },
  ) => post<OrderView>(`/orders/${id}/${action}`, body),
  shopContact: async () => get<ShopContact>('/store/info'),
  storeSettings: async () => get<StoreSettings>('/store/settings'),
  setStoreSettings: async (input: StoreSettingsInput) =>
    request<StoreSettings>('PUT', '/store/settings', input),
  gifts: async (params: {
    from?: string;
    to?: string;
    recipientId?: string;
    kind?: string;
    locationId?: string;
  }) => get<Gift[]>(`/gifts?${query(params)}`),
  giftRecipients: async () => get<GiftRecipient[]>('/gift-recipients'),
  /** Goods out confirmed as a wholesale sale on the customer's account. */
  commitGoodsOut: async (id: string, terms: { partyId: string; amount: string; note?: string }) =>
    post<{ sessionId: string; movements: Movement[] }>(`/parties/goods-out/${id}`, terms),

  parties: async (params: { kind?: PartyKind; includeInactive?: boolean } = {}) =>
    get<Party[]>(
      `/parties?${query({ kind: params.kind, includeInactive: params.includeInactive ? 'true' : undefined })}`,
    ),
  party: async (id: string) => get<PartyDetail>(`/parties/${id}`),
  createParty: async (input: {
    kind: PartyKind;
    nameAr: string;
    phone?: string;
    currency: Currency;
    branch: Branch;
    notes?: string;
  }) => post<Party>('/parties', input),
  updateParty: async (
    id: string,
    patch: Partial<{
      nameAr: string;
      phone: string;
      currency: Currency;
      branch: Branch;
      notes: string;
      isActive: boolean;
    }>,
  ) => request<Party>('PATCH', `/parties/${id}`, patch),
  settleParty: async (
    id: string,
    input: {
      boxId?: string;
      byOwner?: boolean;
      wallet?: 'SYP' | 'USD';
      amount: string;
      paidOn?: string;
      note?: string;
    },
    idempotencyKey: string,
  ) =>
    request<{ balance: string }>('POST', `/parties/${id}/settle`, input, {
      'idempotency-key': idempotencyKey,
    }),
  undoPayment: async (id: string, entryId: string, reason: string, idempotencyKey: string) =>
    request<{ balance: string }>(
      'POST',
      `/parties/${id}/payments/${entryId}/undo`,
      { reason },
      { 'idempotency-key': idempotencyKey },
    ),
  partyStatement: async (id: string, params: { from?: string; to?: string }) =>
    get<PartyStatement>(`/parties/${id}/statement?${query(params)}`),
  confirmStatement: async (
    id: string,
    input: { through: string; balance: string },
    idempotencyKey: string,
  ) =>
    request<{ through: string }>('POST', `/parties/${id}/confirmations`, input, {
      'idempotency-key': idempotencyKey,
    }),
  partiesSummary: async () => get<PartiesSummary>('/parties/summary'),
  /** Confirmed receipts with no supplier, or counted as opening stock. */
  unsourcedReceipts: async () => get<UnsourcedReceipt[]>('/parties/unsourced-receipts'),
  /** Those receipts were this supplier's: bills on their account. */
  claimReceipts: async (
    id: string,
    input: { sessionIds: string[]; dryRun?: boolean },
    idempotencyKey: string,
  ) =>
    request<ClaimResult>('POST', `/parties/${id}/claim-receipts`, input, {
      'idempotency-key': idempotencyKey,
    }),
  supplierReceipts: async (id: string) => get<SupplierReceipt[]>(`/parties/${id}/receipts`),
  recostBills: async (
    id: string,
    input: { reason: string; dryRun?: boolean },
    idempotencyKey: string,
  ) =>
    request<RecostResult>('POST', `/parties/${id}/recost-bills`, input, {
      'idempotency-key': idempotencyKey,
    }),
  moveReceipts: async (
    id: string,
    input: { toPartyId: string; sessionIds: string[]; reason: string },
    idempotencyKey: string,
  ) =>
    request<{ receipts: number; pieces: number; value: string }>(
      'POST',
      `/parties/${id}/move-receipts`,
      input,
      { 'idempotency-key': idempotencyKey },
    ),
  settleUnassigned: async (
    input: {
      side: 'PAYABLE' | 'RECEIVABLE';
      boxId?: string;
      as?: 'OWNER' | 'OPENING';
      amount: string;
      note?: string;
    },
    idempotencyKey: string,
  ) =>
    request<{ left: string }>('POST', '/parties/unassigned', input, {
      'idempotency-key': idempotencyKey,
    }),

  stocktakes: async () => get<StocktakeSummary[]>('/stocktakes'),
  stocktake: async (id: string) => get<Stocktake>(`/stocktakes/${id}`),
  createStocktake: async (locationId: string) =>
    post<Stocktake>('/stocktakes', { locationId, scope: 'FULL' }),
  startStocktake: async (id: string) => post<Stocktake>(`/stocktakes/${id}/start`),
  scanCount: async (id: string, barcode: string, scanId: string) =>
    post<{ duplicate: boolean; line: StocktakeLine }>(`/stocktakes/${id}/scans`, {
      barcode,
      scanId,
    }),
  setCount: async (id: string, variantId: string, countedQuantity: number) =>
    request<Stocktake>('PATCH', `/stocktakes/${id}/lines/${variantId}`, { countedQuantity }),
  reviewStocktake: async (id: string, confirmUncountedAsZero = false) =>
    post<Stocktake>(`/stocktakes/${id}/review`, { confirmUncountedAsZero }),
  applyStocktake: async (id: string) =>
    post<{ stocktake: Stocktake; movements: Movement[] }>(`/stocktakes/${id}/apply`),
  cancelStocktake: async (id: string) => post<{ ok: true }>(`/stocktakes/${id}/cancel`),

  movements: async (params: { variantId?: string; locationId?: string; beforeSeq?: string }) =>
    get<HistoryRow[]>(
      `/inventory/movements?${new URLSearchParams(
        Object.fromEntries(Object.entries(params).filter(([, v]) => v)),
      )}`,
    ),
  summary: async () => get<SummaryRow[]>('/inventory/summary'),
  /** Applies a small take-away at once; anything else waits for approval (F-03). */
  /** «بدّل الكود» (ADR-032): pieces counted under a wrong code go to the right one, value and all. */
  /** «قطعة مش موجودة بالسيستم» (ADR-034): waiting ones, then those answered in the last two days. */
  missingPieces: async (locationId?: string) =>
    get<MissingPiece[]>(`/inventory/missing-pieces?${query({ locationId })}`),
  reportMissingPiece: async (locationId: string, description: string, barcode?: string) =>
    post<MissingPiece>('/inventory/missing-pieces', {
      locationId,
      description,
      ...(barcode ? { barcode } : {}),
    }),
  answerMissingPiece: async (id: string, answer: string) =>
    post<MissingPiece>(`/inventory/missing-pieces/${id}/answer`, { answer }),
  recode: async (
    input: {
      fromVariantId: string;
      toVariantId: string;
      locationId: string;
      quantity: number;
      note?: string;
    },
    idempotencyKey: string,
  ) => request<unknown>('POST', '/inventory/recode', input, { 'idempotency-key': idempotencyKey }),
  adjust: async (
    input: {
      variantId: string;
      locationId: string;
      delta: number;
      reasonCode: AdjustmentReason;
      note?: string;
    },
    idempotencyKey: string,
  ) =>
    request<{ status: 'APPLIED' | 'PENDING'; requestId: string | null }>(
      'POST',
      '/inventory/adjustments',
      input,
      { 'idempotency-key': idempotencyKey },
    ),
  /** «تراجع» (owner): undoes a manual adjustment or damage, exactly. */
  undoMovement: async (id: string, reason: string, idempotencyKey: string) =>
    request<{ movements: Movement[] }>(
      'POST',
      `/inventory/movements/${id}/undo`,
      { reason },
      { 'idempotency-key': idempotencyKey },
    ),
  adjustmentRequests: async (status?: 'PENDING' | 'APPROVED' | 'REJECTED') =>
    get<AdjustmentRequest[]>(`/inventory/adjustment-requests?${query({ status })}`),
  decideAdjustment: async (
    id: string,
    decision: 'approve' | 'reject',
    note: string | undefined,
    idempotencyKey: string,
  ) =>
    request<{ status: string }>(
      'POST',
      `/inventory/adjustment-requests/${id}/${decision}`,
      note ? { note } : {},
      { 'idempotency-key': idempotencyKey },
    ),
  /** تصحيح الاستلام (F-02): each line as it should have been, or part of it to another variant. */
  correctReceipt: async (
    sessionId: string,
    input: {
      changes: { variantId: string; quantity: number; toVariantId?: string; unitCost?: string }[];
      reason: string;
    },
    idempotencyKey: string,
  ) =>
    request<{ value: string }>('POST', `/parties/receipts/${sessionId}/correct`, input, {
      'idempotency-key': idempotencyKey,
    }),

  users: async () => get<Account[]>('/users'),
  createUser: async (input: {
    email: string;
    nameAr: string;
    roles: string[];
    branch: Branch | null;
  }) => post<{ user: Account; password: string }>('/users', input),
  updateUser: async (
    id: string,
    patch: { nameAr?: string; roles?: string[]; isActive?: boolean; branch?: Branch | null },
  ) => request<Account>('PATCH', `/users/${id}`, patch),
  shipments: async (status?: 'IN_TRANSIT' | 'RECEIVED') =>
    get<Shipment[]>(`/shipments?${query({ status })}`),
  /** Opens (or returns) the receiving scan of a shipment. */
  receiveShipment: async (id: string) => post<{ sessionId: string }>(`/shipments/${id}/receive`),
  resetPassword: async (id: string) => post<{ password: string }>(`/users/${id}/reset-password`),
  changePassword: async (currentPassword: string, newPassword: string) =>
    post<{ ok: true }>('/auth/change-password', { currentPassword, newPassword }),

  // Point of sale (ADR-014). A sale or refund carries an Idempotency-Key: one receipt per click.
  posToday: async () =>
    get<{
      day: string;
      receipts: number;
      refunds: number;
      total: string;
      totalBase: string;
      profitBase: string;
      pieces: number;
    }>('/retail/today'),
  currentShift: async (locationId: string) =>
    get<Shift | null>(`/retail/shifts/current?${query({ locationId })}`),
  shifts: async (locationId: string) => get<Shift[]>(`/retail/shifts?${query({ locationId })}`),
  /** What the drawer held when the store's last shift closed, to start the next one from. */
  lastCount: async (locationId: string) =>
    get<{ closedAt: string; counted: CashCount; moved: CashCount } | null>(
      `/retail/shifts/last-count?${query({ locationId })}`,
    ),
  shift: async (id: string) => get<Shift>(`/retail/shifts/${id}`),
  /** ADR-034: `note` says why, when the opening differs from the last count. */
  openShift: async (locationId: string, opening: CashCount, note?: string) =>
    post<Shift>('/retail/shifts', { locationId, opening, ...(note ? { note } : {}) }),
  /** «مصروف من الدرج» (ADR-047). */
  drawerExpense: async (
    id: string,
    input: { kind: DrawerExpenseKind; currency: 'SYP' | 'USD'; amount: string; reason: string },
    idempotencyKey: string,
  ) =>
    request<Shift>('POST', `/retail/shifts/${id}/expense`, input, {
      'idempotency-key': idempotencyKey,
    }),
  /** «سحبت للدرج» (ADR-045): out of the Sham Cash wallet, into the drawer. */
  withdrawWallet: async (
    id: string,
    input: { currency: 'SYP' | 'USD'; amount: string; fee: string },
    idempotencyKey: string,
  ) =>
    request<Shift>('POST', `/retail/shifts/${id}/withdraw-wallet`, input, {
      'idempotency-key': idempotencyKey,
    }),
  /** ADR-034: the right count of a closed shift, or the right opening of an open one. */
  correctCount: async (id: string, counted: CashCount, reason: string) =>
    post<Shift>(`/retail/shifts/${id}/correct-count`, { counted, reason }),
  correctOpening: async (id: string, opening: CashCount, reason: string) =>
    post<Shift>(`/retail/shifts/${id}/correct-opening`, { opening, reason }),
  /** ADR-032: `note` says why, when the count is far from what the drawer should hold. */
  closeShift: async (id: string, counted: CashCount, note?: string) =>
    post<Shift>(`/retail/shifts/${id}/close`, { counted, ...(note ? { note } : {}) }),
  wallet: async () => get<Wallet | null>('/retail/wallet'),
  setWallet: async (wallet: Wallet) => request<Wallet>('PUT', '/retail/wallet', wallet),
  posLookup: async (barcode: string, locationId: string) =>
    get<PosLookup>(`/retail/lookup?${query({ barcode, locationId })}`),
  /** A shift's receipts, one by its number, or the last sales of a piece at a store. */
  posSales: async (params: {
    shiftId?: string;
    receipt?: string;
    barcode?: string;
    locationId?: string;
  }) => get<PosSale[]>(`/retail/sales?${query(params)}`),
  posSale: async (id: string) => get<PosSale>(`/retail/sales/${id}`),
  sell: async (
    input: {
      shiftId: string;
      /** `price`: each piece sold for more than its price (ADR-037). */
      lines: {
        variantId: string;
        quantity: number;
        price?: { currency: 'SYP' | 'USD'; amount: string };
      }[];
      discount?: string;
      payments: Payment[];
      /** Dollars given back from the drawer, cents (ADR-044). */
      changeUsd?: string;
      /** `amount` in the currency the customer's account is kept in (ADR-038). */
      account?: { partyId: string; currency: 'SYP' | 'USD'; amount: string };
      member?: { memberId: string; spend: number };
      /** ADR-041: the wrong sale this one is made in place of. */
      replaces?: { saleId: string; reason: string };
      /** ADR-026: the till's own id for the sale; sent again, it is the same receipt. */
      clientRef?: string;
      /** ADR-026: sold without internet, at these prices and rates, at this moment. */
      offline?: {
        soldAt: string;
        prices: { variantId: string; unitPrice: string }[];
        rates: { SYP: string; TRY?: string };
      };
    },
    idempotencyKey: string,
  ) => request<PosSale>('POST', '/retail/sales', input, { 'idempotency-key': idempotencyKey }),
  /** ADR-041: a sale made by mistake, whole. */
  cancelSale: async (
    id: string,
    input: { shiftId: string; reason: string },
    idempotencyKey: string,
  ) =>
    request<PosSale>('POST', `/retail/sales/${id}/cancel`, input, {
      'idempotency-key': idempotencyKey,
    }),
  /** ADR-026: what the till keeps on itself to sell without internet. */
  offlinePack: async (locationId: string) =>
    get<OfflinePack>(`/retail/offline-pack?${query({ locationId })}`),

  // Membership and points (ADR-021).
  loyaltySettings: async () => get<LoyaltySettings>('/loyalty/settings'),
  updateLoyaltySettings: async (input: Omit<LoyaltySettings, 'updatedAt'>) =>
    request<LoyaltySettings>('PUT', '/loyalty/settings', input),
  members: async (q?: string) => get<Member[]>(`/members?${query({ q })}`),
  member: async (id: string) => get<MemberDetail>(`/members/${id}`),
  memberByCard: async (code: string) => get<Member>(`/members/card/${encodeURIComponent(code)}`),
  createMember: async (input: {
    nameAr: string;
    nameEn?: string;
    phone: string;
    birthDate?: string;
    notes?: string;
  }) => post<Member>('/members', input),
  updateMember: async (
    id: string,
    patch: Partial<{
      nameAr: string;
      nameEn: string;
      phone: string;
      birthDate: string | null;
      notes: string;
      isActive: boolean;
    }>,
  ) => request<Member>('PATCH', `/members/${id}`, patch),
  uploadMemberPhoto: async (id: string, image: string) =>
    post<Member>(`/members/${id}/photo`, { image }),
  adjustPoints: async (id: string, input: { points: number; reason: string }) =>
    post<Member>(`/members/${id}/points`, input),
  refund: async (
    saleId: string,
    /** `sameWay` (ADR-036): back in dollars or into the customer's wallet, as it was paid. */
    input: { shiftId: string; lines: ReturnedLine[]; reason: string; sameWay?: boolean },
    idempotencyKey: string,
  ) =>
    request<PosSale>('POST', `/retail/sales/${saleId}/refund`, input, {
      'idempotency-key': idempotencyKey,
    }),
  /** استبدال (ADR-032): pieces back and others out in one step; answers with the new sale. */
  exchange: async (
    saleId: string,
    input: {
      shiftId: string;
      lines: ReturnedLine[];
      reason: string;
      items: { variantId: string; quantity: number }[];
      /** The difference: pounds in cash, or the ways it is paid (ADR-044). */
      paid?: string;
      payments?: Payment[];
      changeUsd?: string;
    },
    idempotencyKey: string,
  ) =>
    request<PosSale>('POST', `/retail/sales/${saleId}/exchange`, input, {
      'idempotency-key': idempotencyKey,
    }),

  // Accounting (ADR-013). Posting carries an Idempotency-Key, so a double click posts once.
  glAccounts: async () => get<GlAccount[]>('/accounting/accounts'),
  createGlAccount: async (input: {
    parentId: string;
    nameAr: string;
    kind?: 'GENERAL' | 'CASH';
    currency?: Currency;
    branch?: Branch | null;
  }) => post<GlAccount>('/accounting/accounts', input),
  updateGlAccount: async (
    id: string,
    patch: { nameAr?: string; isActive?: boolean; branch?: Branch | null },
  ) => request<GlAccount>('PATCH', `/accounting/accounts/${id}`, patch),
  statement: async (id: string, range: Range) =>
    get<Statement>(`/accounting/accounts/${id}/statement?${query(range)}`),
  boxes: async () => get<CashBox[]>('/accounting/boxes'),
  entries: async (params: Range & { voucherType?: VoucherType }) =>
    get<JournalEntry[]>(`/accounting/entries?${query(params)}`),
  entry: async (id: string) => get<JournalEntry>(`/accounting/entries/${id}`),
  alerts: async () => get<OwnerAlert[]>('/alerts'),
  dismissAlert: async (key: string) => post<{ ok: true }>('/alerts/dismiss', { key }),
  postVoucher: async (voucher: Voucher, idempotencyKey: string) =>
    request<JournalEntry>('POST', '/accounting/entries', voucher, {
      'idempotency-key': idempotencyKey,
    }),
  reverseEntry: async (id: string, idempotencyKey: string) =>
    request<JournalEntry>(
      'POST',
      `/accounting/entries/${id}/reverse`,
      {},
      { 'idempotency-key': idempotencyKey },
    ),
  trialBalance: async (range: Range) =>
    get<TrialBalance>(`/accounting/reports/trial-balance?${query(range)}`),
  incomeStatement: async (range: Range) =>
    get<IncomeStatement>(`/accounting/reports/income?${query(range)}`),
  balanceSheet: async (params: { asOf?: string; branch?: Branch }) =>
    get<BalanceSheet>(`/accounting/reports/balance-sheet?${query(params)}`),
  checkBooks: async () => get<BooksCheck>('/accounting/check'),
  closingStatus: async () => get<ClosingStatus>('/accounting/periods'),
  employees: async (includeInactive = false) =>
    get<Employee[]>(`/payroll/employees?${query({ includeInactive: String(includeInactive) })}`),
  employee: async (id: string) => get<EmployeeDetail>(`/payroll/employees/${id}`),
  createEmployee: async (input: EmployeeInput) => post<Employee>('/payroll/employees', input),
  updateEmployee: async (id: string, patch: Partial<EmployeeInput> & { isActive?: boolean }) =>
    request<Employee>('PATCH', `/payroll/employees/${id}`, patch),
  advance: async (
    employeeId: string,
    kind: 'advances' | 'repayments',
    input: { boxId: string; amount: string; note?: string },
    idempotencyKey: string,
  ) =>
    request<{ balance: string }>('POST', `/payroll/employees/${employeeId}/${kind}`, input, {
      'idempotency-key': idempotencyKey,
    }),
  usageReport: async (week?: string) => get<UsageReport>(`/usage/report?${query({ week })}`),
  payrollSummary: async () => get<PayrollSummary>('/payroll/summary'),
  payrollRuns: async () => get<PayrollRun[]>('/payroll/runs'),
  payrollRun: async (id: string) => get<PayrollRunDetail>(`/payroll/runs/${id}`),
  createPayrollRun: async (
    input: { frequency: 'MONTHLY'; period: string } | { frequency: 'WEEKLY'; weekStart: string },
  ) => post<PayrollRunDetail>('/payroll/runs', input),
  updatePayrollLine: async (runId: string, lineId: string, patch: LinePatch) =>
    request<PayrollRunDetail>('PATCH', `/payroll/runs/${runId}/lines/${lineId}`, patch),
  removePayrollLine: async (runId: string, lineId: string) =>
    request<PayrollRunDetail>('DELETE', `/payroll/runs/${runId}/lines/${lineId}`),
  payrollAction: async (
    runId: string,
    action: 'approve' | 'cancel' | 'pay',
    idempotencyKey: string,
    body: { boxId?: string; lineIds?: string[] } = {},
  ) =>
    request<PayrollRunDetail>('POST', `/payroll/runs/${runId}/${action}`, body, {
      'idempotency-key': idempotencyKey,
    }),
  closeMonth: async (period: string) =>
    post<{ period: string; endsOn: string; revaluationEntryId: string | null }>(
      '/accounting/periods/close',
      { period },
    ),
};

/** A query string of the parameters that are set. */
function query(params: object): string {
  return new URLSearchParams(
    Object.entries(params).filter(
      (e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '',
    ),
  ).toString();
}
