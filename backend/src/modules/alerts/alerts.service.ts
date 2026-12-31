import { z } from 'zod';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db } from '../../shared/db.js';
import { NotFoundError } from '../../shared/errors.js';
import { rateToMicros, toBaseAmount, type Currency } from '../../shared/money.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import type { AccountingService } from '../accounting/accounting.service.js';
import type { RatesService } from '../currency/rates.service.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { ScanSessionService } from '../inventory/scan-session.service.js';
import type { ShipmentsService } from '../inventory/shipments.service.js';
import type { LocationsService } from '../locations/locations.service.js';
import type { PartiesService } from '../parties/parties.service.js';
import type { PayrollService } from '../payroll/payroll.service.js';
import type { RetailService } from '../retail/retail.service.js';

export interface AlertsDeps {
  accounting: AccountingService;
  inventory: InventoryService;
  locations: LocationsService;
  parties: PartiesService;
  payroll: PayrollService;
  rates: RatesService;
  retail: RetailService;
  scanSessions: ScanSessionService;
  shipments: ShipmentsService;
}

/** What is wrong, with what the app needs to say it and to lead to it. The words are the app's. */
type Problem =
  | {
      kind: 'WALLET_MONEY_ON_DRAWER';
      entryId: string;
      memo: string;
      date: string;
      currency: 'SYP' | 'USD';
      amount: bigint;
      drawerId: string;
      walletId: string;
    }
  | { kind: 'BOX_NEGATIVE'; name: string; currency: Currency; amount: bigint }
  | { kind: 'SHIFT_OLD'; shiftId: string; days: number }
  | {
      kind: 'SHIFT_DIFFERENCE';
      shiftId: string;
      closedAt: Date;
      cash: { currency: Currency; difference: bigint }[];
    }
  | { kind: 'BOOKS_OFF' }
  | { kind: 'PAYROLL_BOOKS_OFF' }
  | { kind: 'COST_UNKNOWN'; pieces: number; products: { name: string; pieces: number }[] }
  | {
      kind: 'SHIPMENT_LATE';
      shipmentId: string;
      number: number;
      to: string;
      pieces: number;
      valueBase: bigint | null;
      days: number;
    }
  | { kind: 'SCANS_LEFT'; sessions: number; pieces: number }
  | { kind: 'UNPRICED'; variants: number }
  | { kind: 'RATE_MISSING'; currencies: string[] }
  | { kind: 'ADJUSTMENTS_WAITING'; count: number }
  | { kind: 'GOODS_WITHOUT_SUPPLIER'; valueBase: bigint }
  | { kind: 'PAY_UNPAID'; employees: number }
  | { kind: 'PAY_SHEET_MISSING'; month: string };

/**
 * `hide`: how it may be answered without putting it right. FOREVER: only a person knows whether it is
 * wrong. WEEK: it is, and may wait. Null: it may not.
 */
type Found = Problem & { key: string; hide: 'FOREVER' | 'WEEK' | null };
export type Alert = Found & {
  /** Put off until then. */
  until: Date | null;
};

const DAY = 86_400_000;
/** Longer on the road than this is forgotten, not slow. */
const SHIPMENT_DAYS = 14;
/** A closed shift further off than this (USD cents), and for how long it is said. */
const DIFFERENCE_BASE = 1_000n;
const DIFFERENCE_DAYS = 14;
const damascus = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus' });

/**
 * «تنبيهات» (ADR-046): what needs the owner, in one list, the worst first. It keeps no data of its own
 * but the answers: every check asks the module that owns the matter, with the reader's permissions.
 */
export function createAlertsService(db: Db, deps: AlertsDeps) {
  async function problems(ctx: ActorContext): Promise<Found[]> {
    const may = (p: Parameters<typeof assertPermission>[1]) => ctx.permissions.has(p);
    const P = PERMISSIONS;
    const found: Found[] = [];
    const add = (key: string, hide: Alert['hide'], problem: Problem) =>
      found.push({ key, hide, ...problem });

    const locations = await deps.locations.allLocations(db);
    const stores = locations.filter((l) => l.kind === 'STORE' && l.isActive);
    const since = new Date(Date.now() - DIFFERENCE_DAYS * DAY);
    const shifts =
      may(P.retail.sell) || may(P.retail.correct)
        ? (
            await Promise.all(stores.map(async (l) => deps.retail.recentShifts(l.id, since, ctx)))
          ).flat()
        : [];
    const open = shifts.filter((s) => s.status === 'OPEN');

    // ── Money ─────────────────────────────────────────────────────────────────────────────────
    for (const e of await deps.accounting.walletMoneyOnDrawer(ctx))
      add(`wallet-on-drawer:${e.entryId}`, 'FOREVER', { kind: 'WALLET_MONEY_ON_DRAWER', ...e });

    // An open shift reaches the books when it closes: until then the drawer is what the shift says.
    for (const b of await deps.accounting.boxes(ctx)) {
      const role = b.account.systemRole ?? '';
      const currency = b.account.currency!;
      const live = role.startsWith('STORE_CASH_')
        ? open[0]?.cash.find((c) => c.currency === currency)?.expected
        : role.startsWith('SHAM_CASH_')
          ? open[0]?.walletLeft?.find((w) => w.currency === currency)?.left
          : undefined;
      const amount = live ?? b.balance;
      if (amount < 0n)
        add(`box-negative:${b.account.id}`, 'WEEK', {
          kind: 'BOX_NEGATIVE',
          name: b.account.nameAr,
          currency,
          amount,
        });
    }

    const today = Date.parse(damascus.format(new Date()));
    for (const s of open) {
      const days = Math.round((today - Date.parse(damascus.format(s.openedAt))) / DAY);
      if (days > 0) add(`shift-old:${s.id}`, null, { kind: 'SHIFT_OLD', shiftId: s.id, days });
    }
    const rates = await deps.rates.listRates();
    const worth = (amount: bigint, currency: Currency) => {
      const size = amount < 0n ? -amount : amount;
      if (currency === 'USD') return size;
      const rate = rates.find((r) => r.currency === currency)?.rate;
      return rate && rateToMicros(rate) > 0n ? toBaseAmount(size, currency, rate) : 0n;
    };
    for (const s of shifts) {
      if (!s.closedAt) continue;
      const cash = s.cash.flatMap((c) =>
        c.difference && worth(c.difference, c.currency) > DIFFERENCE_BASE
          ? [{ currency: c.currency, difference: c.difference }]
          : [],
      );
      if (cash.length)
        add(`shift-difference:${s.id}`, 'FOREVER', {
          kind: 'SHIFT_DIFFERENCE',
          shiftId: s.id,
          closedAt: s.closedAt,
          cash,
        });
    }
    if (!(await deps.accounting.checkBooks(ctx)).ok) add('books-off', null, { kind: 'BOOKS_OFF' });
    const payroll = may(P.payroll.manage) ? await deps.payroll.summary(ctx) : null;
    if (payroll && !payroll.books.ok) add('payroll-books-off', null, { kind: 'PAYROLL_BOOKS_OFF' });

    // ── Goods ─────────────────────────────────────────────────────────────────────────────────
    if (may(P.inventory.costView)) {
      const products = await deps.inventory.provisionalCosts(ctx);
      if (products.length)
        add('cost-unknown', 'WEEK', {
          kind: 'COST_UNKNOWN',
          pieces: products.reduce((n, p) => n + p.pieces, 0),
          products,
        });
    }
    if (may(P.inventory.view)) {
      for (const s of await deps.shipments.listShipments({ status: 'IN_TRANSIT' }, ctx)) {
        const days = Math.floor((Date.now() - s.sentAt.getTime()) / DAY);
        if (days < SHIPMENT_DAYS) continue;
        add(`shipment-late:${s.id}`, 'WEEK', {
          kind: 'SHIPMENT_LATE',
          shipmentId: s.id,
          number: s.number,
          to: locations.find((l) => l.id === s.toLocationId)?.nameAr ?? '',
          pieces: s.sent,
          valueBase: s.valueBaseAmount,
          days,
        });
      }
      const left = await deps.scanSessions.leftUnconfirmed(ctx, new Date(Date.now() - DAY));
      if (left.sessions) add('scans-left', 'WEEK', { kind: 'SCANS_LEFT', ...left });
      let unpriced = 0;
      for (const l of stores)
        unpriced += (await deps.inventory.listBalances({ locationId: l.id }, ctx)).filter(
          (r) =>
            r.balance.quantity > 0 && !r.variant.prices.retailUsd && !r.variant.prices.retailSyp,
        ).length;
      if (unpriced) add('unpriced', 'WEEK', { kind: 'UNPRICED', variants: unpriced });
    }

    // ── What waits for a decision ─────────────────────────────────────────────────────────────
    const missing = rates.filter((r) => !r.rate).map((r) => r.currency);
    if (missing.length) add('rate-missing', 'WEEK', { kind: 'RATE_MISSING', currencies: missing });
    if (may(P.inventory.adjustApprove)) {
      const waiting = await deps.inventory.listAdjustmentRequests({ status: 'PENDING' }, ctx);
      const count = waiting.filter((r) => r.requestedById !== ctx.userId).length;
      if (count) add('adjustments', null, { kind: 'ADJUSTMENTS_WAITING', count });
    }
    if (may(P.parties.read)) {
      const { unassigned } = (await deps.parties.summary(ctx)).books.payable;
      if (unassigned !== 0n)
        add('goods-without-supplier', 'WEEK', {
          kind: 'GOODS_WITHOUT_SUPPLIER',
          valueBase: unassigned,
        });
    }
    if (payroll?.unpaidEmployees)
      add('pay-unpaid', 'WEEK', { kind: 'PAY_UNPAID', employees: payroll.unpaidEmployees });
    if (payroll?.missingMonth)
      add(`pay-sheet:${payroll.missingMonth}`, 'WEEK', {
        kind: 'PAY_SHEET_MISSING',
        month: payroll.missingMonth,
      });
    return found;
  }

  async function list(ctx: ActorContext): Promise<Alert[]> {
    assertPermission(ctx, PERMISSIONS.accounting.view);
    const found = await problems(ctx);
    const answers = new Map(
      (await db.alertDismissal.findMany({ where: { key: { in: found.map((a) => a.key) } } })).map(
        (d) => [d.key, d.until],
      ),
    );
    const now = new Date();
    return found.flatMap((a) => {
      const until = a.hide ? answers.get(a.key) : undefined;
      if (until === null) return [];
      return [{ ...a, until: until && until > now ? until : null }];
    });
  }

  return {
    list,

    /** Answers one that stands now, as far as its kind may be answered. */
    async dismiss(input: unknown, ctx: ActorContext): Promise<{ ok: true }> {
      assertPermission(ctx, PERMISSIONS.accounting.post);
      const { key } = parse(z.object({ key: z.string().min(1).max(200) }), input);
      const alert = (await list(ctx)).find((a) => a.key === key);
      if (!alert?.hide) throw new NotFoundError('alert', key);
      const until = alert.hide === 'WEEK' ? new Date(Date.now() + 7 * DAY) : null;
      await inTransaction(db, async (tx) => {
        const answer = { until, dismissedById: ctx.userId, dismissedAt: new Date() };
        await tx.alertDismissal.upsert({
          where: { key },
          create: { key, ...answer },
          update: answer,
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'alerts.dismiss',
          entityType: 'alert',
          after: { key, until },
        });
      });
      return { ok: true };
    },
  };
}

export type AlertsService = ReturnType<typeof createAlertsService>;
