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
});

export const jobStatusSchema = z.object({ status: z.enum(JOB_STATUSES) });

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
  education: z.enum(EDUCATION_LEVELS),
  experienceYears: z.number().int().min(0).max(60),
  experience: optionalText(3000),
  skills: optionalText(1000),
  currentlyWorking: z.boolean(),
  expectedSalary: optionalText(80),
  availableFrom: optionalText(80),
  message: optionalText(2000),
  cv: z
    .string()
    .max(Math.ceil((MAX_CV_BYTES * 4) / 3) + 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Expected base64')
    .optional(),
  // A field people never see: a bot that fills every input fills this one too.
  website: z.string().max(200).optional(),
});

export const applicationsQuerySchema = z.object({
  jobId: z.uuid().optional(),
  status: z.enum(APPLICATION_STATUSES).optional(),
  q: z.string().trim().max(80).optional(),
});

export const applicationUpdateSchema = z
  .object({
    status: z.enum(APPLICATION_STATUSES).optional(),
    notes: z.string().trim().max(5000).optional(),
  })
  .refine((u) => u.status !== undefined || u.notes !== undefined, {
    message: 'Send a status or notes',
  });
