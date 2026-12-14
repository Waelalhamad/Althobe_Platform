import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db } from '../../shared/db.js';
import { NotFoundError, ValidationError } from '../../shared/errors.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import type { PhotoStorage } from '../../shared/storage.js';
import { parse } from '../../shared/validation.js';
import { isUniqueViolation } from '../catalogue/options.service.js';
import { PhotosDisabledError, sniffImage } from '../catalogue/photo.service.js';
import {
  CvTooLargeError,
  InvalidCvError,
  InvalidPhotoError,
  JobNotOpenError,
  JobSlugTakenError,
  PhotoTooLargeError,
} from './hiring.errors.js';
import {
  applicationInputSchema,
  applicationsQuerySchema,
  applicationUpdateSchema,
  CONFIGURABLE_FIELDS,
  fieldModesOf,
  jobInputSchema,
  jobStatusSchema,
  MAX_CV_BYTES,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  type ApplicationStatus,
  type ConfigurableField,
  type FieldModes,
  type JobStatus,
  type Question,
  type WorkType,
} from './hiring.schema.js';

/** What the careers page shows: nothing internal. */
export interface PublicJobView {
  id: string;
  title: string;
  place: string;
  workType: WorkType;
  description: string;
  requirements: string | null;
  publishedAt: Date | null;
  /** Its own address on the careers page, or null (its id). */
  slug: string | null;
  questions: Question[];
  fieldModes: FieldModes;
  successMessage: string | null;
}

export interface JobView extends PublicJobView {
  status: JobStatus;
  createdAt: Date;
  /** Applications per status; `total` is all of them. */
  counts: Record<ApplicationStatus | 'total', number>;
}

export interface ApplicationView {
  id: string;
  number: number;
  /** The job, with its questions as they are now, to read the answers by. */
  job: { id: string; title: string; questions: Question[] };
  fullName: string;
  gender: string;
  age: number;
  city: string;
  phone: string;
  whatsapp: string | null;
  email: string | null;
  education: string | null;
  experienceYears: number | null;
  experience: string | null;
  skills: string | null;
  currentlyWorking: boolean | null;
  expectedSalary: string | null;
  availableFrom: string | null;
  message: string | null;
  hasCv: boolean;
  cvType: string | null;
  /** Answers to the job's own questions, by question id. */
  answers: Record<string, string | number | boolean>;
  /** Photos sent for its photo questions, in order; each opens through its own link. */
  photos: { id: string; questionId: string }[];
  status: ApplicationStatus;
  notes: string | null;
  createdAt: Date;
}

const LINK_SECONDS = 300;
/** The same person applying to the same job again within this time gets their first number. */
const REPEAT_WINDOW_MS = 7 * 24 * 3_600_000;
const EXTENSION = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/png': 'png',
} as const;
type CvType = keyof typeof EXTENSION;

function sniffCv(bytes: Buffer): CvType | null {
  if (bytes.length >= 5 && bytes.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  return sniffImage(bytes);
}

const jobInclude = { applications: { select: { status: true } } } as const;
type JobRow = Prisma.JobPostingGetPayload<{ include: typeof jobInclude }>;
const applicationInclude = {
  job: { select: { id: true, title: true, questions: true } },
  photos: { select: { id: true, questionId: true }, orderBy: { sortOrder: 'asc' } },
} as const;
type ApplicationRow = Prisma.JobApplicationGetPayload<{ include: typeof applicationInclude }>;
type PhotoType = 'image/jpeg' | 'image/webp' | 'image/png';

function toPublicJob(j: JobRow | Prisma.JobPostingGetPayload<object>): PublicJobView {
  return {
    id: j.id,
    title: j.title,
    place: j.place,
    workType: j.workType as WorkType,
    description: j.description,
    requirements: j.requirements,
    publishedAt: j.publishedAt,
    slug: j.slug,
    // Written only through jobInputSchema, so already in shape.
    questions: j.questions as Question[],
    fieldModes: fieldModesOf(j.fieldModes),
    successMessage: j.successMessage,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const blank = (v: unknown) => v === undefined || v === null || v === '';

/**
 * The answers to a job's own questions, held to each question; and which photos go with which.
 * Problems are collected, so the applicant hears about all of them at once.
 */
function checkAnswers(
  questions: Question[],
  answers: Record<string, string | number | boolean | null>,
  photos: Record<string, string[]>,
  issues: { path: string; message: string }[],
) {
  const kept: Record<string, string | number | boolean> = {};
  const sent: { questionId: string; bytes: Buffer; type: PhotoType }[] = [];
  for (const q of questions) {
    const path = `answers.${q.id}`;
    if (q.type === 'PHOTOS') {
      const list = photos[q.id] ?? [];
      if (list.length < (q.min ?? 0) || list.length > (q.max ?? 1)) {
        issues.push({ path: `photos.${q.id}`, message: `Between ${q.min} and ${q.max} photos` });
        continue;
      }
      for (const data of list) {
        const bytes = Buffer.from(data, 'base64');
        const type = sniffImage(bytes);
        if (!type) throw new InvalidPhotoError(q.id);
        if (bytes.length > MAX_PHOTO_BYTES)
          throw new PhotoTooLargeError(bytes.length, MAX_PHOTO_BYTES);
        sent.push({ questionId: q.id, bytes, type });
      }
      continue;
    }
    const raw = answers[q.id];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (blank(value)) {
      if (q.required) issues.push({ path, message: 'Required' });
      continue;
    }
    if (q.type === 'TEXT' && typeof value === 'string') kept[q.id] = value;
    else if (q.type === 'NUMBER' && typeof value === 'number' && Number.isFinite(value)) {
      if ((q.min !== undefined && value < q.min) || (q.max !== undefined && value > q.max)) {
        issues.push({ path, message: `Between ${q.min ?? '…'} and ${q.max ?? '…'}` });
      } else kept[q.id] = value;
    } else if (q.type === 'CHOICE' && typeof value === 'string' && q.options?.includes(value)) {
      kept[q.id] = value;
    } else if (q.type === 'YES_NO' && typeof value === 'boolean') kept[q.id] = value;
    else issues.push({ path, message: `Expected an answer of type ${q.type}` });
  }
  if (sent.length > MAX_PHOTOS)
    issues.push({ path: 'photos', message: `${MAX_PHOTOS} photos at most` });
  return { answers: kept, photos: sent };
}

function toJob(j: JobRow): JobView {
  const counts = { total: 0, NEW: 0, REVIEWING: 0, INTERVIEW: 0, ACCEPTED: 0, REJECTED: 0 };
  for (const a of j.applications) {
    counts.total += 1;
    counts[a.status as ApplicationStatus] += 1;
  }
  return { ...toPublicJob(j), status: j.status as JobStatus, createdAt: j.createdAt, counts };
}

function toApplication(a: ApplicationRow): ApplicationView {
  return {
    id: a.id,
    number: a.number,
    job: { id: a.job.id, title: a.job.title, questions: a.job.questions as Question[] },
    fullName: a.fullName,
    gender: a.gender,
    age: a.age,
    city: a.city,
    phone: a.phone,
    whatsapp: a.whatsapp,
    email: a.email,
    education: a.education,
    experienceYears: a.experienceYears,
    experience: a.experience,
    skills: a.skills,
    currentlyWorking: a.currentlyWorking,
    expectedSalary: a.expectedSalary,
    availableFrom: a.availableFrom,
    message: a.message,
    hasCv: a.cvKey !== null,
    cvType: a.cvType,
    answers: a.answers as Record<string, string | number | boolean>,
    photos: a.photos,
    status: a.status as ApplicationStatus,
    notes: a.notes,
    createdAt: a.createdAt,
  };
}

/**
 * التوظيف لكشخة (ADR-023). Jobs are written here and published to the public careers page;
 * anyone applies without an account. Applications are personal data: only hiring.manage reads
 * them, and the CV stays in the private bucket behind a short-lived link.
 */
export function createHiringService(db: Db, deps: { storage: PhotoStorage | null }) {
  const manage = (ctx: ActorContext) => assertPermission(ctx, PERMISSIONS.hiring.manage);

  async function oneJob(id: string): Promise<JobView> {
    const row = await db.jobPosting.findUnique({ where: { id }, include: jobInclude });
    if (!row) throw new NotFoundError('job', id);
    return toJob(row);
  }

  async function oneApplication(id: string): Promise<ApplicationView> {
    const row = await db.jobApplication.findUnique({ where: { id }, include: applicationInclude });
    if (!row) throw new NotFoundError('job_application', id);
    return toApplication(row);
  }

  return {
    // ── Public: the careers page ─────────────────────────────────────────────────────────────
    async openJobs(): Promise<PublicJobView[]> {
      const rows = await db.jobPosting.findMany({
        where: { status: 'OPEN' },
        orderBy: { publishedAt: 'desc' },
      });
      return rows.map(toPublicJob);
    },

    /** By its id, or by its own address (jobs.kashkha.sy/model). */
    async openJob(idOrSlug: string): Promise<PublicJobView> {
      const row = await db.jobPosting.findUnique({
        where: UUID.test(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug.toLowerCase() },
      });
      if (row?.status !== 'OPEN') throw new NotFoundError('job', idOrSlug);
      return toPublicJob(row);
    },

    /**
     * An application from the careers page. Returns only its number, never what is stored. A
     * repeat from the same phone for the same job within a week returns the first number.
     */
    async apply(jobId: string, input: unknown, meta: { ip?: string }): Promise<{ number: number }> {
      const data = parse(applicationInputSchema, input);
      const job = await db.jobPosting.findUnique({ where: { id: jobId } });
      if (!job) throw new NotFoundError('job', jobId);
      if (job.status !== 'OPEN') throw new JobNotOpenError(jobId);
      // The hidden field was filled: a bot. Answer as if accepted, keep nothing.
      if (data.website) return { number: 0 };

      const repeat = await db.jobApplication.findFirst({
        where: {
          jobId,
          phone: data.phone,
          createdAt: { gte: new Date(Date.now() - REPEAT_WINDOW_MS) },
        },
        select: { number: true },
      });
      if (repeat) return repeat;

      // The standard fields, each as this job asks it; then its own questions.
      const modes = fieldModesOf(job.fieldModes);
      const issues: { path: string; message: string }[] = [];
      const fields = {
        ...data,
        cv: undefined,
        website: undefined,
        answers: undefined,
        photos: undefined,
      };
      for (const field of Object.keys(CONFIGURABLE_FIELDS) as ConfigurableField[]) {
        const value = field === 'cv' ? data.cv : fields[field];
        if (modes[field] === 'HIDDEN') {
          if (field === 'cv') data.cv = undefined;
          else fields[field] = null;
        } else if (modes[field] === 'REQUIRED' && blank(value)) {
          issues.push({ path: field, message: 'Required' });
        }
      }
      const own = checkAnswers(job.questions as Question[], data.answers, data.photos, issues);
      if (issues.length) throw new ValidationError(issues);

      const id = randomUUID();
      let cv: { key: string; type: CvType } | null = null;
      const stored: string[] = [];
      if ((data.cv || own.photos.length) && !deps.storage) throw new PhotosDisabledError();
      if (data.cv) {
        if (!deps.storage) throw new PhotosDisabledError();
        const bytes = Buffer.from(data.cv, 'base64');
        const type = sniffCv(bytes);
        if (!type) throw new InvalidCvError();
        if (bytes.length > MAX_CV_BYTES) throw new CvTooLargeError(bytes.length, MAX_CV_BYTES);
        // The key is made here, from ids — never from anything the applicant sent.
        cv = { key: `hiring/${id}/${randomUUID()}.${EXTENSION[type]}`, type };
        await deps.storage.put(cv.key, bytes, type);
        stored.push(cv.key);
      }
      try {
        const photos = [];
        for (const [i, p] of own.photos.entries()) {
          const key = `hiring/${id}/${randomUUID()}.${EXTENSION[p.type]}`;
          await deps.storage!.put(key, p.bytes, p.type);
          stored.push(key);
          photos.push({ questionId: p.questionId, key, contentType: p.type, sortOrder: i });
        }
        // The CV and photo bytes, and the bot trap, are not stored in the row.
        return await db.jobApplication.create({
          data: {
            ...fields,
            id,
            jobId,
            cvKey: cv?.key ?? null,
            cvType: cv?.type ?? null,
            answers: own.answers,
            ip: meta.ip ?? null,
            photos: { create: photos },
          },
          select: { number: true },
        });
      } catch (error) {
        if (stored.length) await deps.storage?.delete(stored).catch(() => undefined);
        throw error;
      }
    },

    // ── Staff: hiring.manage ─────────────────────────────────────────────────────────────────
    async listJobs(ctx: ActorContext): Promise<JobView[]> {
      manage(ctx);
      const rows = await db.jobPosting.findMany({
        include: jobInclude,
        orderBy: { createdAt: 'desc' },
      });
      // Open first, then drafts, then closed.
      const order: Record<string, number> = { OPEN: 0, DRAFT: 1, CLOSED: 2 };
      return rows.map(toJob).sort((a, b) => order[a.status]! - order[b.status]!);
    },

    async getJob(id: string, ctx: ActorContext): Promise<JobView> {
      manage(ctx);
      return oneJob(id);
    },

    /** A new job starts as a draft: nobody sees it until it is published. */
    async createJob(input: unknown, ctx: ActorContext): Promise<JobView> {
      manage(ctx);
      const data = parse(jobInputSchema, input);
      const id = await inTransaction(db, async (tx) => {
        const row = await tx.jobPosting
          .create({ data: { ...data, createdById: ctx.userId } })
          .catch(slugTaken(data.slug));
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'hiring.job.create',
          entityType: 'job_posting',
          entityId: row.id,
          after: { title: row.title },
        });
        return row.id;
      });
      return oneJob(id);
    },

    async updateJob(id: string, input: unknown, ctx: ActorContext): Promise<JobView> {
      manage(ctx);
      const data = parse(jobInputSchema, input);
      await inTransaction(db, async (tx) => {
        const before = await tx.jobPosting.findUnique({ where: { id } });
        if (!before) throw new NotFoundError('job', id);
        await tx.jobPosting.update({ where: { id }, data }).catch(slugTaken(data.slug));
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'hiring.job.update',
          entityType: 'job_posting',
          entityId: id,
          before: {
            title: before.title,
            place: before.place,
            slug: before.slug,
            questions: (before.questions as Question[]).length,
          },
          after: {
            title: data.title,
            place: data.place,
            slug: data.slug,
            questions: data.questions.length,
          },
        });
      });
      return oneJob(id);
    },

    /** Publish (OPEN), close (CLOSED) or take back to a draft. */
    async setJobStatus(id: string, input: unknown, ctx: ActorContext): Promise<JobView> {
      manage(ctx);
      const { status } = parse(jobStatusSchema, input);
      await inTransaction(db, async (tx) => {
        const before = await tx.jobPosting.findUnique({ where: { id } });
        if (!before) throw new NotFoundError('job', id);
        if (before.status === status) return;
        await tx.jobPosting.update({
          where: { id },
          data: {
            status,
            ...(status === 'OPEN' && !before.publishedAt ? { publishedAt: new Date() } : {}),
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'hiring.job.status',
          entityType: 'job_posting',
          entityId: id,
          before: { status: before.status },
          after: { status },
        });
      });
      return oneJob(id);
    },

    async listApplications(input: unknown, ctx: ActorContext): Promise<ApplicationView[]> {
      manage(ctx);
      const q = parse(applicationsQuerySchema, input ?? {});
      const search = q.q?.replace(/^#/, '');
      // Answers mean something only within one job: its questions.
      if (q.answers.length && !q.jobId) {
        throw new ValidationError([{ path: 'answers', message: 'Filter answers within one job' }]);
      }
      const byAnswer = q.answers.flatMap((f) => [
        ...(f.min !== undefined ? [{ answers: { path: [f.question], gte: f.min } }] : []),
        ...(f.max !== undefined ? [{ answers: { path: [f.question], lte: f.max } }] : []),
        ...(f.equals !== undefined ? [{ answers: { path: [f.question], equals: f.equals } }] : []),
      ]);
      const rows = await db.jobApplication.findMany({
        where: {
          ...(byAnswer.length ? { AND: byAnswer } : {}),
          ...(q.jobId ? { jobId: q.jobId } : {}),
          ...(q.status ? { status: q.status } : {}),
          ...(search
            ? {
                OR: [
                  { fullName: { contains: search, mode: 'insensitive' } },
                  { phone: { contains: search } },
                  { city: { contains: search, mode: 'insensitive' } },
                  ...(/^\d+$/.test(search) ? [{ number: Number(search) }] : []),
                ],
              }
            : {}),
        },
        include: applicationInclude,
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      return rows.map(toApplication);
    },

    async getApplication(id: string, ctx: ActorContext): Promise<ApplicationView> {
      manage(ctx);
      return oneApplication(id);
    },

    /** Moves an application along (مراجعة ← مقابلة ← مقبول / مرفوض) or keeps notes on it. */
    async updateApplication(id: string, input: unknown, ctx: ActorContext) {
      manage(ctx);
      const data = parse(applicationUpdateSchema, input);
      await inTransaction(db, async (tx) => {
        const before = await tx.jobApplication.findUnique({ where: { id } });
        if (!before) throw new NotFoundError('job_application', id);
        await tx.jobApplication.update({
          where: { id },
          data: {
            ...(data.status ? { status: data.status } : {}),
            ...(data.notes !== undefined ? { notes: data.notes || null } : {}),
          },
        });
        if (data.status && data.status !== before.status) {
          await writeAudit(tx, {
            actorId: ctx.userId,
            action: 'hiring.application.status',
            entityType: 'job_application',
            entityId: id,
            before: { status: before.status },
            after: { status: data.status },
          });
        }
      });
      return oneApplication(id);
    },

    async cvUrl(id: string, ctx: ActorContext): Promise<string> {
      manage(ctx);
      const row = await db.jobApplication.findUnique({ where: { id }, select: { cvKey: true } });
      if (!row?.cvKey) throw new NotFoundError('job_application_cv', id);
      if (!deps.storage) throw new PhotosDisabledError();
      return deps.storage.signedUrl(row.cvKey, LINK_SECONDS);
    },

    /** A short-lived link to one of an application's photos; the bucket itself is private. */
    async photoUrl(applicationId: string, photoId: string, ctx: ActorContext): Promise<string> {
      manage(ctx);
      const row = await db.jobApplicationPhoto.findFirst({
        where: { id: photoId, applicationId },
        select: { key: true },
      });
      if (!row) throw new NotFoundError('job_application_photo', photoId);
      if (!deps.storage) throw new PhotosDisabledError();
      return deps.storage.signedUrl(row.key, LINK_SECONDS);
    },

    /** For the badge on the home page: applications nobody has looked at yet. */
    async newCount(ctx: ActorContext): Promise<number> {
      manage(ctx);
      return db.jobApplication.count({ where: { status: 'NEW' } });
    },
  };
}

/** A taken address is said plainly, not as a database error. */
function slugTaken(slug: string | null) {
  return (error: unknown): never => {
    if (slug && isUniqueViolation(error)) throw new JobSlugTakenError(slug);
    throw error;
  };
}

export type HiringService = ReturnType<typeof createHiringService>;
