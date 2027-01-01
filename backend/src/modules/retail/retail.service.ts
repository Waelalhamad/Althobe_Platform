import { Prisma } from '@prisma/client';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db, type Queryable, type Tx } from '../../shared/db.js';
import { NotFoundError, ValidationError } from '../../shared/errors.js';
import { uuidv7 } from '../../shared/ids.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { divRoundHalfUp, rateToMicros, toBaseAmount } from '../../shared/money.js';
import {
  assertAnyPermission,
  assertPermission,
  PERMISSIONS,
  type ActorContext,
  type WriteContext,
} from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import type { AccountingService } from '../accounting/accounting.service.js';
import {
  dollarPrice,
  shopSypPrice,
  type CatalogueService,
  type VariantView,
} from '../catalogue/catalogue.service.js';
import type { RatesService } from '../currency/rates.service.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { LocationsService } from '../locations/locations.service.js';
import type { LoyaltyService, RefundPoints, SalePoints } from '../loyalty/loyalty.service.js';
import type { PartiesService } from '../parties/parties.service.js';
import {
  leftInDollars,
  dollarsBack,
  DRAWER_CURRENCIES,
  netTotals,
  poundsOwed,
  refundValue,
  toDollars,
  toSyp,
  type DrawerCurrency,
  type PayMethod,
  type Rates,
} from './pos-money.js';
import {
  AccountAmountChangedError,
  CountMissingError,
  CountUnexplainedError,
  ExchangePeriodOverError,
  NoOpenShiftError,
  OfflineRateError,
  NoRetailPriceError,
  NotAStoreError,
  NothingToCorrectError,
  NotRefundableError,
  NotSameWayError,
  OpeningUnexplainedError,
  PaymentTooHighError,
  PaymentTooLowError,
  PriceBelowListError,
  PriceTooHighError,
  RateNotSetError,
  RefundTooLargeError,
  ShiftAlreadyOpenError,
  ShiftNotClosedError,
  ShiftNotOpenError,
  WalletOffError,
  WalletShortError,
  DrawerShortError,
  SaleNotCancellableError,
} from './retail.errors.js';
import {
  closeShiftSchema,
  correctCountSchema,
  correctOpeningSchema,
  exchangeSchema,
  openShiftSchema,
  refundSchema,
  saleSchema,
  salesQuerySchema,
  shiftsQuerySchema,
  walletSchema,
  withdrawalSchema,
  drawerExpenseSchema,
  type ExchangeInput,
  type RefundInput,
  type SaleInput,
  cancelSchema,
} from './retail.schema.js';

export interface RetailDeps {
  inventory: InventoryService;
  catalogue: CatalogueService;
  locations: LocationsService;
  rates: RatesService;
  accounting: AccountingService;
  parties: PartiesService;
  loyalty: LoyaltyService;
}

export interface ShiftCashView {
  currency: DrawerCurrency;
  opening: bigint;
  /** Paid in by customers. */
  takings: bigint;
  /** Given back as change, on sales. */
  change: bigint;
  /** Paid back on refunds. */
  refunds: bigint;
  /** ADR-045: in (or, below zero, out) by vouchers while the shift was open. */
  moved: bigint;
  expected: bigint;
  counted: bigint | null;
  difference: bigint | null;
}

export interface ShiftView {
  id: string;
  locationId: string;
  status: 'OPEN' | 'CLOSED';
  openedBy: { id: string; nameAr: string };
  openedAt: Date;
  closedBy: { id: string; nameAr: string } | null;
  closedAt: Date | null;
  /** Why it was closed far from what it should hold (ADR-032). */
  closeNote: string | null;
  /** Why it was opened with other money than the last count (ADR-034). */
  openingNote: string | null;
  journalEntryId: string | null;
  cash: ShiftCashView[];
  /** Into the Sham Cash wallet, less what went back out of it (ADR-036): compared with the app. */
  wallet: { currency: 'SYP' | 'USD'; net: bigint; count: number }[];
  /** ADR-045: all that is in the wallet now, this shift's sales with it. Null once closed. */
  walletLeft: { currency: 'SYP' | 'USD'; left: bigint }[] | null;
  /** ADR-045: the vouchers behind `moved`, oldest first. */
  moves: {
    entryId: string;
    at: Date;
    voucherType: string;
    voucherYear: number;
    voucherNo: number;
    /** Why; never for salaries and advances, which the till has no business reading. */
    memo: string | null;
    payroll: boolean;
    /** Who wrote it. */
    by: string;
    currency: DrawerCurrency;
    amount: bigint;
  }[];
  /** What was put right afterwards, newest first (ADR-034). */
  corrections: {
    id: string;
    kind: 'COUNT' | 'OPENING';
    currency: DrawerCurrency;
    before: bigint;
    after: bigint;
    reason: string;
    journalEntryId: string | null;
    createdBy: { id: string; nameAr: string };
    createdAt: Date;
  }[];
  salesCount: number;
  /** ADR-041: cancelled in this shift; in none of the other numbers. */
  cancelledCount: number;
  refundsCount: number;
  /** SYP minor units. */
  salesTotal: bigint;
  refundsTotal: bigint;
}

export interface SaleLineView {
  lineNo: number;
  variant: Pick<VariantView, 'id' | 'sku' | 'barcode' | 'title' | 'size'> & {
    productName: string;
  };
  quantity: number;
  unitPrice: bigint;
  /** Its price that day, when it was sold for more (ADR-037). Never on the customer's receipt. */
  listPrice: bigint | null;
  netTotal: bigint;
  refundOfLine: number | null;
  /** On a sale: how many of these pieces were refunded since. */
  refunded: number;
}

export interface SaleView {
  id: string;
  /** VOID: a sale cancelled in another shift than its own (ADR-041); in its own it is not listed. */
  kind: 'SALE' | 'REFUND' | 'VOID';
  receiptYear: number;
  receiptNo: number;
  shiftId: string;
  locationId: string;
  refundOfId: string | null;
  subtotal: bigint;
  discount: bigint;
  total: bigint;
  totalBase: bigint;
  change: bigint;
  sypRate: string;
  /** على الحساب: what the customer owes for it (on a refund: what went back on the account). */
  onAccount: bigint;
  /** ADR-038: the same in USD cents when their account is kept in dollars; 0 when in pounds. */
  onAccountUsd: bigint;
  party: { id: string; nameAr: string } | null;
  /**
   * The member (ADR-021) with their balance now. On a sale: points spent (and their SYP value)
   * and points earned; on a refund: points given back and points taken back.
   */
  member: { id: string; code: string; nameAr: string; points: number } | null;
  pointsSpent: number;
  pointsSyp: bigint;
  pointsEarned: number;
  note: string | null;
  createdBy: { id: string; nameAr: string };
  createdAt: Date;
  /**
   * An exchange (ADR-032): on the new sale, the pieces that came back for it; on their refund, the
   * new sale. `cash`: what went into the drawer for it, SYP; below zero, what came out.
   */
  exchange: {
    id: string;
    receiptYear: number;
    receiptNo: number;
    total: bigint;
    cash: bigint;
    lines: { variant: SaleLineView['variant']; quantity: number; netTotal: bigint }[];
  } | null;
  lines: SaleLineView[];
  payments: {
    method: PayMethod;
    currency: DrawerCurrency;
    amount: bigint;
    rate: string;
    base: bigint;
  }[];
  /** ADR-041: cancelled as a mistake, and the right sale made in its place, if there is one. */
  cancelled: {
    at: Date;
    by: string;
    reason: string;
    replacedBy: ReceiptRef | null;
  } | null;
  /** The wrong sale this one was made in place of. */
  replaces: ReceiptRef | null;
  /** On a refund or a VOID: the sale it is about. */
  refundOf: ReceiptRef | null;
  /**
   * A sale paid whole in dollars, or whole into the wallet, can go back the same way (ADR-036);
   * null: only pounds from the drawer.
   */
  sameWay: { method: PayMethod; currency: 'SYP' | 'USD' } | null;
}

export interface ReceiptRef {
  id: string;
  receiptYear: number;
  receiptNo: number;
}

const receiptRef = { select: { id: true, receiptYear: true, receiptNo: true } } as const;

/** The other half of an exchange (ADR-032), as its receipt prints it. */
const otherHalf = {
  id: true,
  receiptYear: true,
  receiptNo: true,
  total: true,
  change: true,
  payments: { select: { method: true, currency: true, amount: true } },
  lines: {
    select: { variantId: true, quantity: true, netTotal: true },
    orderBy: { lineNo: 'asc' as const },
  },
} satisfies Prisma.PosSaleSelect;

const saleInclude = {
  createdBy: { select: { id: true, nameAr: true } },
  lines: { orderBy: { lineNo: 'asc' } },
  payments: true,
  party: { select: { id: true, nameAr: true } },
  replaces: receiptRef,
  replacedBy: receiptRef,
  refundOf: receiptRef,
  refunds: {
    select: {
      kind: true,
      note: true,
      createdAt: true,
      createdBy: { select: { nameAr: true } },
      total: true,
      onAccount: true,
      onAccountUsd: true,
      payments: { select: { currency: true, amount: true } },
      lines: { select: { refundOfLine: true, quantity: true } },
    },
  },
  exchangeOf: { select: otherHalf },
  exchangedFor: { select: otherHalf },
} satisfies Prisma.PosSaleInclude;

type SaleRow = Prisma.PosSaleGetPayload<{ include: typeof saleInclude }>;

type SaleData = ReturnType<typeof saleSchema.parse>;
type RefundData = ReturnType<typeof refundSchema.parse>;

/** What pieces brought back are worth to the customer: in cash, and off what they owe. */
interface ReturnCredit {
  refundId: string;
  cash: bigint;
  account: { partyId: string; amount: bigint; currency: 'SYP' | 'USD' } | null;
}

/** The owner's rule (2026-12-26): a cashier exchanges within a week of the sale. */
const EXCHANGE_DAYS = 7;
/** A drawer further than this from what it should hold is closed only with a reason: 10 $. */
const EXPLAIN_ABOVE_BASE = 1_000n;
/** No sale gives back more than this: 1,000 $. A barcode read as money is billions. */
const MOST_CHANGE_BASE = 100_000n;
/** A piece is never sold for more than this many times its price (ADR-037). */
const MOST_TIMES = 10n;

/** ADR-041: the receipts that count in a shift: a sale cancelled in it, and its undoing, do not. */
function standing<T extends { id: string; kind: string; refundOfId: string | null }>(
  sales: T[],
): T[] {
  const here = new Set(sales.map((s) => s.id));
  const voids = sales.filter((s) => s.kind === 'VOID' && here.has(s.refundOfId!));
  const gone = new Set(voids.flatMap((v) => [v.id, v.refundOfId!]));
  return sales.filter((s) => !gone.has(s.id));
}

/** Paid out of the drawer to an employee: who and how much for is not the till's to read. */
const PAYROLL_SOURCES = new Set(['PAYROLL_PAYMENT', 'EMPLOYEE_ADVANCE']);

const movedOf = (moves: { currency: string; amount: bigint }[], currency: DrawerCurrency) =>
  moves.reduce((s, m) => (m.currency === currency ? s + m.amount : s), 0n);

const least = (a: bigint, b: bigint) => (a < b ? a : b);

/** The store's point of sale (ADR-014): shifts, sales, refunds; posting to stock and the books. */
export function createRetailService(db: Db, deps: RetailDeps) {
  async function ownerRates(): Promise<Rates> {
    const list = await deps.rates.listRates();
    const rates: Rates = { USD: '1' };
    for (const r of list) if (r.rate) rates[r.currency] = r.rate;
    return rates;
  }

  function requireRate(rates: Rates, currency: DrawerCurrency): string {
    const rate = rates[currency];
    if (!rate) throw new RateNotSetError(currency);
    return rate;
  }

  /**
   * ADR-026: the rates an offline sale was paid at, as the till held them. A rate may have moved
   * during the outage, but not far: one more than a quarter off today's is a mistake, not a change.
   */
  function tillRates(today: Rates, till: { SYP: string; TRY?: string | undefined }): Rates {
    const out: Rates = { USD: '1' };
    for (const currency of ['SYP', 'TRY'] as const) {
      const rate = till[currency];
      if (!rate) continue;
      const now = today[currency];
      if (now) {
        const [a, b] = [rateToMicros(rate), rateToMicros(now)];
        if (a * 4n < b * 3n || a * 4n > b * 5n) throw new OfflineRateError(currency, rate, now);
      }
      out[currency] = rate;
    }
    return out;
  }

  /** The shift row, locked: sales and the close of one drawer happen one at a time. */
  async function lockShift(tx: Tx, id: string) {
    const [row] = await tx.$queryRaw<
      { id: string; status: string; location_id: string; opened_by: string; opened_at: Date }[]
    >(Prisma.sql`
      SELECT "id", "status", "location_id", "opened_by", "opened_at" FROM "pos_shifts"
      WHERE "id" = ${id}::uuid FOR UPDATE`);
    if (!row) throw new NotFoundError('shift', id);
    return row;
  }

  async function openShiftOf(tx: Tx, id: string) {
    const shift = await lockShift(tx, id);
    if (shift.status !== 'OPEN') throw new ShiftNotOpenError(id);
    return shift;
  }

  /** Gap-free receipt numbers per kind and year; the counter row stays locked until commit. */
  async function nextReceipt(tx: Tx, kind: SaleView['kind'], year: number): Promise<number> {
    const [row] = await tx.$queryRaw<{ last_no: number }[]>(Prisma.sql`
      INSERT INTO "pos_counters" ("kind", "year", "last_no") VALUES (${kind}, ${year}, 1)
      ON CONFLICT ("kind", "year") DO UPDATE SET "last_no" = "pos_counters"."last_no" + 1
      RETURNING "last_no"`);
    return row!.last_no;
  }

  async function shiftView(q: Queryable, id: string): Promise<ShiftView> {
    const shift = await q.posShift.findUnique({
      where: { id },
      include: {
        cash: true,
        openedBy: { select: { id: true, nameAr: true } },
        closedBy: { select: { id: true, nameAr: true } },
        sales: {
          select: {
            id: true,
            kind: true,
            total: true,
            change: true,
            payments: true,
            refundOfId: true,
          },
        },
        corrections: {
          include: { createdBy: { select: { id: true, nameAr: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!shift) throw new NotFoundError('shift', id);
    const sales = standing(shift.sales);
    // ADR-045: a closed shift keeps what it was counted against; one closed before that, nothing.
    const open = shift.status === 'OPEN';
    const known = open || shift.cash.some((c) => c.moved !== null);
    const moves = known
      ? await deps.accounting.drawerMovements(q, shift.openedAt, shift.closedAt)
      : [];
    const cash = DRAWER_CURRENCIES.map((currency): ShiftCashView => {
      const row = shift.cash.find((c) => c.currency === currency);
      const paid = sales.flatMap((s) =>
        s.payments
          .filter((p) => p.method === 'CASH' && p.currency === currency)
          .map((p) => ({ amount: p.amount, sold: s.kind === 'SALE' })),
      );
      const takings = paid.filter((p) => p.amount > 0n).reduce((s, p) => s + p.amount, 0n);
      const out = (sold: boolean) =>
        -paid.filter((p) => p.amount < 0n && p.sold === sold).reduce((s, p) => s + p.amount, 0n);
      const refunds = out(false);
      // Dollars given back on a sale are change too (ADR-044).
      const change =
        out(true) + (currency === 'SYP' ? sales.reduce((s, sale) => s + sale.change, 0n) : 0n);
      const opening = row?.opening ?? 0n;
      const moved = open ? movedOf(moves, currency) : (row?.moved ?? 0n);
      const expected = opening + takings - change - refunds + moved;
      const counted = row?.counted ?? null;
      return {
        currency,
        opening,
        takings,
        change,
        refunds,
        moved,
        expected,
        counted,
        difference: counted === null ? null : counted - expected,
      };
    });
    const sent = sales.flatMap((s) => s.payments.filter((p) => p.method === 'SHAM_CASH'));
    const wallet = (['SYP', 'USD'] as const)
      .map((currency) => sent.filter((p) => p.currency === currency))
      .flatMap((own) =>
        own.length
          ? [
              {
                currency: own[0]!.currency as 'SYP' | 'USD',
                net: own.reduce((s, p) => s + p.amount, 0n),
                count: own.length,
              },
            ]
          : [],
      );
    const of = (kind: string) => sales.filter((s) => s.kind === kind);
    return {
      id: shift.id,
      locationId: shift.locationId,
      status: shift.status as ShiftView['status'],
      openedBy: shift.openedBy,
      openedAt: shift.openedAt,
      closedBy: shift.closedBy,
      closedAt: shift.closedAt,
      closeNote: shift.closeNote,
      openingNote: shift.openingNote,
      journalEntryId: shift.journalEntryId,
      cash,
      wallet,
      walletLeft: open ? await walletLeft(q) : null,
      moves: moves.map((m) => {
        const payroll = PAYROLL_SOURCES.has(m.sourceType ?? '');
        return {
          entryId: m.entryId,
          at: m.at,
          voucherType: m.voucherType,
          voucherYear: m.voucherYear,
          voucherNo: m.voucherNo,
          memo: payroll ? null : m.memo,
          payroll,
          by: m.createdBy,
          currency: m.currency,
          amount: m.amount,
        };
      }),
      corrections: shift.corrections.map((c) => ({
        id: c.id,
        kind: c.kind as ShiftView['corrections'][number]['kind'],
        currency: c.currency as DrawerCurrency,
        before: c.beforeAmount,
        after: c.afterAmount,
        reason: c.reason,
        journalEntryId: c.journalEntryId,
        createdBy: c.createdBy,
        createdAt: c.createdAt,
      })),
      salesCount: of('SALE').length,
      cancelledCount: (shift.sales.length - sales.length) / 2 + of('VOID').length,
      refundsCount: of('REFUND').length,
      salesTotal: of('SALE').reduce((s, x) => s + x.total, 0n),
      refundsTotal: of('REFUND').reduce((s, x) => s + x.total, 0n),
    };
  }

  /**
   * ADR-045: the wallet as the app should show it: what the books hold, and the sales of shifts still
   * open, which reach the books when they close.
   */
  async function walletLeft(q: Queryable) {
    const books = await deps.accounting.walletBalances(q);
    const pending = await q.posPayment.groupBy({
      by: ['currency'],
      where: { method: 'SHAM_CASH', sale: { shift: { status: 'OPEN' } } },
      _sum: { amount: true },
    });
    return (['SYP', 'USD'] as const).map((currency) => ({
      currency,
      left: books[currency] + (pending.find((p) => p.currency === currency)?._sum.amount ?? 0n),
    }));
  }

  /**
   * What the store's last closed shift counted (as corrected since), or null before the first; and
   * what vouchers moved since, until the next one opened (ADR-045).
   */
  async function lastCountOf(q: Queryable, locationId: string) {
    const last = await q.posShift.findFirst({
      where: { locationId, status: 'CLOSED' },
      orderBy: { closedAt: 'desc' },
      include: { cash: true },
    });
    if (!last?.closedAt) return null;
    const next = await q.posShift.findFirst({
      where: { locationId, status: 'OPEN' },
      select: { openedAt: true },
    });
    // All since it opened, less what it was counted against: a voucher saved in the same moment as the
    // closing is in one of the two, never in neither.
    const known = last.cash.some((c) => c.moved !== null);
    const moves = await deps.accounting.drawerMovements(
      q,
      known ? last.openedAt : last.closedAt,
      next?.openedAt ?? null,
    );
    return {
      closedAt: last.closedAt,
      counted: Object.fromEntries(last.cash.map((c) => [c.currency, c.counted ?? 0n])),
      moved: Object.fromEntries(
        last.cash.map((c) => [
          c.currency,
          movedOf(moves, c.currency as DrawerCurrency) - (c.moved ?? 0n),
        ]),
      ),
    };
  }

  /**
   * ADR-034: writes the amounts that change, one correction per currency, and returns them. The
   * caller has locked the shift and checked that this kind can be corrected on it.
   */
  async function correctCash(
    tx: Tx,
    shift: { id: string; entryId: string | null; openedAt: Date },
    kind: 'COUNT' | 'OPENING',
    right: Partial<Record<DrawerCurrency, bigint | undefined>>,
    reason: string,
    userId: string,
  ) {
    const rows = await tx.posShiftCash.findMany({ where: { shiftId: shift.id } });
    const changes = DRAWER_CURRENCIES.flatMap((currency) => {
      const row = rows.find((r) => r.currency === currency);
      const before = (kind === 'COUNT' ? row?.counted : row?.opening) ?? 0n;
      const after = right[currency];
      return after === undefined || after === before ? [] : [{ currency, before, after }];
    });
    if (!changes.length) throw new NothingToCorrectError(shift.id);
    for (const c of changes) {
      const id = uuidv7();
      // An opening is money already in the store box: only a count moves the books.
      const journalEntryId =
        kind === 'COUNT'
          ? await deps.accounting.postShiftCorrection(tx, {
              correctionId: id,
              createdById: userId,
              memo: `تصحيح المعدود — وردية ${shift.openedAt.toISOString().slice(0, 10)} — ${reason}`,
              currency: c.currency,
              amount: c.after - c.before,
              shiftEntryId: shift.entryId,
            })
          : null;
      await tx.posShiftCorrection.create({
        data: {
          id,
          shiftId: shift.id,
          kind,
          currency: c.currency,
          beforeAmount: c.before,
          afterAmount: c.after,
          reason,
          journalEntryId,
          createdById: userId,
        },
      });
      await tx.posShiftCash.update({
        where: { shiftId_currency: { shiftId: shift.id, currency: c.currency } },
        data: kind === 'COUNT' ? { counted: c.after } : { opening: c.after },
      });
    }
    await writeAudit(tx, {
      actorId: userId,
      action: kind === 'COUNT' ? 'retail.shift.correct_count' : 'retail.shift.correct_opening',
      entityType: 'pos_shift',
      entityId: shift.id,
      after: { changes, reason },
    });
  }

  async function saleViews(q: Queryable, rows: SaleRow[]): Promise<SaleView[]> {
    const variants = await deps.catalogue.variantsByIds(q, [
      ...new Set(
        rows.flatMap((r) =>
          [r, r.exchangeOf, r.exchangedFor].flatMap((x) => x?.lines.map((l) => l.variantId) ?? []),
        ),
      ),
    ]);
    const byId = new Map(variants.map((v) => [v.id, v]));
    const members = new Map(
      (
        await deps.loyalty.membersByIds(q, [
          ...new Set(rows.flatMap((r) => (r.memberId ? [r.memberId] : []))),
        ])
      ).map((m) => [m.id, m]),
    );
    const pieceOf = (id: string) => {
      const v = byId.get(id);
      return {
        id,
        sku: v?.sku ?? '',
        barcode: v?.barcode ?? '',
        title: v?.title ?? '',
        size: v?.size ?? null,
        productName: v?.product.nameAr ?? '',
      };
    };
    return rows.map((r) => {
      const other = r.exchangeOf ?? r.exchangedFor;
      const voided = r.refunds.find((x) => x.kind === 'VOID');
      const member = r.memberId ? members.get(r.memberId) : undefined;
      const refunded = new Map<number, number>();
      for (const refund of r.refunds) {
        for (const l of refund.lines) {
          if (l.refundOfLine !== null) {
            refunded.set(l.refundOfLine, (refunded.get(l.refundOfLine) ?? 0) + l.quantity);
          }
        }
      }
      return {
        id: r.id,
        kind: r.kind as SaleView['kind'],
        receiptYear: r.receiptYear,
        receiptNo: r.receiptNo,
        shiftId: r.shiftId,
        locationId: r.locationId,
        refundOfId: r.refundOfId,
        subtotal: r.subtotal,
        discount: r.discount,
        total: r.total,
        totalBase: r.totalBase,
        change: r.change,
        sypRate: r.sypRate.toString(),
        onAccount: r.onAccount,
        onAccountUsd: r.onAccountUsd,
        party: r.party,
        member: member
          ? { id: member.id, code: member.code, nameAr: member.nameAr, points: member.points }
          : null,
        pointsSpent: r.pointsSpent,
        pointsSyp: r.pointsSyp,
        pointsEarned: r.pointsEarned,
        note: r.note,
        createdBy: r.createdBy,
        createdAt: r.createdAt,
        exchange: other
          ? {
              id: other.id,
              receiptYear: other.receiptYear,
              receiptNo: other.receiptNo,
              total: other.total,
              cash: other.payments
                .filter((p) => p.method === 'CASH' && p.currency === 'SYP')
                .reduce((sum, p) => sum + p.amount, -other.change),
              lines: other.lines.map((l) => ({
                variant: pieceOf(l.variantId),
                quantity: l.quantity,
                netTotal: l.netTotal,
              })),
            }
          : null,
        lines: r.lines.map((l) => {
          return {
            lineNo: l.lineNo,
            variant: pieceOf(l.variantId),
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            listPrice: l.listPrice,
            netTotal: l.netTotal,
            refundOfLine: l.refundOfLine,
            refunded: refunded.get(l.lineNo) ?? 0,
          };
        }),
        sameWay: sameWayOf(r),
        cancelled: voided
          ? {
              at: voided.createdAt,
              by: voided.createdBy.nameAr,
              reason: voided.note ?? '',
              replacedBy: r.replacedBy,
            }
          : null,
        replaces: r.replaces,
        refundOf: r.refundOf,
        payments: r.payments.map((p) => ({
          method: p.method as PayMethod,
          currency: p.currency as DrawerCurrency,
          amount: p.amount,
          rate: p.rate.toString(),
          base: p.base,
        })),
      };
    });
  }

  /** ADR-036: paid whole in one way that is not pounds in the drawer, with nothing else to it. */
  function sameWayOf(sale: {
    kind: string;
    change: bigint;
    onAccount: bigint;
    pointsSyp: bigint;
    exchangeOf: unknown;
    payments: { method: string; currency: string }[];
  }): SaleView['sameWay'] {
    const [only, more] = sale.payments;
    if (sale.kind !== 'SALE' || !only || more || sale.exchangeOf) return null;
    if (sale.change !== 0n || sale.onAccount !== 0n || sale.pointsSyp !== 0n) return null;
    if (only.currency === 'TRY' || (only.method === 'CASH' && only.currency === 'SYP')) return null;
    return { method: only.method as PayMethod, currency: only.currency as 'SYP' | 'USD' };
  }

  async function walletOf(q: Queryable) {
    const row = await q.shamCashWallet.findUnique({ where: { id: 1 } });
    return row && { address: row.address, ownerName: row.ownerName, isActive: row.isActive };
  }

  async function saleView(q: Queryable, id: string): Promise<SaleView> {
    const row = await q.posSale.findUnique({ where: { id }, include: saleInclude });
    if (!row) throw new NotFoundError('sale', id);
    return (await saleViews(q, [row]))[0]!;
  }

  const year = () => new Date().getUTCFullYear();

  /**
   * One sale inside the caller's transaction; returns its id. `credit`: pieces brought back in
   * the same step pay for it (ADR-032).
   */
  async function sellInTx(
    tx: Tx,
    data: SaleData,
    ctx: { userId: string },
    credit?: ReturnCredit,
  ): Promise<string> {
    const discount = data.discount ?? 0n;
    const offline = data.offline;
    const shift = await openShiftOf(tx, data.shiftId);

    const quantities = new Map<string, number>();
    for (const l of data.lines) {
      quantities.set(l.variantId, (quantities.get(l.variantId) ?? 0) + l.quantity);
    }
    const ids = [...quantities.keys()];
    const variants = await deps.catalogue.variantsByIds(tx, ids);
    const byId = new Map(variants.map((v) => [v.id, v]));
    for (const vid of ids) if (!byId.has(vid)) throw new NotFoundError('variant', vid);
    // Offline, the customer paid the price the till showed; online, today's price
    // (ADR-027: the dollar price in pounds, unless a pound price was typed).
    const offlinePrice = new Map(offline?.prices.map((p) => [p.variantId, p.unitPrice]));
    const todayRates = await ownerRates();
    // ADR-028: priced at the shop's rate; the books still use the owner's.
    const shop = await deps.rates.shopRate();
    const priceOf = (vid: string) =>
      offline
        ? offlinePrice.get(vid)
        : (shopSypPrice(byId.get(vid)!.prices, shop.rate) ?? undefined);
    const unpriced = ids.filter((vid) => !priceOf(vid));
    if (unpriced.length) throw new NoRetailPriceError(unpriced);

    // ADR-037: sold for more than its price. In dollars, its pounds follow like any dollar price.
    const raised = new Map(data.lines.flatMap((l) => (l.price ? [[l.variantId, l.price]] : [])));
    const listPrices = new Map<string, bigint>();
    const prices = ids.map((vid) => {
      const list = priceOf(vid)!;
      const own = offline ? undefined : raised.get(vid);
      if (!own) return list;
      const known = byId.get(vid)!.prices;
      const listDollars = dollarPrice(known);
      const price =
        own.currency === 'SYP'
          ? own.amount
          : shopSypPrice(
              { ...known, retailSyp: null, retailUsd: { amount: own.amount, currency: 'USD' } },
              shop.rate,
            );
      if (price === null) throw new RateNotSetError('SYP');
      if (price < list || (own.currency === 'USD' && listDollars && own.amount < listDollars))
        throw new PriceBelowListError(vid, list);
      if (price > list * MOST_TIMES) throw new PriceTooHighError(vid, list);
      if (price > list) listPrices.set(vid, list);
      return price;
    });
    const lineTotals = ids.map((vid, i) => prices[i]! * BigInt(quantities.get(vid)!));
    const subtotal = lineTotals.reduce((s, t) => s + t, 0n);
    if (discount >= subtotal) {
      throw new ValidationError([
        { path: 'discount', message: 'The discount must be less than the total' },
      ]);
    }
    const total = subtotal - discount;

    const rates = offline ? tillRates(todayRates, offline.rates) : todayRates;
    const sypRate = requireRate(rates, 'SYP');
    // Brought back on account: what is taken instead goes on it too, as far as it went. On one
    // kept in dollars (ADR-038), all that is not paid does, and is worked out below.
    const account = credit
      ? credit.account && { ...credit.account, amount: least(credit.account.amount, total) }
      : data.account;
    const inDollars = account?.currency === 'USD';
    let onAccount = inDollars ? 0n : (account?.amount ?? 0n);
    if (onAccount > total) {
      throw new ValidationError([{ path: 'account', message: 'More on account than the total' }]);
    }
    let customer = account
      ? await deps.parties.customerForSale(tx, account.partyId, account.currency)
      : null;
    const totalBase = toBaseAmount(total, 'SYP', sypRate);
    const points: SalePoints | null = data.member
      ? await deps.loyalty.salePoints(tx, {
          memberId: data.member.memberId,
          spend: data.member.spend,
          total,
          totalBase,
          toSyp: (usdCents) => toSyp(usdCents, 'USD', rates),
        })
      : null;
    const pointsSyp = points?.spentSyp ?? 0n;
    if (onAccount + pointsSyp > total) {
      throw new ValidationError([
        { path: 'account', message: 'More on account than is left after the points' },
      ]);
    }
    const paid = new Map<string, { method: PayMethod; currency: DrawerCurrency; amount: bigint }>();
    const pay = (method: PayMethod, currency: DrawerCurrency, amount: bigint) => {
      const key = `${method}:${currency}`;
      paid.set(key, { method, currency, amount: (paid.get(key)?.amount ?? 0n) + amount });
    };
    for (const p of data.payments) pay(p.method, p.currency, p.amount);
    // ADR-044: dollars given back leave the drawer, whatever way the bill was paid.
    if (data.changeUsd > 0n) pay('CASH', 'USD', -data.changeUsd);
    if (data.payments.some((p) => p.method === 'SHAM_CASH') && !(await walletOf(tx))?.isActive)
      throw new WalletOffError();
    // Change comes back from cash only; what goes on account or is paid with points is
    // not paid now.
    let cashDue = total - onAccount - pointsSyp;
    // The pieces brought back pay first, as far as they go; the drawer gave their whole
    // value on the refund, so what is left of it stays with the customer.
    const fromReturn = credit ? least(credit.cash, cashDue) : 0n;
    if (fromReturn > 0n) pay('CASH', 'SYP', fromReturn);
    let pounds = 0n;
    let dollars = 0n;
    for (const { currency, amount } of paid.values()) {
      requireRate(rates, currency);
      if (currency === 'USD') dollars += amount;
      else pounds += toSyp(amount, currency, rates);
    }
    // ADR-036: whoever pays in dollars pays the dollar prices, not the rounded pounds at a rate.
    const shopRate = (offline ? null : shop.rate) ?? sypRate;
    let dollarsDue = ids.reduce(
      (sum, vid, i) => {
        const own = raised.get(vid);
        const usd = offline
          ? null
          : own
            ? own.currency === 'USD'
              ? own.amount
              : null
            : dollarPrice(byId.get(vid)!.prices);
        return (
          sum + (usd ? usd * BigInt(quantities.get(vid)!) : toDollars(lineTotals[i]!, shopRate))
        );
      },
      -toDollars(subtotal - cashDue, shopRate),
    );
    let onAccountUsd = 0n;
    if (inDollars) {
      const left = leftInDollars(cashDue, dollarsDue, pounds, dollars);
      if (!credit && left.usd !== account.amount) {
        throw new AccountAmountChangedError(account.amount, left.usd);
      }
      onAccountUsd = left.usd;
      onAccount = left.syp;
      if (onAccountUsd > 0n) {
        // What was paid is exactly the rest: there is no change on a bill that is still owed.
        cashDue = pounds;
        dollarsDue = dollars;
      } else customer = null;
    }
    const buyRate = (offline ? null : shop.buyRate) ?? shopRate;
    const owed =
      onAccountUsd > 0n ? cashDue : poundsOwed(cashDue, dollarsDue, dollars, shopRate, buyRate);
    const paidSyp = pounds + toSyp(dollars, 'USD', { SYP: shopRate });
    if (pounds < owed) throw new PaymentTooLowError(cashDue, paidSyp);
    const change = pounds - owed;
    const changeBase = toBaseAmount(change, 'SYP', sypRate);
    if (changeBase + data.changeUsd > MOST_CHANGE_BASE)
      throw new PaymentTooHighError(cashDue, paidSyp);
    const poundsBase = [...paid.values()].reduce(
      (s, p) =>
        p.currency === 'USD'
          ? s
          : s + toBaseAmount(p.amount, p.currency, requireRate(rates, p.currency)),
      0n,
    );
    const onAccountBase = onAccountUsd || toBaseAmount(onAccount, 'SYP', sypRate);
    // With dollars in it, paid or owed, it was sold for what came in, to the cent (ADR-036, ADR-044):
    // the dollar prices are not the rounded pounds, and the books hold no difference between them.
    const soldBase =
      dollars !== 0n || onAccountUsd > 0n
        ? dollars + poundsBase - changeBase + onAccountBase + (points?.spentBase ?? 0n)
        : totalBase;

    const saleId = uuidv7();
    const movements = await deps.inventory.postRetailMovements(
      tx,
      {
        kind: 'SALE',
        locationId: shift.location_id,
        saleId,
        lines: ids.map((vid) => ({ variantId: vid, quantity: quantities.get(vid)! })),
        note: data.note ?? null,
      },
      ctx,
    );
    const costOf = new Map(movements.map((m) => [m.variantId, m.unitCostBaseAmount ?? 0n]));
    const nets = netTotals(lineTotals, discount);
    const receiptNo = await nextReceipt(tx, 'SALE', year());
    await tx.posSale.create({
      data: {
        id: saleId,
        kind: 'SALE',
        receiptYear: year(),
        receiptNo,
        shiftId: shift.id,
        locationId: shift.location_id,
        subtotal,
        discount,
        total,
        totalBase: soldBase,
        change,
        sypRate,
        partyId: customer?.id ?? null,
        onAccount,
        onAccountBase,
        onAccountUsd,
        memberId: points?.memberId ?? null,
        pointsSpent: points?.spent ?? 0,
        pointsSyp,
        pointsBase: points?.spentBase ?? 0n,
        pointsEarned: points?.earned ?? 0,
        note: data.note ?? null,
        clientRef: data.clientRef ?? null,
        exchangeOfId: credit?.refundId ?? null,
        replacesId: data.replaces?.saleId ?? null,
        offline: Boolean(offline),
        // When it was sold, not when the till got through: within its shift, never ahead.
        ...(offline
          ? {
              createdAt: new Date(
                Math.min(Date.now(), Math.max(shift.opened_at.getTime(), offline.soldAt.getTime())),
              ),
            }
          : {}),
        createdById: ctx.userId,
        lines: {
          create: ids.map((vid, i) => ({
            lineNo: i + 1,
            variantId: vid,
            quantity: quantities.get(vid)!,
            unitPrice: prices[i]!,
            listPrice: listPrices.get(vid) ?? null,
            netTotal: nets[i]!,
            unitCostBase: costOf.get(vid) ?? 0n,
          })),
        },
        payments: {
          create: [...paid.values()]
            .filter((p) => p.amount !== 0n)
            .map(({ method, currency, amount }) => ({
              method,
              currency,
              amount,
              rate: rates[currency]!,
              base: currency === 'USD' ? amount : toBaseAmount(amount, currency, rates[currency]!),
            })),
        },
      },
    });
    if (customer) {
      await deps.parties.recordPosSale(tx, {
        saleId,
        partyId: customer.id,
        currency: onAccountUsd ? 'USD' : 'SYP',
        amount: onAccountUsd || onAccount,
        base: onAccountBase,
        receipt: `${year()}/${receiptNo}`,
        createdById: ctx.userId,
      });
    }
    if (points) await deps.loyalty.recordSale(tx, saleId, points, ctx.userId);
    return saleId;
  }

  /**
   * ADR-041: a whole sale that never was, undone inside the caller's transaction: the pieces are back
   * at the cost they left with, every payment goes back the way it came, and the customer's account
   * and points are as they were. A receipt of the open shift is a cashier's to put right with the
   * right sale; to cancel it, or to touch one of an earlier shift, takes a manager.
   */
  async function voidInTx(
    tx: Tx,
    saleId: string,
    data: { shiftId: string; reason: string },
    ctx: ActorContext,
  ): Promise<string> {
    const shift = await openShiftOf(tx, data.shiftId);
    const original = await tx.posSale.findUnique({ where: { id: saleId }, include: saleInclude });
    if (!original || original.locationId !== shift.location_id) {
      throw new NotFoundError('sale', saleId);
    }
    if (original.kind !== 'SALE') throw new SaleNotCancellableError(saleId, 'NOT_A_SALE');
    if (original.refunds.some((r) => r.kind === 'VOID')) {
      throw new SaleNotCancellableError(saleId, 'ALREADY_CANCELLED');
    }
    if (original.refunds.length) throw new SaleNotCancellableError(saleId, 'HAS_RETURNS');
    if (original.exchangeOfId) throw new SaleNotCancellableError(saleId, 'EXCHANGE');
    if (original.shiftId !== shift.id) assertPermission(ctx, PERMISSIONS.retail.manage);

    const points: RefundPoints | null = original.memberId
      ? await deps.loyalty.refundPoints(tx, {
          saleId,
          memberId: original.memberId,
          total: original.total,
          before: 0n,
          now: original.total,
          spentSyp: original.pointsSyp,
        })
      : null;
    // The change given is part of the pounds that went in the drawer.
    const payments = original.payments.map((p) => ({ ...p, amount: -p.amount, base: -p.base }));
    if (original.change !== 0n) {
      const back = toBaseAmount(original.change, 'SYP', original.sypRate.toString());
      const pounds = payments.find((p) => p.method === 'CASH' && p.currency === 'SYP');
      if (pounds) {
        pounds.amount += original.change;
        pounds.base += back;
      } else {
        payments.push({
          saleId,
          method: 'CASH',
          currency: 'SYP',
          amount: original.change,
          rate: original.sypRate,
          base: back,
        });
      }
    }
    const voidId = uuidv7();
    const receipt = `${original.receiptYear}/${original.receiptNo}`;
    await deps.inventory.postRetailMovements(
      tx,
      {
        kind: 'REFUND',
        locationId: shift.location_id,
        saleId: voidId,
        lines: original.lines.map((l) => ({
          variantId: l.variantId,
          quantity: l.quantity,
          unitCostBase: l.unitCostBase,
        })),
        note: `إلغاء فاتورة ${receipt} — ${data.reason}`,
      },
      ctx,
    );
    await tx.posSale.create({
      data: {
        id: voidId,
        kind: 'VOID',
        receiptYear: year(),
        receiptNo: await nextReceipt(tx, 'VOID', year()),
        shiftId: shift.id,
        locationId: shift.location_id,
        refundOfId: saleId,
        subtotal: original.subtotal,
        discount: original.discount,
        total: original.total,
        totalBase: original.totalBase,
        sypRate: original.sypRate,
        partyId: original.partyId,
        onAccount: original.onAccount,
        onAccountBase: original.onAccountBase,
        onAccountUsd: original.onAccountUsd,
        memberId: original.memberId,
        pointsSpent: points?.returned ?? 0,
        pointsSyp: points?.returnedSyp ?? 0n,
        pointsBase: points?.returnedBase ?? 0n,
        pointsEarned: points?.reversed ?? 0,
        note: data.reason,
        createdById: ctx.userId,
        lines: {
          create: original.lines.map((l) => ({
            lineNo: l.lineNo,
            variantId: l.variantId,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            netTotal: l.netTotal,
            refundOfLine: l.lineNo,
            unitCostBase: l.unitCostBase,
          })),
        },
        payments: {
          create: payments
            .filter((p) => p.amount !== 0n)
            .map(({ method, currency, amount, rate, base }) => ({
              method,
              currency,
              amount,
              rate,
              base,
            })),
        },
      },
    });
    if (original.onAccount !== 0n) {
      await deps.parties.undoPosSale(tx, {
        saleId,
        reason: `إلغاء فاتورة ${receipt} — ${data.reason}`,
        createdById: ctx.userId,
      });
    }
    if (points) await deps.loyalty.recordRefund(tx, voidId, points, ctx.userId);
    await writeAudit(tx, {
      actorId: ctx.userId,
      action: 'retail.sale.cancel',
      entityType: 'pos_sale',
      entityId: saleId,
      after: { receipt, total: original.total, reason: data.reason },
    });
    return voidId;
  }

  /** Pieces of one sale come back, inside the caller's transaction; what they are worth now. */
  async function refundInTx(
    tx: Tx,
    saleId: string,
    data: RefundData,
    ctx: { userId: string },
  ): Promise<ReturnCredit> {
    const shift = await openShiftOf(tx, data.shiftId);
    const original = await tx.posSale.findUnique({
      where: { id: saleId },
      include: saleInclude,
    });
    if (!original) throw new NotFoundError('sale', saleId);
    if (original.kind !== 'SALE') throw new NotRefundableError(saleId);
    if (original.locationId !== shift.location_id) throw new NotRefundableError(saleId);

    const [view] = await saleViews(tx, [original]);
    const wanted = new Map<number, { quantity: number; damaged: number }>();
    for (const l of data.lines) {
      const w = wanted.get(l.lineNo) ?? { quantity: 0, damaged: 0 };
      wanted.set(l.lineNo, {
        quantity: w.quantity + l.quantity,
        damaged: w.damaged + l.damaged,
      });
    }

    const lines = [...wanted].map(([lineNo, { quantity, damaged }]) => {
      const line = view!.lines.find((l) => l.lineNo === lineNo);
      if (!line) throw new NotFoundError('sale_line', String(lineNo));
      const remaining = line.quantity - line.refunded;
      if (quantity > remaining) throw new RefundTooLargeError(lineNo, remaining);
      const row = original.lines.find((l) => l.lineNo === lineNo)!;
      return {
        row,
        quantity,
        damaged,
        value: refundValue(line.netTotal, line.quantity, line.refunded, quantity),
      };
    });
    const subtotal = lines.reduce((s, l) => s + l.row.unitPrice * BigInt(l.quantity), 0n);
    const total = lines.reduce((s, l) => s + l.value, 0n);
    if (total <= 0n) {
      throw new ValidationError([{ path: 'lines', message: 'Nothing to give back' }]);
    }

    const sypRate = requireRate(await ownerRates(), 'SYP');
    const totalBase = toBaseAmount(total, 'SYP', sypRate);
    // ADR-021: points spent on the returned part come back as points, not cash, and the
    // points it earned are taken back.
    const points: RefundPoints | null = original.memberId
      ? await deps.loyalty.refundPoints(tx, {
          saleId: original.id,
          memberId: original.memberId,
          total: original.total,
          before: original.refunds.reduce((s, r) => s + r.total, 0n),
          now: total,
          spentSyp: original.pointsSyp,
        })
      : null;
    const pointsBack = points?.returnedSyp ?? 0n;
    // A sale on account is refunded onto the account first, as far as it went on it;
    // only the rest leaves the drawer.
    const due = total - pointsBack;
    const accountLeft = original.onAccount - original.refunds.reduce((s, r) => s + r.onAccount, 0n);
    const toAccount = accountLeft > 0n ? (due < accountLeft ? due : accountLeft) : 0n;
    const cashBack = due - toAccount;
    // ADR-038: owed in dollars, its share of them comes off, to the nearest whole dollar as dollars
    // are given back (ADR-036); the last piece takes what is left.
    const usdOwed = original.onAccountUsd;
    const usdLeft = usdOwed - original.refunds.reduce((s, r) => s + r.onAccountUsd, 0n);
    const toAccountUsd =
      usdOwed === 0n || toAccount === 0n
        ? 0n
        : toAccount === accountLeft
          ? usdLeft
          : dollarsBack(usdOwed, usdOwed - usdLeft, toAccount, original.onAccount) ||
            least(usdLeft, divRoundHalfUp(usdOwed * toAccount, original.onAccount));
    const toAccountBase = usdOwed ? toAccountUsd : toBaseAmount(toAccount, 'SYP', sypRate);
    const backBase = usdOwed
      ? toAccountUsd + toBaseAmount(cashBack, 'SYP', sypRate) + (points?.returnedBase ?? 0n)
      : totalBase;
    // ADR-036: back the way it came: the dollars themselves, or out of the wallet.
    const way = data.sameWay ? sameWayOf(original) : null;
    if (data.sameWay && !way) throw new NotSameWayError(saleId);
    const usdBefore = original.refunds
      .flatMap((r) => r.payments)
      .reduce((s, p) => (p.currency === 'USD' ? s - p.amount : s), 0n);
    const usdBack =
      way?.currency === 'USD'
        ? dollarsBack(original.payments[0]!.amount, usdBefore, total, original.total)
        : 0n;
    const refundId = uuidv7();
    const receiptNo = await nextReceipt(tx, 'REFUND', year());
    await deps.inventory.postRetailMovements(
      tx,
      {
        kind: 'REFUND',
        locationId: shift.location_id,
        saleId: refundId,
        lines: lines.map((l) => ({
          variantId: l.row.variantId,
          quantity: l.quantity,
          unitCostBase: l.row.unitCostBase,
        })),
        note: data.reason,
      },
      ctx,
    );
    const damaged = lines.filter((l) => l.damaged > 0);
    if (damaged.length) {
      await deps.inventory.writeOffReturned(
        tx,
        {
          locationId: shift.location_id,
          refundId,
          lines: damaged.map((l) => ({
            variantId: l.row.variantId,
            quantity: l.damaged,
          })),
          reason: `رجعت تالفة من فاتورة ${original.receiptYear}/${original.receiptNo} — ${data.reason}`,
        },
        ctx,
      );
    }
    await tx.posSale.create({
      data: {
        id: refundId,
        kind: 'REFUND',
        receiptYear: year(),
        receiptNo,
        shiftId: shift.id,
        locationId: shift.location_id,
        refundOfId: original.id,
        subtotal,
        discount: subtotal - total,
        total,
        totalBase: usdBack > 0n ? usdBack : backBase,
        sypRate,
        partyId: toAccount > 0n ? original.partyId : null,
        onAccount: toAccount,
        onAccountBase: toAccountBase,
        onAccountUsd: toAccountUsd,
        memberId: original.memberId,
        pointsSpent: points?.returned ?? 0,
        pointsSyp: pointsBack,
        pointsBase: points?.returnedBase ?? 0n,
        pointsEarned: points?.reversed ?? 0,
        note: data.reason,
        createdById: ctx.userId,
        lines: {
          create: lines.map((l, i) => ({
            lineNo: i + 1,
            variantId: l.row.variantId,
            quantity: l.quantity,
            unitPrice: l.row.unitPrice,
            netTotal: l.value,
            refundOfLine: l.row.lineNo,
            unitCostBase: l.row.unitCostBase,
          })),
        },
        payments: {
          create:
            usdBack > 0n
              ? [
                  {
                    method: way!.method,
                    currency: 'USD',
                    amount: -usdBack,
                    rate: '1',
                    base: -usdBack,
                  },
                ]
              : cashBack > 0n
                ? [
                    {
                      method: way?.method ?? 'CASH',
                      currency: 'SYP',
                      amount: -cashBack,
                      rate: sypRate,
                      base: -toBaseAmount(cashBack, 'SYP', sypRate),
                    },
                  ]
                : [],
        },
      },
    });
    if (usdOwed ? toAccountUsd > 0n : toAccount > 0n) {
      await deps.parties.recordPosRefund(tx, {
        refundId,
        partyId: original.partyId!,
        currency: usdOwed ? 'USD' : 'SYP',
        amount: usdOwed ? toAccountUsd : toAccount,
        returnsBase: toAccountBase,
        receipt: `${year()}/${receiptNo}`,
        createdById: ctx.userId,
      });
    }
    if (points) await deps.loyalty.recordRefund(tx, refundId, points, ctx.userId);
    return {
      refundId,
      cash: cashBack,
      account: original.onAccountUsd
        ? { partyId: original.partyId!, amount: toAccountUsd, currency: 'USD' }
        : toAccount > 0n
          ? { partyId: original.partyId!, amount: toAccount, currency: 'SYP' }
          : null,
    };
  }

  return {
    async openShift(input: unknown, ctx: ActorContext): Promise<ShiftView> {
      assertPermission(ctx, PERMISSIONS.retail.sell);
      const data = parse(openShiftSchema, input);
      return inTransaction(db, async (tx) => {
        const [location] = await deps.locations.locationsByIds(tx, [data.locationId]);
        if (!location) throw new NotFoundError('location', data.locationId);
        if (location.kind !== 'STORE' || !location.isActive) throw new NotAStoreError(location.id);
        const open = await tx.posShift.findFirst({
          where: { locationId: location.id, status: 'OPEN' },
          select: { id: true },
        });
        if (open) throw new ShiftAlreadyOpenError(open.id);
        // ADR-034: the money left in the drawer is what the last shift counted. A shift once
        // opened on 0 after a wrong count, and every number after it was wrong.
        const last = await lastCountOf(tx, location.id);
        const changed = DRAWER_CURRENCIES.map((currency) => ({
          currency,
          // Vouchers since then moved it too (ADR-045).
          lastCount: (last?.counted[currency] ?? 0n) + (last?.moved[currency] ?? 0n),
          opening: data.opening[currency] ?? 0n,
        })).filter((c) => c.opening !== c.lastCount);
        if (last && changed.length && !data.note) throw new OpeningUnexplainedError(changed);
        const shift = await tx.posShift.create({
          data: {
            locationId: location.id,
            openedById: ctx.userId,
            openingNote: last && changed.length ? data.note! : null,
            cash: {
              create: DRAWER_CURRENCIES.map((currency) => ({
                currency,
                opening: data.opening[currency] ?? 0n,
              })),
            },
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'retail.shift.open',
          entityType: 'pos_shift',
          entityId: shift.id,
          after: { locationId: location.id, opening: data.opening, note: data.note ?? null },
        });
        return shiftView(tx, shift.id);
      });
    },

    /** The open shift of a store, or null: the POS screen starts from here. */
    async currentShift(locationId: string, ctx: ActorContext): Promise<ShiftView | null> {
      assertAnyPermission(ctx, PERMISSIONS.retail.sell, PERMISSIONS.retail.correct);
      const open = await db.posShift.findFirst({
        where: { locationId, status: 'OPEN' },
        select: { id: true },
      });
      return open ? shiftView(db, open.id) : null;
    },

    /**
     * What the drawer held when the store's last shift closed, per currency: the next shift
     * starts from it, so opening is one tap when nothing was taken out overnight.
     */
    async lastCount(locationId: string, ctx: ActorContext) {
      assertAnyPermission(ctx, PERMISSIONS.retail.sell, PERMISSIONS.retail.correct);
      return lastCountOf(db, locationId);
    },

    async getShift(id: string, ctx: ActorContext): Promise<ShiftView> {
      assertAnyPermission(ctx, PERMISSIONS.retail.sell, PERMISSIONS.retail.correct);
      return shiftView(db, id);
    },

    /** ADR-046: the open shift, and those closed since `since`, for the owner's warnings. */
    async recentShifts(locationId: string, since: Date, ctx: ActorContext): Promise<ShiftView[]> {
      assertAnyPermission(ctx, PERMISSIONS.retail.sell, PERMISSIONS.retail.correct);
      const rows = await db.posShift.findMany({
        where: { locationId, OR: [{ status: 'OPEN' }, { closedAt: { gte: since } }] },
        orderBy: { openedAt: 'desc' },
        take: 30,
        select: { id: true },
      });
      const views: ShiftView[] = [];
      for (const r of rows) views.push(await shiftView(db, r.id));
      return views;
    },

    async listShifts(input: unknown, ctx: ActorContext): Promise<ShiftView[]> {
      assertAnyPermission(ctx, PERMISSIONS.retail.sell, PERMISSIONS.retail.correct);
      const { locationId } = parse(shiftsQuerySchema, input);
      const rows = await db.posShift.findMany({
        where: { locationId },
        orderBy: { openedAt: 'desc' },
        take: 60,
        select: { id: true },
      });
      const views: ShiftView[] = [];
      for (const r of rows) views.push(await shiftView(db, r.id));
      return views;
    },

    /** What a scanned barcode is, its SYP price, and how many the store holds. */
    async lookup(barcode: string, locationId: string, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.retail.sell);
      const variant = await deps.catalogue.lookupBarcode(db, barcode);
      const available = await deps.inventory
        .getBalance({ variantId: variant.id, locationId }, ctx)
        .then((b) => b.availableQuantity)
        .catch(() => null);
      const shop = await deps.rates.shopRate();
      return {
        variant,
        price: shopSypPrice(variant.prices, shop.rate),
        /** What it is to whoever pays in dollars (ADR-036); null: its pound price at the rate. */
        priceUsd: dollarPrice(variant.prices),
        available,
      };
    },

    /** The shop's Sham Cash wallet, or null while none is set (ADR-036). */
    async wallet(ctx: ActorContext) {
      assertAnyPermission(ctx, PERMISSIONS.retail.sell, PERMISSIONS.admin.wallet);
      return walletOf(db);
    },

    /** Where customers' money goes: the owner only, and every change is in the audit log. */
    async setWallet(input: unknown, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.admin.wallet);
      const data = parse(walletSchema, input);
      return inTransaction(db, async (tx) => {
        const before = await walletOf(tx);
        await tx.shamCashWallet.upsert({
          where: { id: 1 },
          create: { id: 1, ...data, updatedById: ctx.userId },
          update: { ...data, updatedById: ctx.userId },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'retail.wallet.set',
          entityType: 'sham_cash_wallet',
          before,
          after: data,
        });
        return walletOf(tx);
      });
    },

    /**
     * ADR-026: what the till keeps on itself to sell without internet: every piece free at the
     * store (its barcodes, name, price, how many), and today's rates. One without a price is kept
     * too, so offline the till says what it says online: «ما إلها سعر».
     */
    async offlinePack(locationId: string, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.retail.sell);
      const { locationId: store } = parse(shiftsQuerySchema, { locationId });
      const free = await deps.inventory.freeAt(db, store);
      const ids = [...free.keys()];
      const variants = (await deps.catalogue.variantsByIds(db, ids)).filter(
        (v) => v.isActive && v.product.isActive,
      );
      const rates = await ownerRates();
      const shop = await deps.rates.shopRate();
      const codes = new Map<string, string[]>();
      for (const b of await deps.catalogue.externalBarcodes(
        db,
        variants.map((v) => v.id),
      )) {
        codes.set(b.variantId, [...(codes.get(b.variantId) ?? []), b.barcode]);
      }
      // ADR-033: a piece without its barcode is found by what it looks like, with no internet too.
      // Thousands of pieces share some 200 option values, so each is written once and pointed at.
      const values: { group: string; key: string | null; value: string }[] = [];
      const indexOf = new Map<string, number>();
      const valueIndex = (o: VariantView['options'][number]) => {
        let at = indexOf.get(o.valueId);
        if (at === undefined) {
          at = values.push({ group: o.group, key: o.groupKey, value: o.value }) - 1;
          indexOf.set(o.valueId, at);
        }
        return at;
      };
      const pieces = variants.map((v) => ({ v, options: v.options.map(valueIndex) }));
      return {
        at: new Date().toISOString(),
        rates,
        values,
        variants: pieces.map(({ v, options }) => ({
          id: v.id,
          sku: v.sku,
          barcode: v.barcode,
          codes: codes.get(v.id) ?? [],
          title: v.title,
          size: v.size,
          productId: v.product.id,
          productName: v.product.nameAr,
          photoId: v.photoId,
          price: shopSypPrice(v.prices, shop.rate),
          available: free.get(v.id)!,
          /** Positions in `values`: its colour, size, cut, zip… */
          options,
        })),
      };
    },

    /**
     * «اليوم» for the owner: what the store sold since midnight in Damascus (UTC+3), and what it
     * earned over what the pieces cost. Refunds count against both.
     */
    async today(ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.retail.sell);
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus' }).format(
        new Date(),
      );
      const since = new Date(`${day}T00:00:00+03:00`);
      const rows = await db.posSale.findMany({
        where: { createdAt: { gte: since } },
        select: {
          kind: true,
          total: true,
          totalBase: true,
          refunds: { select: { kind: true } },
          lines: { select: { quantity: true, unitCostBase: true } },
        },
      });
      const sign = (kind: string) => (kind === 'SALE' ? 1n : -1n);
      const sum = (f: (r: (typeof rows)[number]) => bigint) =>
        rows.reduce((s, r) => s + sign(r.kind) * f(r), 0n);
      const salesBase = sum((r) => r.totalBase);
      const costBase = sum((r) =>
        r.lines.reduce((s, l) => s + l.unitCostBase * BigInt(l.quantity), 0n),
      );
      return {
        day,
        receipts: rows.filter((r) => r.kind === 'SALE' && !r.refunds.some((x) => x.kind === 'VOID'))
          .length,
        refunds: rows.filter((r) => r.kind === 'REFUND').length,
        /** Net of refunds: SYP minor units, and USD cents. */
        total: sum((r) => r.total),
        totalBase: salesBase,
        /** Sales − what the pieces cost, USD cents. */
        profitBase: salesBase - costBase,
        pieces: rows.reduce(
          (s, r) => s + Number(sign(r.kind)) * r.lines.reduce((n, l) => n + l.quantity, 0),
          0,
        ),
      };
    },

    /** One sale: the pieces leave the store, the receipt is issued, all in one transaction. */
    async sell(input: SaleInput, ctx: WriteContext): Promise<SaleView> {
      assertPermission(ctx, PERMISSIONS.retail.sell);
      const data = parse(saleSchema, input);
      const discount = data.discount ?? 0n;
      // ADR-014: the cashier gives no discount; a manager does.
      if (discount > 0n) assertPermission(ctx, PERMISSIONS.retail.manage);

      return inTransaction(db, async (tx) => {
        // ADR-026: this sale already went through (its answer was lost, or the till sent it again
        // after an outage): the same receipt, not a second sale.
        if (data.clientRef) {
          const sent = await tx.posSale.findUnique({
            where: { clientRef: data.clientRef },
            select: { id: true },
          });
          if (sent) return saleView(tx, sent.id);
        }
        return withIdempotency(
          tx,
          { key: ctx.idempotencyKey, operation: 'retail.sale', request: data },
          async () => {
            // ADR-041: the wrong one goes first, so its pieces can be sold again.
            if (data.replaces) {
              await voidInTx(
                tx,
                data.replaces.saleId,
                { shiftId: data.shiftId, ...data.replaces },
                ctx,
              );
            }
            return saleView(tx, await sellInTx(tx, data, ctx));
          },
        );
      });
    },

    /**
     * Trusted call for online orders (ADR-024): an order delivered and paid in cash becomes a
     * receipt of the store's open shift, so its cash is counted with the drawer and posted when
     * the shift closes. The pieces already left (inventory.sellOrder, same transaction, same
     * `saleId`); `unitCostBase` is what they left at.
     */
    async recordOrderSale(
      tx: Tx,
      input: {
        saleId: string;
        locationId: string;
        lines: { variantId: string; quantity: number; unitPrice: bigint; unitCostBase: bigint }[];
        note: string;
      },
      ctx: { userId: string },
    ): Promise<{ receipt: string }> {
      const [open] = await tx.posShift.findMany({
        where: { locationId: input.locationId, status: 'OPEN' },
        select: { id: true },
      });
      if (!open) throw new NoOpenShiftError(input.locationId);
      const shift = await openShiftOf(tx, open.id);

      const rates = await ownerRates();
      const sypRate = requireRate(rates, 'SYP');
      const lineTotals = input.lines.map((l) => l.unitPrice * BigInt(l.quantity));
      const total = lineTotals.reduce((s, t) => s + t, 0n);
      const receiptNo = await nextReceipt(tx, 'SALE', year());
      await tx.posSale.create({
        data: {
          id: input.saleId,
          kind: 'SALE',
          receiptYear: year(),
          receiptNo,
          shiftId: shift.id,
          locationId: shift.location_id,
          subtotal: total,
          discount: 0n,
          total,
          totalBase: toBaseAmount(total, 'SYP', sypRate),
          change: 0n,
          sypRate,
          onAccount: 0n,
          onAccountBase: 0n,
          note: input.note,
          createdById: ctx.userId,
          lines: {
            create: input.lines.map((l, i) => ({
              lineNo: i + 1,
              variantId: l.variantId,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              netTotal: lineTotals[i]!,
              unitCostBase: l.unitCostBase,
            })),
          },
          payments: {
            create: [
              {
                currency: 'SYP',
                amount: total,
                rate: sypRate,
                base: toBaseAmount(total, 'SYP', sypRate),
              },
            ],
          },
        },
      });
      return { receipt: `${year()}/${receiptNo}` };
    },

    /** إلغاء فاتورة (ADR-041): a sale made by mistake. Not a refund: it never was. */
    async cancelSale(saleId: string, input: unknown, ctx: WriteContext): Promise<SaleView> {
      assertPermission(ctx, PERMISSIONS.retail.manage);
      const data = parse(cancelSchema, input);
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          { key: ctx.idempotencyKey, operation: 'retail.cancel', request: { saleId, ...data } },
          async () => {
            await voidInTx(tx, saleId, data, ctx);
            return saleView(tx, saleId);
          },
        ),
      );
    },

    /** مرتجع: pieces of one sale come back at the cost they left with; SYP goes back. */
    async refund(saleId: string, input: RefundInput, ctx: WriteContext): Promise<SaleView> {
      assertPermission(ctx, PERMISSIONS.retail.manage);
      const data = parse(refundSchema, input);
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          { key: ctx.idempotencyKey, operation: 'retail.refund', request: { saleId, ...data } },
          async () => saleView(tx, (await refundInTx(tx, saleId, data, ctx)).refundId),
        ),
      );
    },

    /**
     * استبدال (ADR-032): pieces of a sale come back and others leave, as one step: the refund and
     * the new sale are saved together or not at all. The customer pays the difference, or gets it
     * back. A cashier does it within EXCHANGE_DAYS of the sale; after that, a manager.
     */
    async exchange(saleId: string, input: ExchangeInput, ctx: WriteContext): Promise<SaleView> {
      assertPermission(ctx, PERMISSIONS.retail.sell);
      const data = parse(exchangeSchema, input);
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          { key: ctx.idempotencyKey, operation: 'retail.exchange', request: { saleId, ...data } },
          async () => {
            const original = await tx.posSale.findUnique({
              where: { id: saleId },
              select: { createdAt: true, memberId: true },
            });
            if (!original) throw new NotFoundError('sale', saleId);
            const age = Date.now() - original.createdAt.getTime();
            if (
              age > EXCHANGE_DAYS * 86_400_000 &&
              !ctx.permissions.has(PERMISSIONS.retail.manage)
            ) {
              throw new ExchangePeriodOverError(saleId, EXCHANGE_DAYS);
            }
            const credit = await refundInTx(tx, saleId, { ...data, sameWay: false }, ctx);
            const [member] = original.memberId
              ? await deps.loyalty.membersByIds(tx, [original.memberId])
              : [];
            const newId = await sellInTx(
              tx,
              {
                shiftId: data.shiftId,
                lines: data.items,
                payments:
                  data.paid > 0n
                    ? [{ method: 'CASH', currency: 'SYP', amount: data.paid }]
                    : data.payments,
                changeUsd: data.changeUsd,
                ...(member?.isActive ? { member: { memberId: member.id, spend: 0 } } : {}),
              },
              ctx,
              credit,
            );
            return saleView(tx, newId);
          },
        ),
      );
    },

    /**
     * إغلاق الوردية: the drawer is counted; the shift's money posts to the books in one entry
     * (ADR-014), and the shift is closed. The person who opened it, or a manager, closes it.
     */
    async closeShift(id: string, input: unknown, ctx: ActorContext): Promise<ShiftView> {
      assertPermission(ctx, PERMISSIONS.retail.sell);
      const data = parse(closeShiftSchema, input);
      return inTransaction(db, async (tx) => {
        const shift = await openShiftOf(tx, id);
        if (shift.opened_by !== ctx.userId) assertPermission(ctx, PERMISSIONS.retail.manage);

        const before = await shiftView(tx, id);
        const sales = await tx.posSale.findMany({
          where: { shiftId: id },
          select: { id: true, kind: true, totalBase: true, onAccountBase: true },
        });
        const points = await deps.loyalty.shiftPoints(
          tx,
          sales.map((s) => s.id),
        );
        // What went on account is already in the books (ADR-016); the shift posts the cash part.
        const cashPart = (kind: string) =>
          sales
            .filter((s) => s.kind === kind)
            .reduce((s, x) => s + x.totalBase - x.onAccountBase, 0n);
        const rates = await ownerRates();
        // ADR-032: a drawer closed with nothing typed once wrote 846 $ short in the books.
        const uncounted = before.cash.filter(
          (c) => c.expected !== 0n && data.counted[c.currency] === undefined,
        );
        if (uncounted.length) throw new CountMissingError(uncounted.map((c) => c.currency));
        const far = before.cash.filter((c) => {
          const off = (data.counted[c.currency] ?? 0n) - c.expected;
          if (off === 0n) return false;
          // ADR-034: an empty drawer that should hold money is asked about, however little it is.
          if (!data.counted[c.currency]) return true;
          const base = toBaseAmount(
            off < 0n ? -off : off,
            c.currency,
            requireRate(rates, c.currency),
          );
          return base > EXPLAIN_ABOVE_BASE;
        });
        if (far.length && !data.note) {
          throw new CountUnexplainedError(
            far.map((c) => ({
              currency: c.currency,
              expected: c.expected,
              counted: data.counted[c.currency] ?? 0n,
            })),
          );
        }
        const cash = before.cash.map((c) => {
          const counted = data.counted[c.currency] ?? 0n;
          const net = c.takings - c.change - c.refunds;
          const difference = counted - c.expected;
          return {
            currency: c.currency,
            net,
            difference,
            counted,
            moved: c.moved,
            rate: net !== 0n || difference !== 0n ? requireRate(rates, c.currency) : '1',
          };
        });
        const journalEntryId = await deps.accounting.postRetailShift(tx, {
          shiftId: id,
          createdById: ctx.userId,
          memo: `وردية المتجر — ${before.salesCount} فاتورة، ${before.refundsCount} مرتجع${data.note ? ` — ${data.note}` : ''}`,
          cash,
          wallet: before.wallet.map((w) => ({ ...w, rate: requireRate(rates, w.currency) })),
          // ADR-041: a sale of an earlier shift cancelled in this one is less sold, not more returned.
          salesBase: cashPart('SALE') - cashPart('VOID'),
          refundsBase: cashPart('REFUND'),
          pointsEarnedBase: points.earnedBase,
          pointsSpentBase: points.spentBase,
        });
        for (const c of cash) {
          await tx.posShiftCash.update({
            where: { shiftId_currency: { shiftId: id, currency: c.currency } },
            data: { counted: c.counted, moved: c.moved },
          });
        }
        await tx.posShift.update({
          where: { id },
          data: {
            status: 'CLOSED',
            closedById: ctx.userId,
            closedAt: new Date(),
            closeNote: data.note ?? null,
            journalEntryId,
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'retail.shift.close',
          entityType: 'pos_shift',
          entityId: id,
          after: { counted: data.counted, note: data.note ?? null, journalEntryId },
        });
        return shiftView(tx, id);
      });
    },

    /**
     * «سحبت للدرج» (ADR-045): money taken out of the shop's Sham Cash wallet and put in the drawer
     * of the open shift. Never more than the wallet should hold: the rest was never recorded, and
     * would be counted twice once it is.
     */
    async withdrawWallet(shiftId: string, input: unknown, ctx: WriteContext): Promise<ShiftView> {
      assertPermission(ctx, PERMISSIONS.retail.manage);
      const data = parse(withdrawalSchema, input);
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          {
            key: ctx.idempotencyKey,
            operation: 'retail.wallet.withdraw',
            request: { shiftId, ...data },
          },
          async () => {
            // The shift's lock: two withdrawals at once are checked one after the other.
            await openShiftOf(tx, shiftId);
            const wanted = data.amount + data.fee;
            const left = (await walletLeft(tx)).find((w) => w.currency === data.currency)!.left;
            if (wanted > left) throw new WalletShortError(data.currency, left, wanted);
            const entryId = await deps.accounting.postWalletWithdrawal(tx, {
              currency: data.currency,
              amount: data.amount,
              fee: data.fee,
              memo: `سحب من شام كاش للدرج${data.note ? ` — ${data.note}` : ''}`,
              createdById: ctx.userId,
            });
            await writeAudit(tx, {
              actorId: ctx.userId,
              action: 'retail.wallet.withdraw',
              entityType: 'journal_entry',
              entityId: entryId,
              after: { shiftId, currency: data.currency, amount: data.amount, fee: data.fee },
            });
            return shiftView(tx, shiftId);
          },
        ),
      );
    },

    /**
     * «مصروف من الدرج» (ADR-047): money taken out of the open shift's drawer, on what and why. A
     * cashier records what they pay for the shop; what the owner takes is a manager's to record.
     */
    async drawerExpense(shiftId: string, input: unknown, ctx: WriteContext): Promise<ShiftView> {
      assertPermission(ctx, PERMISSIONS.retail.sell);
      const data = parse(drawerExpenseSchema, input);
      if (data.kind === 'OWNER') assertPermission(ctx, PERMISSIONS.retail.manage);
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          {
            key: ctx.idempotencyKey,
            operation: 'retail.drawer.expense',
            request: { shiftId, ...data },
          },
          async () => {
            // The shift's lock: two at once are checked one after the other.
            await openShiftOf(tx, shiftId);
            const before = await shiftView(tx, shiftId);
            const left = before.cash.find((c) => c.currency === data.currency)!.expected;
            if (data.amount > left) throw new DrawerShortError(data.currency, left, data.amount);
            const entryId = await deps.accounting.postDrawerExpense(tx, {
              ...data,
              createdById: ctx.userId,
            });
            await writeAudit(tx, {
              actorId: ctx.userId,
              action: 'retail.drawer.expense',
              entityType: 'journal_entry',
              entityId: entryId,
              after: { shiftId, ...data },
            });
            return shiftView(tx, shiftId);
          },
        ),
      );
    },

    /**
     * تصحيح المعدود (ADR-034): the count of a closed shift was typed wrong. The shift shows the
     * right count, and an entry of its own takes the difference out of over/short.
     */
    async correctCount(id: string, input: unknown, ctx: ActorContext): Promise<ShiftView> {
      assertPermission(ctx, PERMISSIONS.retail.correct);
      const data = parse(correctCountSchema, input);
      return inTransaction(db, async (tx) => {
        const shift = await lockShift(tx, id);
        if (shift.status !== 'CLOSED') throw new ShiftNotClosedError(id);
        const { journalEntryId } = await tx.posShift.findUniqueOrThrow({
          where: { id },
          select: { journalEntryId: true },
        });
        await correctCash(
          tx,
          { id, entryId: journalEntryId, openedAt: shift.opened_at },
          'COUNT',
          data.counted,
          data.reason,
          ctx.userId,
        );
        return shiftView(tx, id);
      });
    },

    /** تعديل المبلغ الافتتاحي (ADR-034), while the shift is open; nothing to post. */
    async correctOpening(id: string, input: unknown, ctx: ActorContext): Promise<ShiftView> {
      assertPermission(ctx, PERMISSIONS.retail.correct);
      const data = parse(correctOpeningSchema, input);
      return inTransaction(db, async (tx) => {
        const shift = await openShiftOf(tx, id);
        await correctCash(
          tx,
          { id, entryId: null, openedAt: shift.opened_at },
          'OPENING',
          data.opening,
          data.reason,
          ctx.userId,
        );
        return shiftView(tx, id);
      });
    },

    async getSale(id: string, ctx: ActorContext): Promise<SaleView> {
      assertAnyPermission(ctx, PERMISSIONS.retail.sell, PERMISSIONS.retail.correct);
      return saleView(db, id);
    },

    /**
     * A shift's receipts; one receipt by its number ("2026/7", or "7" for this year); or the last
     * sales of a piece at a store, when it is brought back without its receipt (ADR-032).
     */
    async listSales(input: unknown, ctx: ActorContext): Promise<SaleView[]> {
      assertAnyPermission(ctx, PERMISSIONS.retail.sell, PERMISSIONS.retail.correct);
      const data = parse(salesQuerySchema, input);
      let where: Prisma.PosSaleWhereInput;
      if (data.receipt) {
        const [y, n] = data.receipt.includes('/')
          ? data.receipt.split('/').map(Number)
          : [year(), Number(data.receipt)];
        where = { kind: 'SALE', receiptYear: y, receiptNo: n };
      } else if (data.shiftId) {
        where = { shiftId: data.shiftId };
      } else if (data.barcode && data.locationId) {
        const piece = await deps.catalogue.lookupBarcode(db, data.barcode);
        where = {
          kind: 'SALE',
          locationId: data.locationId,
          lines: { some: { variantId: piece.id } },
        };
      } else if (data.locationId) {
        where = { kind: 'SALE', locationId: data.locationId };
      } else {
        throw new ValidationError([
          { path: 'shiftId', message: 'Give a shift, a receipt, or a piece and its store' },
        ]);
      }
      const rows = await db.posSale.findMany({
        where,
        include: saleInclude,
        orderBy: { createdAt: 'desc' },
        take: data.barcode ? 20 : data.shiftId || data.receipt ? 500 : 40,
      });
      // A sale cancelled in its own shift is one line there: itself, cancelled.
      return saleViews(
        db,
        rows.filter((r) => r.kind !== 'VOID' || !rows.some((sale) => sale.id === r.refundOfId)),
      );
    },
  };
}

export type RetailService = ReturnType<typeof createRetailService>;
