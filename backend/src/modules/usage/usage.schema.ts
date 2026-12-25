import { z } from 'zod';

// Only names the app itself made: a page's route, an error's code, a request without its ids. The
// patterns refuse anything else, so what a person typed cannot arrive here even by mistake.
const page = z
  .string()
  .max(80)
  .regex(/^\/[A-Za-z$/-]*$/);
const code = z
  .string()
  .max(60)
  .regex(/^[A-Z][A-Z0-9_]*$/);
const action = z
  .string()
  .max(120)
  .regex(/^(GET|POST|PUT|PATCH|DELETE) \/[a-z:/-]*$/);

const HOUR = 3_600_000;

const event = z.object({
  kind: z.enum(['PAGE', 'TIME', 'ERROR', 'NO_RESULT', 'PRINT']),
  page,
  code: code.optional(),
  action: action.optional(),
  durationMs: z.number().int().min(0).max(HOUR).optional(),
  /** How long ago it happened: a computer's own clock may be wrong. */
  agoMs: z
    .number()
    .int()
    .min(0)
    .max(72 * HOUR),
});

export const usageEventsSchema = z.object({
  deviceId: z.uuid(),
  events: z.array(event).min(1).max(100),
});

export const usageReportSchema = z.object({ week: z.iso.date().optional() });
