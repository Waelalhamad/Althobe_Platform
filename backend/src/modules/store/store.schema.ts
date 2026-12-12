import { z } from 'zod';
import { minorAmountSchema } from '../../shared/money.js';
import { GOVERNORATE_CODES } from './governorates.js';

// كشخة's online store (ADR-024): what staff set on a product for the store.

export const listingInputSchema = z.object({
  /** Shown in the store, or hidden. */
  published: z.boolean(),
  /** The name the store shows; omitted keeps it (or the default, the first time). */
  title: z.string().trim().min(2).max(120).optional(),
  /** Free text under the photos; null clears it. */
  description: z.string().trim().max(4000).nullable().optional(),
});

export const photoSizeSchema = z.enum(['full', 'thumb']).catch('full');

export type ListingInput = z.input<typeof listingInputSchema>;

/** Optional text: blank becomes null. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => v || null);

/** The store's own details and delivery fees, set by the owner (store.publish). */
export const storeSettingsSchema = z.object({
  /** International digits, e.g. 963933123456; spaces and + are dropped. */
  whatsapp: z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .pipe(z.string().regex(/^(\d{9,15})?$/, 'Expected an international number'))
    .nullable()
    .optional()
    .transform((v) => v || null),
  phone: text(30),
  address: text(300),
  hours: text(200),
  instagram: text(300),
  facebook: text(300),
  tiktok: text(300),
  announcement: text(200),
  pickup: z.boolean(),
  zones: z
    .array(
      z.object({
        code: z.enum(GOVERNORATE_CODES),
        /** SYP minor units; null: told when the order is confirmed. */
        fee: minorAmountSchema.nullable(),
        days: text(60),
        isActive: z.boolean(),
      }),
    )
    .max(GOVERNORATE_CODES.length),
});
export type StoreSettingsInput = z.input<typeof storeSettingsSchema>;

/** A cart: pieces and how many of each. */
export const cartSchema = z.object({
  lines: z
    .array(z.object({ variantId: z.uuid(), quantity: z.number().int().min(1).max(99) }))
    .max(30),
});

/**
 * A product's address in the store, from its title: lowercase Arabic and Latin letters and
 * digits joined by single hyphens (the database checks the same). Arabic digits become 0–9;
 * vowel marks and the tatweel go.
 */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFKC')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[ً-ٰٟـ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ء-ي]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
    .replace(/-+$/, '');
  return slug || 'product';
}
