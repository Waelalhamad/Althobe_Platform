import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { permissionsFor } from '../auth/roles.js';
import {
  actorWith,
  createTestContext,
  stock,
  USD,
  write,
  type World,
} from '../../../test/helpers.js';

// ADR-046: what needs the owner, in one list: each check on what really happened in December 2026, and
// how a warning is answered. Neon test database.

const t = createTestContext();
const { alerts, accounting: books, retail: pos } = t.services;
let w: World;

beforeEach(async () => {
  w = await t.reset();
  await books.installChart();
  for (const currency of ['SYP', 'LYD', 'TRY'] as const)
    await t.services.rates.setRate({ currency, rate: '144' }, w.owner);
});
afterAll(async () => t.close());

const account = async (code: string) =>
  (await books.listAccounts(w.owner)).find((a) => a.code === code)!.id;
const find = async (kind: string) => (await alerts.list(w.owner)).find((a) => a.kind === kind);
const receive = async (memo: string, amount = 146_150n) =>
  books.postVoucher(
    {
      kind: 'RECEIPT',
      boxId: await account('110102'),
      counterAccountId: await account('4101'),
      amount,
      memo,
    },
    write(w.owner),
  );
const moveToWallet = async (amount: bigint, memo?: string) =>
  books.postVoucher(
    {
      kind: 'TRANSFER',
      fromBoxId: await account('110102'),
      toBoxId: await account('110108'),
      amount,
      ...(memo ? { memo } : {}),
    },
    write(w.owner),
  );

describe('money noted as Sham Cash on the drawer', () => {
  it('is asked about, until it is moved, reversed, or said to be right', async () => {
    await receive('قبض من زبون');
    expect(await find('WALLET_MONEY_ON_DRAWER')).toBeUndefined();
    const entry = await receive('قبض من زبون — شام كاش');
    const alert = await find('WALLET_MONEY_ON_DRAWER');
    expect(alert).toMatchObject({
      entryId: entry.id,
      currency: 'USD',
      amount: 146_150n,
      hide: 'FOREVER',
      until: null,
    });

    // Another amount moved is not this one; the same amount is.
    await moveToWallet(100n);
    expect(await find('WALLET_MONEY_ON_DRAWER')).toBeDefined();
    await moveToWallet(146_150n);
    expect(await find('WALLET_MONEY_ON_DRAWER')).toBeUndefined();

    // One transfer answers for one: the second of the same amount still stands, until reversed.
    const again = await receive('شام كاش');
    expect(await find('WALLET_MONEY_ON_DRAWER')).toMatchObject({ entryId: again.id });
    await books.reverseEntry(again.id, {}, write(w.owner));
    expect(await find('WALLET_MONEY_ON_DRAWER')).toBeUndefined();

    // Two of one amount: the transfer answers for the one it names, not the older.
    const older = await receive('شام كاش', 700n);
    await receive('سامر — شام كاش', 700n);
    await moveToWallet(700n, 'تصحيح — سامر — شام كاش');
    expect(await find('WALLET_MONEY_ON_DRAWER')).toMatchObject({ entryId: older.id });
    await moveToWallet(700n);

    await receive('شام كاش، انسحبت للدرج');
    const { key } = (await find('WALLET_MONEY_ON_DRAWER'))!;
    await alerts.dismiss({ key }, w.owner);
    expect(await find('WALLET_MONEY_ON_DRAWER')).toBeUndefined();
  });
});

describe('the drawer', () => {
  it('open for days, short at closing, or below zero', async () => {
    const shift = await pos.openShift({ locationId: w.store.id, opening: {} }, w.owner);
    expect(await find('SHIFT_OLD')).toBeUndefined();
    await t.db.posShift.update({
      where: { id: shift.id },
      data: { openedAt: new Date(Date.now() - 3 * 86_400_000) },
    });
    expect(await find('SHIFT_OLD')).toMatchObject({ shiftId: shift.id, days: 3, hide: null });

    await books.postVoucher(
      {
        kind: 'PAYMENT',
        boxId: await account('110102'),
        counterAccountId: await account('5203'),
        amount: 5_000n,
        memo: 'كهرباء',
      },
      write(w.owner),
    );
    expect(await find('BOX_NEGATIVE')).toMatchObject({ currency: 'USD', amount: -5_000n });
    // The opening was 80 $: the drawer holds 30, though the books say −50 until it closes.
    await pos.correctOpening(
      shift.id,
      { opening: { USD: 8_000n }, reason: 'كانوا بالدرج' },
      w.owner,
    );
    expect(await find('BOX_NEGATIVE')).toBeUndefined();

    await pos.closeShift(shift.id, { counted: { USD: 1_000n }, note: 'ناقصين' }, w.owner);
    expect(await find('SHIFT_OLD')).toBeUndefined();
    expect(await find('SHIFT_DIFFERENCE')).toMatchObject({
      shiftId: shift.id,
      cash: [{ currency: 'USD', difference: -2_000n }],
    });
  });
});

describe('the goods', () => {
  it('at a cost of 1 $, forgotten in a scan, or without a price', async () => {
    await stock(t.services, w, w.x, w.store, 4, USD(1));
    await stock(t.services, w, w.y, w.wh1, 4, USD(10));
    expect(await find('COST_UNKNOWN')).toMatchObject({ pieces: 4 });
    expect(await find('UNPRICED')).toMatchObject({ variants: 1 });
    await t.services.catalogue.setPrices({ variantIds: [w.x.id], retailUsd: '2000' }, w.owner);
    expect(await find('UNPRICED')).toBeUndefined();

    const s = await t.services.scanSessions.openSession(
      { kind: 'RECEIVE', locationId: w.wh1.id },
      w.owner,
    );
    await t.services.scanSessions.openSession({ kind: 'RECEIVE', locationId: w.wh1.id }, w.owner);
    await t.services.scanSessions.scan(
      { sessionId: s.id, barcode: w.x.barcode, scanId: randomUUID() },
      w.owner,
    );
    expect(await find('SCANS_LEFT')).toBeUndefined(); // today's work is not forgotten
    await t.db.scanSession.updateMany({
      data: { createdAt: new Date(Date.now() - 2 * 86_400_000) },
    });
    // The empty one is nothing to worry about.
    expect(await find('SCANS_LEFT')).toMatchObject({ sessions: 1, pieces: 1 });
  });
});

describe('answering', () => {
  it('puts off what is wrong for a week, and never what may not wait', async () => {
    await stock(t.services, w, w.x, w.wh1, 4, USD(1));
    await alerts.dismiss({ key: 'cost-unknown' }, w.owner);
    const put = await find('COST_UNKNOWN');
    expect(put!.until!.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    await t.db.alertDismissal.updateMany({ data: { until: new Date(Date.now() - 1_000) } });
    expect((await find('COST_UNKNOWN'))!.until).toBeNull();

    const shift = await pos.openShift({ locationId: w.store.id, opening: {} }, w.owner);
    await t.db.posShift.update({
      where: { id: shift.id },
      data: { openedAt: new Date(Date.now() - 2 * 86_400_000) },
    });
    for (const key of [`shift-old:${shift.id}`, 'nothing'])
      await expect(alerts.dismiss({ key }, w.owner)).rejects.toMatchObject({
        code: 'ALERT_NOT_FOUND',
      });
  });

  it('is for who reads the books, each with what they may see', async () => {
    await expect(
      alerts.list(actorWith(w.owner, [...permissionsFor(['store_staff'])])),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await receive('شام كاش');
    const seen = await alerts.list(actorWith(w.owner, [...permissionsFor(['accountant'])]));
    expect(seen.map((a) => a.kind)).toContain('WALLET_MONEY_ON_DRAWER');
  });
});
