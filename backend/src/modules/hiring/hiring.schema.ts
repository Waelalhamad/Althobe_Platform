import { z } from 'zod';

export const JOB_STATUSES = ['DRAFT', 'OPEN', 'CLOSED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const WORK_TYPES = ['FULL_TIME', 'PART_TIME'] as const;
export type WorkType = (typeof WORK_TYPES)[number];
export const APPLICATION_STATUSES = [
  'NEW',
  'REVIEWING',
  'INTERVIEW',
  'ACCEPTED',
  'REJECTED',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const GENDERS = ['MALE', 'FEMALE'] as const;
export const EDUCATION_LEVELS = ['NONE', 'BASIC', 'SECONDARY', 'INSTITUTE', 'UNIVERSITY'] as const;

/** A PDF or a photo of the CV; the browser shrinks photos before sending. */
export const MAX_CV_BYTES = 4 * 1024 * 1024;
/** One photo as sent, after the browser has shrunk it (a phone photo of up to 10 MB). */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
/** Photos in one application, across all its questions. */
export const MAX_PHOTOS = 20;

// ─── A job's own questions ───────────────────────────────────────────────────────────────────

export const QUESTION_TYPES = ['TEXT', 'NUMBER', 'CHOICE', 'YES_NO', 'PHOTOS'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

/**
 * One question of a job. Its id is made once, by the screen that adds it, and kept through every
 * edit: answers are stored by it. For NUMBER, min and max bound the answer; for PHOTOS, how many
 * photos (a required question asks at least one).
 */
export const questionSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]{4,16}$/, 'Expected a short id'),
    label: z.string().trim().min(1).max(120),
    type: z.enum(QUESTION_TYPES),
    required: z.boolean(),
    hint: z
      .string()
      .trim()
      .max(200)
      .optional()
      .transform((v) => v || undefined),
    min: z.number().int().min(0).max(1_000_000).optional(),
    max: z.number().int().min(0).max(1_000_000).optional(),
    options: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  })
  .superRefine((q, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (q.min !== undefined && q.max !== undefined && q.min > q.max) issue('min', 'min > max');
    if (q.type === 'CHOICE' && (q.options?.length ?? 0) < 2)
      issue('options', 'Two choices at least');
    if (q.type === 'CHOICE' && new Set(q.options).size !== q.options?.length) {
      issue('options', 'Each choice once');
    }
    if (q.type === 'PHOTOS' && (q.max ?? 1) > 10) issue('max', 'Ten photos at most');
    if (q.type === 'PHOTOS' && q.max === 0) issue('max', 'One photo at least');
  })
  .transform((q) => ({
    id: q.id,
    label: q.label,
    type: q.type,
    required: q.required,
    ...(q.hint ? { hint: q.hint } : {}),
    ...(q.type === 'NUMBER' && q.min !== undefined ? { min: q.min } : {}),
    ...(q.type === 'NUMBER' && q.max !== undefined ? { max: q.max } : {}),
    // A required photo question asks one at least; the most is 1 unless said.
    ...(q.type === 'PHOTOS'
      ? { min: Math.max(q.min ?? 0, q.required ? 1 : 0), max: Math.max(q.max ?? 1, q.min ?? 0, 1) }
      : {}),
    ...(q.type === 'CHOICE' ? { options: q.options! } : {}),
  }));
export type Question = z.output<typeof questionSchema>;

/** The standard fields a job may ask differently; the name, gender, age, city and phone always. */
export const FIELD_MODES = ['REQUIRED', 'OPTIONAL', 'HIDDEN'] as const;
export type FieldMode = (typeof FIELD_MODES)[number];
export const CONFIGURABLE_FIELDS = {
  education: 'REQUIRED',
  experienceYears: 'REQUIRED',
  currentlyWorking: 'REQUIRED',
  experience: 'OPTIONAL',
  skills: 'OPTIONAL',
  expectedSalary: 'OPTIONAL',
  availableFrom: 'OPTIONAL',
  cv: 'OPTIONAL',
  whatsapp: 'OPTIONAL',
  email: 'OPTIONAL',
  message: 'OPTIONAL',
} as const satisfies Record<string, FieldMode>;
export type ConfigurableField = keyof typeof CONFIGURABLE_FIELDS;
export type FieldModes = Record<ConfigurableField, FieldMode>;

/** Every field's mode for a job: what it set, else the usual. */
export function fieldModesOf(stored: unknown): FieldModes {
  const set = (stored ?? {}) as Partial<Record<string, string>>;
  return Object.fromEntries(
    Object.entries(CONFIGURABLE_FIELDS).map(([field, usual]) => {
      const mode = set[field];
      return [field, FIELD_MODES.includes(mode as FieldMode) ? mode : usual];
    }),
  ) as FieldModes;
}

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Latin letters, digits and dashes')
  .max(60)
  // Taken by the careers page itself.
  .refine((s) => !['api', 'assets', 'jobs', 'job'].includes(s), 'Reserved');

const text = (max: number) => z.string().trim().min(1).max(max);
/** Empty means not given. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);
const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{7,20}$/, 'Expected a phone number');

export const jobInputSchema = z.object({
  title: text(120),
  place: text(120),
  workType: z.enum(WORK_TYPES),
  description: text(5000),
  requirements: optionalText(5000),
  /** Empty: the job has only its id in its address. */
  slug: slug
    .optional()
    .or(z.literal(''))
    .transform((v) => v || null),
  questions: z
    .array(questionSchema)
    .max(20)
    .default([])
    .refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, 'Each question id once'),
  /** Only the fields asked differently; the rest as usual. */
  fieldModes: z
    .partialRecord(
      z.enum(Object.keys(CONFIGURABLE_FIELDS) as [ConfigurableField, ...ConfigurableField[]]),
      z.enum(FIELD_MODES),
    )
    .default({}),
  successMessage: optionalText(500),
});

export const jobStatusSchema = z.object({ status: z.enum(JOB_STATUSES) });

const base64 = (maxBytes: number) =>
  z
    .string()
    .max(Math.ceil((maxBytes * 4) / 3) + 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Expected base64');

/**
 * What the careers page sends. The standard fields a job may leave out are optional here; the
 * service then holds each to the job's own modes, and the answers to its own questions.
 */
export const applicationInputSchema = z.object({
  fullName: text(120),
  gender: z.enum(GENDERS),
  age: z.number().int().min(15).max(75),
  city: text(80),
  phone,
  whatsapp: phone
    .optional()
    .or(z.literal(''))
    .transform((v) => v || null),
  email: z
    .email()
    .max(160)
    .optional()
    .or(z.literal(''))
    .transform((v) => v || null),
  education: z
    .enum(EDUCATION_LEVELS)
    .optional()
    .or(z.literal(''))
    .transform((v) => v || null),
  experienceYears: z
    .number()
    .int()
    .min(0)
    .max(60)
    .nullish()
    .transform((v) => v ?? null),
  experience: optionalText(3000),
  skills: optionalText(1000),
  currentlyWorking: z
    .boolean()
    .nullish()
    .transform((v) => v ?? null),
  expectedSalary: optionalText(80),
  availableFrom: optionalText(80),
  message: optionalText(2000),
  cv: base64(MAX_CV_BYTES).optional(),
  /** Answers to the job's own questions, by question id; photos apart, in `photos`. */
  answers: z
    .record(z.string().max(16), z.union([z.string().max(300), z.number(), z.boolean(), z.null()]))
    .default({}),
  /** The photos for each photo question, by question id, each as base64. */
  photos: z.record(z.string().max(16), z.array(base64(MAX_PHOTO_BYTES)).max(10)).default({}),
  // A field people never see: a bot that fills every input fills this one too.
  website: z.string().max(200).optional(),
});

/** A filter on one of a job's own questions: a number between, or one answer exactly. */
const answerFilterSchema = z.object({
  question: z.string().regex(/^[a-z0-9]{4,16}$/),
  min: z.number().optional(),
  max: z.number().optional(),
  equals: z.union([z.string().max(60), z.boolean()]).optional(),
});

export const applicationsQuerySchema = z.object({
  jobId: z.uuid().optional(),
  status: z.enum(APPLICATION_STATUSES).optional(),
  q: z.string().trim().max(80).optional(),
  /** JSON in the query string: [{ question, min?, max?, equals? }]; needs jobId. */
  answers: z
    .string()
    .max(2000)
    .optional()
    .transform((text, ctx) => {
      if (!text) return [];
      try {
        return z.array(answerFilterSchema).max(10).parse(JSON.parse(text));
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Expected a list of answer filters' });
        return z.NEVER;
      }
    }),
});

export const applicationUpdateSchema = z
  .object({
    status: z.enum(APPLICATION_STATUSES).optional(),
    notes: z.string().trim().max(5000).optional(),
  })
  .refine((u) => u.status !== undefined || u.notes !== undefined, {
    message: 'Send a status or notes',
  });
