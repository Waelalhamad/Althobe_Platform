import { z } from 'zod';
import { minorAmountSchema } from '../../shared/money.js';
import { GOVERNORATE_CODES } from '../store/governorates.js';
import { MAX_PER_LINE } from '../store/store.service.js';

// Online orders (ADR-024): what the customer sends, and what staff do with an order.

export const ORDER_STATUSES = [
  'NEW',
  'CONFIRMED',
  'SHIPPED',
  'READY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * A Syrian mobile number as international digits, 9639XXXXXXXX: from 09…, +963 9…, 00963 9…,
 * with Arabic digits, spaces or dashes. Anything else is not a Syrian mobile.
 */
export function syrianMobile(text: string): string | null {
  const digits = text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '');
  const local = digits.replace(/^(00963|963|0)/, '');
  return /^9\d{8}$/.test(local) ? `963${local}` : null;
}

const phone = z
  .string()
  .max(30)
  .transform((v, ctx) => {
    const n = syrianMobile(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'Expected a Syrian mobile number' });
      return z.NEVER;
    }
    return n;
  });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);

export const placeOrderSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    phone,
    fulfilment: z.enum(['DELIVERY', 'PICKUP']),
    zone: z.enum(GOVERNORATE_CODES).optional(),
    address: optionalText(300),
    notes: optionalText(500),
    currency: z.enum(['SYP', 'USD']).default('SYP'),
    lines: z
      .array(
        z.object({
          variantId: z.uuid(),
          quantity: z.number().int().min(1).max(MAX_PER_LINE),
        }),
      )
      .min(1)
      .max(20),
    /** A field people never see: a bot fills it. */
    website: z.string().max(200).optional(),
  })
  .superRefine((o, ctx) => {
    if (o.fulfilment !== 'DELIVERY') return;
    if (!o.zone) ctx.addIssue({ code: 'custom', path: ['zone'], message: 'Pick a governorate' });
    if (!o.address || o.address.length < 5) {
      ctx.addIssue({ code: 'custom', path: ['address'], message: 'Write the address' });
    }
  });
export type PlaceOrderInput = z.input<typeof placeOrderSchema>;

export const trackSchema = z.object({
  number: z.coerce.number().int().min(1).max(100_000_000),
  phone,
});

export const ordersQuerySchema = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  /** An order number, a phone or part of a name. */
  q: z.string().trim().max(80).optional(),
});

export const noteSchema = z.object({ note: optionalText(300) });
/** Confirming may set the delivery fee agreed with the customer (SYP minor units). */
export const confirmSchema = noteSchema.extend({ deliveryFee: minorAmountSchema.optional() });
export const cancelSchema = z.object({ reason: z.string().trim().min(2).max(300) });
