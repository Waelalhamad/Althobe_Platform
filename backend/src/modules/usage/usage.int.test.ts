import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, withoutPermission, type World } from '../../../test/helpers.js';
import { ALL_PERMISSIONS } from '../../shared/permissions.js';
import { PermissionDeniedError, ValidationError } from '../../shared/errors.js';
import { permissionsFor } from '../auth/roles.js';
import { addWeeks, weekOf } from './usage-summary.js';

// ADR-031: what the app reports of its own use, by week. Neon test database.

const t = createTestContext();
const usage = t.services.usage;
let w: World;
const EDGE = 'Mozilla/5.0 (Windows NT 10.0) Chrome/159.0 Safari/537.36 Edg/159.0';
const DAY = 86_400_000;

beforeEach(async () => {
  w = await t.reset();
});
afterAll(async () => t.close());

const page = (p: string, agoMs = 0) => ({ kind: 'PAGE' as const, page: p, agoMs });

describe('recording', () => {
  it('counts pages, active time, errors, prints and empty searches of the week', async () => {
    const till = randomUUID();
    await usage.record(
      {
        deviceId: till,
        events: [
          page('/pos'),
          page('/pos'),
          { kind: 'TIME', page: '/pos', durationMs: 180_000, agoMs: 0 },
          {
            kind: 'ERROR',
            page: '/pos',
            code: 'NO_RETAIL_PRICE',
            action: 'POST /pos/sales',
            agoMs: 0,
          },
          { kind: 'PRINT', page: '/pos', code: 'OFFLINE', agoMs: 0 },
          { kind: 'NO_RESULT', page: '/pos', agoMs: 0 },
        ],
      },
      w.owner,
      EDGE,
    );
    await usage.record(
      { deviceId: randomUUID(), events: [page('/products/$productId')] },
      w.approver,
      EDGE,
    );

    const { current, previous } = await usage.report({}, w.owner);
    expect(current).toMatchObject({
      recorded: true,
      views: 3,
      minutes: 3,
      errors: [{ code: 'NO_RETAIL_PRICE', page: '/pos', action: 'POST /pos/sales', count: 1 }],
      prints: [{ code: 'OFFLINE', count: 1 }],
      noResults: [{ page: '/pos', count: 1 }],
    });
    expect(current.pages[0]).toEqual({ page: '/pos', views: 2, minutes: 3, devices: 1 });
    expect(current.people.map((p) => [p.name, p.views, p.devices])).toEqual([
      ['المالك', 2, 1],
      ['المدقق', 1, 1],
    ]);
    expect(current.devices).toHaveLength(2);
    expect(current.devices[0]!.device).toBe('Edge · Windows');
    expect(previous.recorded).toBe(false);
  });

  it('refuses anything a person could have typed: ids, names, a query, free text', async () => {
    const send = async (event: object) =>
      usage.record(
        { deviceId: randomUUID(), events: [{ kind: 'PAGE', agoMs: 0, ...event }] },
        w.owner,
      );
    for (const event of [
      { page: '/products/123' },
      { page: '/members?q=0933' },
      { page: '/أحمد' },
      { page: '/pos', code: 'كلمة' },
      { page: '/pos', action: 'GET /variants?q=ثوب' },
    ]) {
      await expect(send(event)).rejects.toBeInstanceOf(ValidationError);
    }
    expect(await t.db.usageEvent.count()).toBe(0);
  });
});

describe('stock work in the report', () => {
  it('tells finished, cancelled and left sessions apart, and quantities typed by hand', async () => {
    const s = t.services.scanSessions;
    const open = async () =>
      s.openSession({ kind: 'TRANSFER', locationId: w.wh1.id, toLocationId: w.wh2.id }, w.owner);
    const [left, cancelled] = [await open(), await open()];
    await open(); // opened just now: still being worked on
    await s.cancelSession({ sessionId: cancelled.id }, w.owner);
    // Left two days ago, inside the week asked for.
    const old = new Date(Date.now() - 2 * DAY);
    await t.db.scanSession.update({ where: { id: left.id }, data: { createdAt: old } });

    const typed = await open();
    await s.scan({ sessionId: typed.id, barcode: w.x.barcode, scanId: randomUUID() }, w.owner);
    await s.setLineQuantity({ sessionId: typed.id, variantId: w.x.id, quantity: 5 }, w.owner);

    const now = await usage.report({}, w.owner);
    const then = await usage.report({ week: weekOf(old) }, w.owner);
    expect(now.current).toMatchObject({ scans: 1, typed: 1 });
    expect(now.current.sessions[0]).toMatchObject({ kind: 'TRANSFER', cancelled: 1, done: 0 });
    expect(then.current.sessions[0]).toMatchObject({ left: 1, leftEmpty: 1 });
  });
});

describe('the daily run', () => {
  it('keeps a finished week, deletes events after 90 days, and does nothing the second time', async () => {
    await usage.record(
      { deviceId: randomUUID(), events: [page('/pos'), page('/finance')] },
      w.owner,
    );
    const week = weekOf(new Date(Date.now() - 100 * DAY));
    await t.db.usageEvent.updateMany({
      where: { page: '/pos' },
      data: { createdAt: new Date(Date.now() - 100 * DAY) },
    });

    const first = await usage.runDaily();
    expect(first.deleted).toBe(1);
    expect(first.weeks).toBeGreaterThan(0);
    expect(await usage.runDaily()).toEqual({ weeks: 0, deleted: 0 });
    expect(await t.db.usageEvent.count()).toBe(1);

    const report = await usage.report({ week }, w.owner);
    expect(report.current).toMatchObject({ week, views: 1, pages: [{ page: '/pos', views: 1 }] });
    expect(report.weeks).toContain(week);
    expect(report.weeks[0]).toBe(weekOf(new Date()));
    expect(report.previous.week).toBe(addWeeks(week, -1));
  });

  it('does not keep the week still running', async () => {
    await usage.record({ deviceId: randomUUID(), events: [page('/pos')] }, w.owner);
    await usage.runDaily();
    expect(await t.db.usageWeek.count()).toBe(0);
  });
});

describe('who reads it', () => {
  it('is the owner alone: a manager and everyone else are refused', async () => {
    await expect(
      usage.report({}, withoutPermission(w.owner, 'admin.usage')),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(ALL_PERMISSIONS).toContain('admin.usage');
    for (const role of [
      'manager',
      'inventory_manager',
      'warehouse_keeper',
      'store_staff',
      'accountant',
    ])
      expect(permissionsFor([role]).has('admin.usage')).toBe(false);
  });
});
