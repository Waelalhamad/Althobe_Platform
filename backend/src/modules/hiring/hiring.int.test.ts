import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, withoutPermission, type World } from '../../../test/helpers.js';

// Hiring for كشخة (ADR-023): jobs published to the careers page, applications from anyone, read
// only with hiring.manage. Neon test database; the CV goes to in-memory storage.

const t = createTestContext();
const hiring = t.services.hiring;
let w: World;

beforeEach(async () => {
  w = await t.reset();
});
afterAll(async () => t.close());

const job = {
  title: 'بائع في المتجر',
  place: 'دمشق — متجر كشخة',
  workType: 'FULL_TIME',
  description: 'استقبال الزبائن وترتيب المعرض.',
  requirements: '',
};

const applicant = {
  fullName: 'أحمد محمد',
  gender: 'MALE',
  age: 24,
  city: 'دمشق',
  phone: '+963 944 123 456',
  whatsapp: '',
  email: '',
  education: 'SECONDARY',
  experienceYears: 2,
  experience: 'بائع ألبسة رجالية سنتين',
  skills: '',
  currentlyWorking: false,
  expectedSalary: '',
  availableFrom: 'فوراً',
  message: '',
};

const PDF = Buffer.from('%PDF-1.4\n% a tiny test file\n').toString('base64');

async function openJob() {
  const draft = await hiring.createJob(job, w.owner);
  return hiring.setJobStatus(draft.id, { status: 'OPEN' }, w.owner);
}

describe('jobs', () => {
  it('a new job is a draft nobody sees; publishing shows it, closing hides it', async () => {
    const draft = await hiring.createJob(job, w.owner);
    expect(draft).toMatchObject({ status: 'DRAFT', publishedAt: null, requirements: null });
    expect(await hiring.openJobs()).toEqual([]);
    await expect(hiring.openJob(draft.id)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });

    const open = await hiring.setJobStatus(draft.id, { status: 'OPEN' }, w.owner);
    expect(open.publishedAt).not.toBeNull();
    const shown = await hiring.openJobs();
    expect(shown.map((j) => j.title)).toEqual(['بائع في المتجر']);
    // Nothing internal reaches the public page.
    expect(shown[0]).not.toHaveProperty('status');
    expect(shown[0]).not.toHaveProperty('counts');

    await hiring.setJobStatus(draft.id, { status: 'CLOSED' }, w.owner);
    expect(await hiring.openJobs()).toEqual([]);
    await expect(hiring.apply(draft.id, applicant, {})).rejects.toMatchObject({
      code: 'JOB_NOT_OPEN',
    });
  });

  it('refuses an empty title', async () => {
    await expect(hiring.createJob({ ...job, title: ' ' }, w.owner)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('needs hiring.manage to write or read jobs', async () => {
    const outsider = withoutPermission(w.owner, 'hiring.manage');
    await expect(hiring.createJob(job, outsider)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(hiring.listJobs(outsider)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});

describe('applications', () => {
  it('anyone applies without an account, with or without a CV; the owner reads them', async () => {
    const open = await openJob();
    const first = await hiring.apply(open.id, applicant, { ip: '10.0.0.1' });
    const second = await hiring.apply(
      open.id,
      { ...applicant, fullName: 'سامر', phone: '0933000111', cv: PDF },
      {},
    );
    expect(second.number).toBe(first.number + 1);

    const list = await hiring.listApplications({ jobId: open.id }, w.owner);
    expect(list.map((a) => [a.fullName, a.status, a.hasCv])).toEqual([
      ['سامر', 'NEW', true],
      ['أحمد محمد', 'NEW', false],
    ]);
    expect(list[1]).toMatchObject({ whatsapp: null, email: null, availableFrom: 'فوراً' });
    expect(await hiring.newCount(w.owner)).toBe(2);
    expect((await hiring.getJob(open.id, w.owner)).counts).toMatchObject({ total: 2, NEW: 2 });

    // The CV is in the private bucket under hiring/, reached by a short-lived link.
    const key = [...t.storage.objects.keys()][0]!;
    expect(key).toMatch(/^hiring\/.+\.pdf$/);
    expect(await hiring.cvUrl(list[0]!.id, w.owner)).toBe(`memory://${key}`);
    await expect(hiring.cvUrl(list[1]!.id, w.owner)).rejects.toMatchObject({
      code: 'JOB_APPLICATION_CV_NOT_FOUND',
    });
  });

  it('the same phone for the same job within a week keeps its first number', async () => {
    const open = await openJob();
    const first = await hiring.apply(open.id, applicant, {});
    const again = await hiring.apply(open.id, { ...applicant, fullName: 'أحمد م.' }, {});
    expect(again.number).toBe(first.number);
    expect(await t.db.jobApplication.count()).toBe(1);
  });

  it('refuses missing details, a bad phone, and a CV that is not a PDF or image', async () => {
    const open = await openJob();
    const bad = [
      { ...applicant, fullName: '' },
      { ...applicant, phone: 'abc' },
      { ...applicant, age: 9 },
      { ...applicant, gender: undefined },
    ];
    for (const input of bad) {
      await expect(hiring.apply(open.id, input, {})).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    }
    const text = Buffer.from('just some text').toString('base64');
    await expect(hiring.apply(open.id, { ...applicant, cv: text }, {})).rejects.toMatchObject({
      code: 'INVALID_CV',
    });
    expect(await t.db.jobApplication.count()).toBe(0);
    expect(t.storage.objects.size).toBe(0);
  });

  it('a bot filling the hidden field is told yes and nothing is kept', async () => {
    const open = await openJob();
    expect(await hiring.apply(open.id, { ...applicant, website: 'x.com' }, {})).toEqual({
      number: 0,
    });
    expect(await t.db.jobApplication.count()).toBe(0);
  });

  it('moves along with notes; each status change is audited', async () => {
    const open = await openJob();
    await hiring.apply(open.id, applicant, {});
    const [a] = await hiring.listApplications({}, w.owner);
    const moved = await hiring.updateApplication(
      a!.id,
      { status: 'INTERVIEW', notes: 'مقابلة الأحد ١١ الصبح' },
      w.owner,
    );
    expect(moved).toMatchObject({ status: 'INTERVIEW', notes: 'مقابلة الأحد ١١ الصبح' });
    expect(await hiring.newCount(w.owner)).toBe(0);
    expect(await hiring.listApplications({ status: 'INTERVIEW' }, w.owner)).toHaveLength(1);
    expect(await hiring.listApplications({ q: '944' }, w.owner)).toHaveLength(1);
    expect(await hiring.listApplications({ q: `#${a!.number}` }, w.owner)).toHaveLength(1);
    expect(
      await t.db.auditLog.count({
        where: { action: 'hiring.application.status', entityId: a!.id },
      }),
    ).toBe(1);
  });

  it('applications are personal data: no hiring.manage, no reading', async () => {
    const open = await openJob();
    await hiring.apply(open.id, applicant, {});
    const [a] = await hiring.listApplications({}, w.owner);
    const outsider = withoutPermission(w.owner, 'hiring.manage');
    await expect(hiring.listApplications({}, outsider)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(hiring.getApplication(a!.id, outsider)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(hiring.cvUrl(a!.id, outsider)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });
});
