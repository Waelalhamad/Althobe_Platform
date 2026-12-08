import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type World } from '../../test/helpers.js';
import { buildServer } from './server.js';

// The كشخة careers page over HTTP (ADR-023): public routes with no session, and the page served
// under /jobs/ here and at / on its own domain. Staff actions go through the service directly.

const t = createTestContext();
let app: FastifyInstance;
let w: World;

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'althobe-static-'));
  const warehouse = join(root, 'warehouse');
  const careers = join(root, 'careers');
  mkdirSync(warehouse);
  mkdirSync(careers);
  writeFileSync(join(warehouse, 'index.html'), '<html>warehouse</html>');
  writeFileSync(join(careers, 'index.html'), '<html>careers</html>');
  app = await buildServer({
    services: t.services,
    secureCookies: false,
    staticDir: warehouse,
    careersDir: careers,
    careersHosts: ['jobs.example.com'],
  });
});
beforeEach(async () => {
  w = await t.reset();
});
afterAll(async () => {
  await app.close();
  await t.close();
});

const applicant = {
  fullName: 'ليلى',
  gender: 'FEMALE',
  age: 22,
  city: 'حلب',
  phone: '0944555666',
  education: 'UNIVERSITY',
  experienceYears: 0,
  currentlyWorking: false,
};

describe('careers over HTTP', () => {
  it('lists open jobs and takes an application with no session', async () => {
    const draft = await t.services.hiring.createJob(
      { title: 'كاشير', place: 'دمشق', workType: 'PART_TIME', description: 'على الصندوق' },
      w.owner,
    );
    expect((await app.inject({ url: '/api/v1/careers/jobs' })).json()).toEqual({ data: [] });
    await t.services.hiring.setJobStatus(draft.id, { status: 'OPEN' }, w.owner);

    const list = await app.inject({ url: '/api/v1/careers/jobs' });
    expect(list.json<{ data: { title: string }[] }>().data.map((j) => j.title)).toEqual(['كاشير']);

    const applied = await app.inject({
      method: 'POST',
      url: `/api/v1/careers/jobs/${draft.id}/apply`,
      payload: applicant,
    });
    expect(applied.statusCode).toBe(200);
    expect(applied.json<{ data: { number: number } }>().data.number).toBeGreaterThan(0);

    // The staff side still needs a session.
    expect((await app.inject({ url: '/api/v1/hiring/applications' })).statusCode).toBe(401);
  });

  it('a closed job answers 409 JOB_NOT_OPEN', async () => {
    const draft = await t.services.hiring.createJob(
      { title: 'كاشير', place: 'دمشق', workType: 'PART_TIME', description: 'على الصندوق' },
      w.owner,
    );
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/careers/jobs/${draft.id}/apply`,
      payload: applicant,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'JOB_NOT_OPEN' } });
  });

  it('serves the careers page under /jobs/, and at / on its own domain', async () => {
    const page = async (url: string, host?: string) =>
      (await app.inject({ url, headers: host ? { host } : {} })).body;
    expect(await page('/')).toContain('warehouse');
    expect(await page('/jobs/')).toContain('careers');
    expect(await page('/jobs/0190a0b0-0000-7000-8000-000000000000')).toContain('careers');
    expect(await page('/', 'jobs.example.com')).toContain('careers');
    expect(await page('/0190a0b0-0000-7000-8000-000000000000', 'jobs.example.com')).toContain(
      'careers',
    );
    // The API is the same on either domain.
    const api = await app.inject({
      url: '/api/v1/careers/jobs',
      headers: { host: 'jobs.example.com' },
    });
    expect(api.json()).toEqual({ data: [] });
  });
});
