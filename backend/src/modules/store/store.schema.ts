import { z } from 'zod';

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
