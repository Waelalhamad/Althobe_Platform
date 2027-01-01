import { z } from 'zod';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db } from '../../shared/db.js';
import { rateSchema, rateToMicros } from '../../shared/money.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';

/** ADR-012: the currencies with a rate against the dollar (the base, always 1). */
export const RATE_CURRENCIES = ['SYP', 'LYD', 'TRY'] as const;
export type RateCurrency = (typeof RATE_CURRENCIES)[number];

export const setRateSchema = z.object({
  currency: z.enum(RATE_CURRENCIES),
  /** Units of the currency per 1 USD, e.g. "122" (new Syrian pounds since 2026-01-01). */
  rate: rateSchema,
  /** The central bank's rate, kept for reference (ADR-013). Omit to keep it; null clears it. */
  officialRate: rateSchema.nullable().optional(),
});

export const shopRateSchema = z
  .object({
    /** بيع: what dollar prices become in pounds, and what dollars are given at. */
    rate: rateSchema,
    /** شراء (ADR-048): what a customer's dollars are taken at. Omit to keep it; null: as `rate`. */
    buyRate: rateSchema.nullable().optional(),
  })
  // Above it, every note changed is a loss; far below it, a digit is missing.
  .refine((r) => !r.buyRate || buysWithin(r.buyRate, r.rate), {
    path: ['buyRate'],
    message: 'The buying rate is at most the selling one, and not under three quarters of it',
  });
const buysWithin = (buy: string, sell: string) =>
  rateToMicros(buy) <= rateToMicros(sell) && rateToMicros(buy) * 4n >= rateToMicros(sell) * 3n;

/** The rate the store prices at (ADR-028). */
export interface ShopRateView {
  /** Pounds per 1 USD; null while neither it nor the books' rate is set. */
  rate: string | null;
  /** What the shop takes dollars at (ADR-048); `rate` while the owner has set no other. */
  buyRate: string | null;
  /** False: the owner has not set one, so the store follows the books' rate. */
  own: boolean;
  updatedAt: Date | null;
}

export interface RateView {
  currency: RateCurrency;
  /** Units per 1 USD; null until the owner sets it. */
  rate: string | null;
  /** The central bank's rate, for reference only. */
  officialRate: string | null;
  updatedAt: Date | null;
}

export function createRatesService(db: Db) {
  return {
    /** Everyone signed in may read the rates: whoever enters a cost needs them. */
    async listRates(): Promise<RateView[]> {
      const rows = await db.exchangeRate.findMany();
      return RATE_CURRENCIES.map((currency) => {
        const row = rows.find((r) => r.currency === currency);
        return {
          currency,
          rate: row ? row.rate.toString() : null,
          officialRate: row?.officialRate?.toString() ?? null,
          updatedAt: row?.updatedAt ?? null,
        };
      });
    },

    /**
     * ADR-028: what the store turns dollar prices into pounds at. Its own rate, so the prices on
     * the pieces do not move with every change of the books' rate; until one is set, that rate.
     */
    async shopRate(): Promise<ShopRateView> {
      const own = await db.shopRate.findUnique({ where: { id: 1 } });
      if (own)
        return {
          rate: own.rate.toString(),
          buyRate: (own.buyRate ?? own.rate).toString(),
          own: true,
          updatedAt: own.updatedAt,
        };
      const books = await db.exchangeRate.findUnique({ where: { currency: 'SYP' } });
      const rate = books?.rate.toString() ?? null;
      return { rate, buyRate: rate, own: false, updatedAt: null };
    },

    async setShopRate(input: unknown, ctx: ActorContext): Promise<ShopRateView> {
      assertPermission(ctx, PERMISSIONS.admin.rates);
      const data = parse(shopRateSchema, input);
      return inTransaction(db, async (tx) => {
        const before = await tx.shopRate.findUnique({ where: { id: 1 } });
        // The selling rate alone moved (an older page): a buying rate that no longer fits it goes.
        const kept = before?.buyRate?.toString() ?? null;
        const buyRate =
          data.buyRate !== undefined
            ? data.buyRate
            : kept && buysWithin(kept, data.rate)
              ? kept
              : null;
        const values = { rate: data.rate, buyRate, updatedById: ctx.userId };
        const row = await tx.shopRate.upsert({
          where: { id: 1 },
          create: { id: 1, ...values },
          update: values,
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'rates.shop.set',
          entityType: 'shop_rate',
          before: before
            ? { rate: before.rate.toString(), buyRate: before.buyRate?.toString() ?? null }
            : null,
          after: { rate: row.rate.toString(), buyRate: row.buyRate?.toString() ?? null },
        });
        return {
          rate: row.rate.toString(),
          buyRate: (row.buyRate ?? row.rate).toString(),
          own: true,
          updatedAt: row.updatedAt,
        };
      });
    },

    /**
     * The rates that applied at `moment` (the last one set before it, per currency): what
     * closing a month revalues at. Null for a currency with no rate set by then.
     */
    async ratesAt(moment: Date): Promise<Map<RateCurrency, string>> {
      const out = new Map<RateCurrency, string>();
      for (const currency of RATE_CURRENCIES) {
        const row = await db.exchangeRateHistory.findFirst({
          where: { currency, setAt: { lt: moment } },
          orderBy: { setAt: 'desc' },
        });
        if (row) out.set(currency, row.rate.toString());
      }
      return out;
    },

    /** Who set each rate, from when: newest first. */
    async rateHistory(ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.accounting.view);
      const rows = await db.exchangeRateHistory.findMany({
        orderBy: { setAt: 'desc' },
        take: 200,
        include: { setBy: { select: { nameAr: true } } },
      });
      return rows.map((r) => ({
        currency: r.currency as RateCurrency,
        rate: r.rate.toString(),
        officialRate: r.officialRate?.toString() ?? null,
        setBy: r.setBy.nameAr,
        setAt: r.setAt,
      }));
    },

    async setRate(input: z.input<typeof setRateSchema>, ctx: ActorContext): Promise<RateView> {
      assertPermission(ctx, PERMISSIONS.admin.rates);
      const data = parse(setRateSchema, input);
      return inTransaction(db, async (tx) => {
        const before = await tx.exchangeRate.findUnique({ where: { currency: data.currency } });
        const official = data.officialRate === undefined ? {} : { officialRate: data.officialRate };
        const row = await tx.exchangeRate.upsert({
          where: { currency: data.currency },
          create: { currency: data.currency, rate: data.rate, updatedBy: ctx.userId, ...official },
          update: { rate: data.rate, updatedBy: ctx.userId, updatedAt: new Date(), ...official },
        });
        await tx.exchangeRateHistory.create({
          data: {
            currency: data.currency,
            rate: data.rate,
            officialRate: row.officialRate,
            setById: ctx.userId,
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'rates.set',
          entityType: 'exchange_rate',
          before: before
            ? {
                currency: before.currency,
                rate: before.rate.toString(),
                officialRate: before.officialRate?.toString() ?? null,
              }
            : null,
          after: {
            currency: data.currency,
            rate: row.rate.toString(),
            officialRate: row.officialRate?.toString() ?? null,
          },
        });
        return {
          currency: data.currency,
          rate: row.rate.toString(),
          officialRate: row.officialRate?.toString() ?? null,
          updatedAt: row.updatedAt,
        };
      });
    },
  };
}

export type RatesService = ReturnType<typeof createRatesService>;
