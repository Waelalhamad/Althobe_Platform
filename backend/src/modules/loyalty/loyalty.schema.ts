import { z } from 'zod';

/** Digits only: "0987 070 365", "+963 987…" and "00963…" are kept as typed, without the rest. */
export const phoneSchema = z
  .string()
  .transform((p) => p.replace(/\D/g, ''))
  .pipe(z.string().regex(/^[0-9]{6,15}$/, 'Expected a phone number'));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);

export const createMemberSchema = z.object({
  nameAr: z.string().trim().min(1).max(120),
  nameEn: optionalText(120),
  phone: phoneSchema,
  birthDate: z.iso.date().optional(),
  notes: optionalText(500),
});

export const updateMemberSchema = z.object({
  nameAr: z.string().trim().min(1).max(120).optional(),
  nameEn: optionalText(120),
  phone: phoneSchema.optional(),
  birthDate: z.iso.date().nullable().optional(),
  notes: optionalText(500),
  isActive: z.boolean().optional(),
});

export const membersQuerySchema = z.object({
  /** A name, a phone or a member number. */
  q: z.string().trim().max(60).optional(),
});

export const settingsSchema = z.object({
  enabled: z.boolean(),
  pointsPerUsd: z.number().int().min(1).max(1000),
  pointValueCents: z.number().int().min(1).max(10_000),
  minRedeem: z.number().int().min(1).max(1_000_000),
  /** Phase 3; left out, it stays as it is. 0 turns it off. */
  expiryMonths: z.number().int().min(0).max(120).optional(),
  birthdayPoints: z.number().int().min(0).max(1_000_000).optional(),
});

export const adjustPointsSchema = z.object({
  points: z
    .number()
    .int()
    .refine((p) => p !== 0, 'Points must not be zero')
    .refine((p) => Math.abs(p) <= 1_000_000, 'Too many points'),
  reason: z.string().trim().min(1).max(300),
});

/** The card photo, shrunk by the browser like a product photo (3 MB at most). */
export const memberPhotoSchema = z.object({
  image: z
    .string()
    .max(Math.ceil((3 * 1024 * 1024 * 4) / 3) + 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Expected base64'),
});
