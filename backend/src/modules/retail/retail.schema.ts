import { z } from 'zod';
import { minorAmountSchema, rateSchema } from '../../shared/money.js';
import { DRAWER_CURRENCIES, PAY_METHODS } from './pos-money.js';

const id = z.uuid();
const drawer = z.enum(DRAWER_CURRENCIES);
/** One amount per drawer currency; a missing one is zero. */
const cashCount = z
  .object({
    SYP: minorAmountSchema.optional(),
    USD: minorAmountSchema.optional(),
    TRY: minorAmountSchema.optional(),
  })
  .default({});

const why = z.string().trim().min(3).max(300);

export const openShiftSchema = z.object({
  locationId: id,
  opening: cashCount,
  /** Why the drawer starts with other money than the last count (ADR-034). */
  note: why.optional(),
});
export const closeShiftSchema = z.object({
  counted: cashCount,
  /** Why the count is far from what the drawer should hold (ADR-032). */
  note: why.optional(),
});

/** ADR-034: the right amounts of the currencies named; the others stay as they are. */
export const correctCountSchema = z.object({ counted: cashCount, reason: why });
export const correctOpeningSchema = z.object({ opening: cashCount, reason: why });

/** How it is paid: any of the ways together, each into its own box (ADR-036, ADR-044). */
const payments = z
  .array(
    z
      .object({
        /** ADR-036: into the drawer, or into the shop's Sham Cash wallet. */
        method: z.enum(PAY_METHODS).default('CASH'),
        currency: drawer,
        amount: minorAmountSchema.refine((v) => v > 0n, 'Amount must be greater than zero'),
      })
      .refine((p) => p.method === 'CASH' || p.currency !== 'TRY', {
        message: 'The wallet holds pounds and dollars',
        path: ['currency'],
      }),
  )
  .max(5)
  .default([]);
/** ADR-044: dollars given back from the drawer, cents; pounds make up the rest of the change. */
const changeUsd = minorAmountSchema.default(0n);

export const saleSchema = z
  .object({
    shiftId: id,
    lines: z
      .array(
        z.object({
          variantId: id,
          quantity: z.number().int().min(1).max(999),
          /** Sold for more than its price (ADR-037), each piece, in pounds or dollars; never less. */
          price: z
            .object({
              currency: z.enum(['SYP', 'USD']),
              amount: minorAmountSchema.refine((v) => v > 0n, 'Amount must be greater than zero'),
            })
            .optional(),
        }),
      )
      .min(1)
      .max(200)
      .refine(
        (lines) => {
          const priced = new Set(lines.filter((l) => l.price).map((l) => l.variantId));
          return lines.filter((l) => priced.has(l.variantId)).length === priced.size;
        },
        { message: 'A piece with its own price is one line' },
      ),
    /** SYP minor units off the whole invoice; a manager only (retail.manage). */
    discount: minorAmountSchema.optional(),
    payments,
    changeUsd,
    /**
     * على الحساب (ADR-016): what the customer owes instead of paying now, in the currency their
     * account is kept in. In dollars (ADR-038) it is all that the payments leave of the bill.
     */
    account: z
      .object({
        partyId: id,
        currency: z.enum(['SYP', 'USD']).default('SYP'),
        amount: minorAmountSchema.refine((v) => v > 0n, 'Amount must be greater than zero'),
      })
      .optional(),
    /** العضوية (ADR-021): the member, and how many of their points pay part of the total. */
    member: z
      .object({ memberId: id, spend: z.number().int().min(0).max(100_000_000).default(0) })
      .optional(),
    note: z.string().trim().max(300).optional(),
    /**
     * ADR-026: the id the till gave this sale. Sent again (a lost answer, or a sale kept while the
     * internet was down), it returns the same receipt instead of selling twice.
     */
    clientRef: id.optional(),
    /** ADR-041: the right sale in place of this wrong one, which is cancelled in the same step. */
    replaces: z.object({ saleId: id, reason: z.string().trim().min(2).max(300) }).optional(),
    /**
     * ADR-026: sold while the till had no internet. The customer paid what the till showed, so
     * the sale keeps the till's prices and rates and the moment it happened; cash only.
     */
    offline: z
      .object({
        soldAt: z.coerce.date(),
        prices: z
          .array(z.object({ variantId: id, unitPrice: minorAmountSchema }))
          .min(1)
          .max(200),
        rates: z.object({ SYP: rateSchema, TRY: rateSchema.optional() }),
      })
      .optional(),
  })
  .refine((s) => s.payments.length > 0 || s.account, {
    message: 'Pay in cash, on account, or both',
    path: ['payments'],
  })
  .refine((s) => s.changeUsd === 0n || (!s.account && s.payments.length > 0), {
    message: 'Change is given on a bill paid now',
    path: ['changeUsd'],
  })
  .refine(
    (s) =>
      !s.offline ||
      (s.clientRef &&
        s.changeUsd === 0n &&
        !s.account &&
        !s.member &&
        !s.replaces &&
        s.payments.every((p) => p.method === 'CASH')),
    {
      message: 'A sale made offline has its clientRef, and is paid in cash with no member',
      path: ['offline'],
    },
  );
export type SaleInput = z.input<typeof saleSchema>;

const returnedLines = z
  .array(
    z
      .object({
        lineNo: z.number().int().min(1),
        quantity: z.number().int().min(1),
        /** How many of them came back damaged: they are written off, not put back on the shelf. */
        damaged: z.number().int().min(0).default(0),
      })
      .refine((l) => l.damaged <= l.quantity, {
        path: ['damaged'],
        message: 'More damaged than came back',
      }),
  )
  .min(1);

export const refundSchema = z.object({
  shiftId: id,
  lines: returnedLines,
  reason: z.string().trim().min(1).max(300),
  /** ADR-036: back the way it was paid (dollars, the wallet); otherwise pounds from the drawer. */
  sameWay: z.boolean().default(false),
});

/** إلغاء فاتورة (ADR-041): the whole sale never was. */
export const cancelSchema = z.object({
  shiftId: id,
  reason: z.string().trim().min(2).max(300),
});

/** The shop's Sham Cash wallet (ADR-036), as its QR code says it. */
export const walletSchema = z.object({
  address: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[0-9a-f]{32}$/, 'The 32 letters and digits under the QR code'),
  ownerName: z.string().trim().min(2).max(80),
  isActive: z.boolean().default(true),
});

/** «سحبت للدرج» (ADR-045): what reached the drawer, and what the withdrawal cost beside it. */
export const withdrawalSchema = z.object({
  currency: z.enum(['SYP', 'USD']),
  amount: minorAmountSchema.refine((v) => v > 0n, 'Amount must be greater than zero'),
  fee: minorAmountSchema.default(0n),
  note: z.string().trim().max(200).optional(),
});

/** «مصروف من الدرج» (ADR-047): never without what it was for. */
export const drawerExpenseSchema = z.object({
  kind: z.enum([
    'ELECTRICITY',
    'HOSPITALITY',
    'TRANSPORT',
    'MAINTENANCE',
    'INTERNET',
    'RENT',
    'MARKETING',
    'OTHER',
    'OWNER',
  ]),
  currency: z.enum(['SYP', 'USD']),
  amount: minorAmountSchema.refine((v) => v > 0n, 'Amount must be greater than zero'),
  reason: why,
});

/** استبدال (ADR-032): pieces come back and others leave, in one step. */
export const exchangeSchema = z
  .object({
    shiftId: id,
    lines: returnedLines,
    reason: z.string().trim().min(1).max(300),
    /** What the customer takes instead, at today's price. */
    items: z
      .array(z.object({ variantId: id, quantity: z.number().int().min(1).max(999) }))
      .min(1)
      .max(200),
    /** What the customer hands over for the difference, SYP minor units; more than it gives change. */
    paid: minorAmountSchema.default(0n),
    /** ADR-044: or the difference in other ways than pounds in cash. */
    payments,
    changeUsd,
  })
  .refine((e) => e.paid === 0n || e.payments.length === 0, {
    message: 'Either pounds in cash, or the ways it is paid',
    path: ['payments'],
  })
  .refine((e) => e.changeUsd === 0n || e.payments.length > 0, {
    message: 'Change is given on what is paid now',
    path: ['changeUsd'],
  });
export type ExchangeInput = z.input<typeof exchangeSchema>;
export type RefundInput = z.input<typeof refundSchema>;

export const salesQuerySchema = z.object({
  shiftId: id.optional(),
  /** "2026/7" or "7" (this year). */
  receipt: z
    .string()
    .regex(/^(\d{4}\/)?\d{1,7}$/)
    .optional(),
  /** A piece brought back without its receipt: the sales of it at this store, newest first. */
  barcode: z.string().trim().min(1).max(64).optional(),
  /** Alone: the store's last receipts (ADR-041). */
  locationId: id.optional(),
});

export const shiftsQuerySchema = z.object({ locationId: id });
