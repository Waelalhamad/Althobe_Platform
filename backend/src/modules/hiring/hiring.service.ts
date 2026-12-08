import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db } from '../../shared/db.js';
import { NotFoundError } from '../../shared/errors.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import type { PhotoStorage } from '../../shared/storage.js';
import { parse } from '../../shared/validation.js';
import { PhotosDisabledError, sniffImage } from '../catalogue/photo.service.js';
import { CvTooLargeError, InvalidCvError, JobNotOpenError } from './hiring.errors.js';
import {
  applicationInputSchema,
  applicationsQuerySchema,
  applicationUpdateSchema,
  jobInputSchema,
  jobStatusSchema,
  MAX_CV_BYTES,
  type ApplicationStatus,
  type JobStatus,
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
  job: { id: string; title: string };
  fullName: string;
  gender: string;
  age: number;
  city: string;
  phone: string;
  whatsapp: string | null;
  email: string | null;
  education: string;
  experienceYears: number;
  experience: string | null;
  skills: string | null;
  currentlyWorking: boolean;
  expectedSalary: string | null;
  availableFrom: string | null;
  message: string | null;
  hasCv: boolean;
  cvType: string | null;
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
type ApplicationRow = Prisma.JobApplicationGetPayload<{
  include: { job: { select: { id: true; title: true } } };
}>;

function toPublicJob(j: JobRow | Prisma.JobPostingGetPayload<object>): PublicJobView {
  return {
    id: j.id,
    title: j.title,
    place: j.place,
    workType: j.workType as WorkType,
    description: j.description,
    requirements: j.requirements,
    publishedAt: j.publishedAt,
  };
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
    job: a.job,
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
  const withJob = { job: { select: { id: true, title: true } } } as const;

  async function oneJob(id: string): Promise<JobView> {
    const row = await db.jobPosting.findUnique({ where: { id }, include: jobInclude });
    if (!row) throw new NotFoundError('job', id);
    return toJob(row);
  }

  async function oneApplication(id: string): Promise<ApplicationView> {
    const row = await db.jobApplication.findUnique({ where: { id }, include: withJob });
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

    async openJob(id: string): Promise<PublicJobView> {
      const row = await db.jobPosting.findUnique({ where: { id } });
      if (row?.status !== 'OPEN') throw new NotFoundError('job', id);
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

      const id = randomUUID();
      let cv: { key: string; type: CvType } | null = null;
      if (data.cv) {
        if (!deps.storage) throw new PhotosDisabledError();
        const bytes = Buffer.from(data.cv, 'base64');
        const type = sniffCv(bytes);
        if (!type) throw new InvalidCvError();
        if (bytes.length > MAX_CV_BYTES) throw new CvTooLargeError(bytes.length, MAX_CV_BYTES);
        // The key is made here, from ids — never from anything the applicant sent.
        cv = { key: `hiring/${id}/${randomUUID()}.${EXTENSION[type]}`, type };
        await deps.storage.put(cv.key, bytes, type);
      }
      try {
        // The CV bytes and the bot trap are not stored.
        const fields = { ...data, cv: undefined, website: undefined };
        const row = await db.jobApplication.create({
          data: {
            ...fields,
            id,
            jobId,
            cvKey: cv?.key ?? null,
            cvType: cv?.type ?? null,
            ip: meta.ip ?? null,
          },
          select: { number: true },
        });
        return row;
      } catch (error) {
        if (cv) await deps.storage?.delete([cv.key]).catch(() => undefined);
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
        const row = await tx.jobPosting.create({ data: { ...data, createdById: ctx.userId } });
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
        await tx.jobPosting.update({ where: { id }, data });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'hiring.job.update',
          entityType: 'job_posting',
          entityId: id,
          before: { title: before.title, place: before.place },
          after: { title: data.title, place: data.place },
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
      const rows = await db.jobApplication.findMany({
        where: {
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
        include: withJob,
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

    /** For the badge on the home page: applications nobody has looked at yet. */
    async newCount(ctx: ActorContext): Promise<number> {
      manage(ctx);
      return db.jobApplication.count({ where: { status: 'NEW' } });
    },
  };
}

export type HiringService = ReturnType<typeof createHiringService>;
