import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../shared/permissions.js';
import {
  actorWith,
  createTestContext,
  stock,
  USD,
  write,
  type World,
} from '../../../test/helpers.js';
import type { SaleInput } from '../retail/retail.schema.js';

// ADR-021: members and points at the store's till, on the Neon test database (docs/testing.md).
// Rules as installed: 1 point per dollar paid, a point worth 5 cents, at least 20 to spend.

const t = createTestContext();
const pos = t.services.retail;
const loyalty = t.services.loyalty;
let w: World;

/** 1,220.00 ل.س a piece: 10.00 $ at 122 ل.س per dollar. */
const PRICE = '122000';

beforeEach(async () => {
  w = await t.reset();
  await t.services.accounting.installChart();
  await t.services.rates.setRate({ currency: 'SYP', rate: '122' }, w.owner);
  await stock(t.services, w, w.x, w.wh1, 10, USD(4));
  await t.services.inventory.transferStock(
    { variantId: w.x.id, fromLocationId: w.wh1.id, toLocationId: w.store.id, quantity: 8 },
    write(w.owner),
  );
  await t.services.catalogue.setPrices({ variantIds: [w.x.id], retailSyp: PRICE }, w.owner);
});
afterAll(async () => t.close());

/** A store clerk: sells and registers members, nothing else. */
const clerk = () =>
  actorWith(w.owner, [
    PERMISSIONS.retail.sell,
    PERMISSIONS.inventory.view,
    PERMISSIONS.members.manage,
  ]);

const openShift = async () =>
  pos.openShift({ locationId: w.store.id, opening: { SYP: 1_000_000n } }, w.owner);

const newMember = async (phone = '0987 070 365') =>
  loyalty.createMember({ nameAr: 'عبد الرحمن الشامي', nameEn: 'Abdulrahman', phone }, clerk());

/** `pieces` of X (10.00 $ each) paid in SYP, to a member spending `spend` points. */
const sale = (
  shiftId: string,
  memberId: string,
  pieces: number,
  spend = 0,
  pay = BigInt(pieces) * 122_000n,
): SaleInput => ({
  shiftId,
  lines: [{ variantId: w.x.id, quantity: pieces }],
  payments: [{ currency: 'SYP', amount: pay }],
  member: { memberId, spend },
});

const pointsOf = async (id: string) => (await loyalty.getMember(id, w.owner)).points;

/** The closing balance of an account, USD cents (debit positive). */
const balance = async (code: string) =>
  (await t.services.accounting.trialBalance({}, w.owner)).rows.find((r) => r.account.code === code)
    ?.closing ?? 0n;

describe('members (ADR-021)', () => {
  it('registers a member with a card number, finds them by card, phone or name', async () => {
    const m = await newMember();
    expect(m).toMatchObject({ code: 'KSH-000001', phone: '0987070365', points: 0 });
    const second = await newMember('0944 111 222');
    expect(second.code).toBe('KSH-000002');

    expect((await loyalty.findByCard('KSH-000001', clerk())).id).toBe(m.id);
    // A scanner on an Arabic keyboard layout types other letters for K-S-H.
    expect((await loyalty.findByCard('نسا-000001', clerk())).id).toBe(m.id);
    expect((await loyalty.listMembers({ q: '070365' }, clerk())).map((x) => x.id)).toEqual([m.id]);
    expect((await loyalty.listMembers({ q: 'الشامي' }, clerk())).length).toBe(2);
    await expect(loyalty.findByCard('KSH-000099', clerk())).rejects.toMatchObject({
      code: 'MEMBER_NOT_FOUND',
    });
  });

  it('refuses a phone already used, a missing name, and someone who may not register members', async () => {
    await newMember();
    await expect(newMember('+0987-070-365')).rejects.toMatchObject({ code: 'MEMBER_PHONE_TAKEN' });
    await expect(
      loyalty.createMember({ nameAr: '  ', phone: '0999 000 111' }, clerk()),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const keeper = actorWith(w.owner, [PERMISSIONS.inventory.view]);
    await expect(
      loyalty.createMember({ nameAr: 'زبون', phone: '0999 000 111' }, keeper),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(loyalty.listMembers({}, keeper)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });
});

describe('points at the till (ADR-021)', () => {
  it('earns on what is paid and spends as part of a payment; the receipt shows both', async () => {
    const m = await newMember();
    const shift = await openShift();
    // 2 pieces = 20.00 $ → 20 points.
    const first = await pos.sell(sale(shift.id, m.id, 2), write(clerk()));
    expect(first).toMatchObject({ pointsEarned: 20, pointsSpent: 0, member: { points: 20 } });

    // 20 points = 1.00 $ = 122.00 ل.س off one piece; the 9.00 $ paid earn 9 points.
    const second = await pos.sell(sale(shift.id, m.id, 1, 20, 109_800n), write(clerk()));
    expect(second).toMatchObject({
      total: 122_000n,
      pointsSpent: 20,
      pointsSyp: 12_200n,
      pointsEarned: 9,
      change: 0n,
      member: { code: 'KSH-000001', points: 9 },
    });
    expect(await pointsOf(m.id)).toBe(9);
  });

  it('refuses too many points, too few to spend, points worth the whole bill, a stopped member, and points turned off', async () => {
    const m = await newMember();
    const shift = await openShift();
    await pos.sell(sale(shift.id, m.id, 3), write(clerk())); // 30 points
    await expect(pos.sell(sale(shift.id, m.id, 1, 31), write(clerk()))).rejects.toMatchObject({
      code: 'NOT_ENOUGH_POINTS',
      details: { wanted: 31, balance: 30 },
    });
    await expect(pos.sell(sale(shift.id, m.id, 1, 19), write(clerk()))).rejects.toMatchObject({
      code: 'POINTS_BELOW_MINIMUM',
    });
    // A point worth 10.00 $: 20 points would pay more than the piece.
    await loyalty.updateSettings(
      { enabled: true, pointsPerUsd: 1, pointValueCents: 1000, minRedeem: 20 },
      w.owner,
    );
    await expect(pos.sell(sale(shift.id, m.id, 1, 20), write(clerk()))).rejects.toMatchObject({
      code: 'POINTS_OVER_TOTAL',
    });
    await loyalty.updateSettings(
      { enabled: false, pointsPerUsd: 1, pointValueCents: 5, minRedeem: 20 },
      w.owner,
    );
    await expect(pos.sell(sale(shift.id, m.id, 1, 20), write(clerk()))).rejects.toMatchObject({
      code: 'POINTS_DISABLED',
    });
    // Turned off: a member still buys, and earns nothing.
    expect((await pos.sell(sale(shift.id, m.id, 1), write(clerk()))).pointsEarned).toBe(0);

    await loyalty.updateMember(m.id, { isActive: false }, clerk());
    await expect(pos.sell(sale(shift.id, m.id, 1), write(clerk()))).rejects.toMatchObject({
      code: 'MEMBER_STOPPED',
    });
    // A cashier may not change the rules.
    await expect(
      loyalty.updateSettings(
        { enabled: true, pointsPerUsd: 1, pointValueCents: 5, minRedeem: 20 },
        clerk(),
      ),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('a sale that fails leaves the points untouched; two tills cannot spend the same points', async () => {
    const m = await newMember();
    const shift = await openShift();
    await pos.sell(sale(shift.id, m.id, 2), write(clerk())); // 20 points
    // Too little cash: nothing is written, points included.
    await expect(pos.sell(sale(shift.id, m.id, 1, 20, 100n), write(clerk()))).rejects.toMatchObject(
      { code: 'PAYMENT_TOO_LOW' },
    );
    expect(await pointsOf(m.id)).toBe(20);

    const results = await Promise.allSettled([
      pos.sell(sale(shift.id, m.id, 1, 20, 109_800n), write(clerk())),
      pos.sell(sale(shift.id, m.id, 1, 20, 109_800n), write(clerk())),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ code: 'NOT_ENOUGH_POINTS' });
    expect(await pointsOf(m.id)).toBe(9);
  });

  it('a refund gives the spent points back as points and takes the earned ones back', async () => {
    const m = await newMember();
    const shift = await openShift();
    await pos.sell(sale(shift.id, m.id, 2), write(clerk())); // 20 points
    const paid = await pos.sell(sale(shift.id, m.id, 2, 20, 231_800n), write(clerk()));
    // 2 pieces (24,400.00) less 20 points (1,220.00): 19.00 $ paid → 19 points.
    expect(paid).toMatchObject({ pointsSpent: 20, pointsEarned: 19 });
    expect(await pointsOf(m.id)).toBe(19);

    // One piece of two back: half the spent points return, half the earned ones go.
    const half = await pos.refund(
      paid.id,
      { shiftId: shift.id, lines: [{ lineNo: 1, quantity: 1 }], reason: 'مقاس' },
      write(w.owner),
    );
    expect(half).toMatchObject({
      kind: 'REFUND',
      pointsSpent: 10,
      pointsSyp: 6_100n,
      pointsEarned: 9,
      payments: [{ currency: 'SYP', amount: -115_900n }],
    });
    expect(await pointsOf(m.id)).toBe(19 + 10 - 9);

    const rest = await pos.refund(
      paid.id,
      { shiftId: shift.id, lines: [{ lineNo: 1, quantity: 1 }], reason: 'مقاس' },
      write(w.owner),
    );
    expect(rest).toMatchObject({ pointsSpent: 10, pointsEarned: 10 });
    // Back to the 20 from the first sale, exactly.
    expect(await pointsOf(m.id)).toBe(20);
  });
});

describe('points in the books (ADR-021)', () => {
  it('the shift posts what the points cost and what they paid; 2105 is points × value', async () => {
    const m = await newMember();
    const shift = await openShift();
    await pos.sell(sale(shift.id, m.id, 2), write(clerk())); // +20
    await pos.sell(sale(shift.id, m.id, 1, 20, 109_800n), write(clerk())); // −20, +9
    await pos.closeShift(shift.id, { counted: { SYP: 1_000_000n + 244_000n + 109_800n } }, w.owner);

    // Earned 29 points × 5 ¢; spent 20 × 5 ¢: the store owes 9 × 5 ¢.
    expect(await balance('5216')).toBe(145n);
    expect(await balance('2105')).toBe(-45n);
    // The sales are at full price: 30.00 $, though 1.00 $ was paid with points.
    expect(await balance('4101')).toBe(-3_000n);
    expect((await t.services.accounting.checkBooks(w.owner)).ok).toBe(true);
  });

  it('a new point value revalues the points held, and a hand adjustment posts at once', async () => {
    const m = await newMember();
    const shift = await openShift();
    await pos.sell(sale(shift.id, m.id, 2), write(clerk())); // 20 points
    await pos.closeShift(shift.id, { counted: { SYP: 1_244_000n } }, w.owner);
    expect(await balance('2105')).toBe(-100n);

    await loyalty.updateSettings(
      { enabled: true, pointsPerUsd: 1, pointValueCents: 10, minRedeem: 20 },
      w.owner,
    );
    expect(await balance('2105')).toBe(-200n);

    await expect(
      loyalty.adjustPoints(m.id, { points: 50, reason: 'هدية افتتاح' }, clerk()),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const after = await loyalty.adjustPoints(m.id, { points: 50, reason: 'هدية افتتاح' }, w.owner);
    expect(after).toMatchObject({ points: 70, pointsValue: 700n });
    expect(await balance('2105')).toBe(-700n);
    expect(await balance('5216')).toBe(700n);
  });
});

describe('the card photo (ADR-021, phase 2)', () => {
  /** A 1×1 PNG. */
  const PNG =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  it('keeps one photo per member, served as bytes; refuses what is not an image or not allowed', async () => {
    const m = await newMember();
    expect(m.hasPhoto).toBe(false);
    const withPhoto = await loyalty.uploadPhoto(m.id, { image: PNG }, clerk());
    expect(withPhoto.hasPhoto).toBe(true);
    const photo = await loyalty.photo(m.id, clerk());
    expect(photo.type).toBe('image/png');
    expect(photo.body.equals(Buffer.from(PNG, 'base64'))).toBe(true);

    // A new photo replaces the old one in storage.
    await loyalty.uploadPhoto(m.id, { image: PNG }, clerk());
    expect(
      [...t.storage.objects.keys()].filter((k) => k.startsWith(`members/${m.id}/`)),
    ).toHaveLength(1);

    await expect(
      loyalty.uploadPhoto(m.id, { image: Buffer.from('not an image').toString('base64') }, clerk()),
    ).rejects.toMatchObject({ code: 'INVALID_IMAGE' });
    const keeper = actorWith(w.owner, [PERMISSIONS.inventory.view]);
    await expect(loyalty.uploadPhoto(m.id, { image: PNG }, keeper)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });
});

describe('expiry and birthdays (ADR-021, phase 3)', () => {
  const rules = { enabled: true, pointsPerUsd: 1, pointValueCents: 5, minRedeem: 20 };
  const later = (months: number) => {
    const d = new Date();
    d.setUTCMonth(d.getUTCMonth() + months);
    return d;
  };

  it('points expire a year after they were earned, first in first out, once', async () => {
    await loyalty.updateSettings({ ...rules, expiryMonths: 12, birthdayPoints: 0 }, w.owner);
    const m = await newMember();
    const shift = await openShift();
    await pos.sell(sale(shift.id, m.id, 2), write(clerk())); // +20
    await pos.sell(sale(shift.id, m.id, 1, 20, 109_800n), write(clerk())); // −20, +9
    await pos.closeShift(shift.id, { counted: { SYP: 1_000_000n + 244_000n + 109_800n } }, w.owner);
    expect(await balance('2105')).toBe(-45n);

    // Today nothing is old enough.
    expect((await loyalty.runDaily()).expired.points).toBe(0);
    // In 13 months: 29 earned, 20 spent → the 9 left expire, and the debt goes with them.
    expect((await loyalty.runDaily(later(13))).expired).toEqual({ members: 1, points: 9 });
    expect(await pointsOf(m.id)).toBe(0);
    expect(await balance('2105')).toBe(0n);
    expect((await loyalty.runDaily(later(13))).expired.points).toBe(0);
    const detail = await loyalty.getMember(m.id, w.owner);
    expect(detail.entries[0]).toMatchObject({ kind: 'EXPIRE', points: -9 });
    expect((await t.services.accounting.checkBooks(w.owner)).ok).toBe(true);
  });

  it('shows what expires within 30 days, and never expires when turned off', async () => {
    const m = await newMember();
    // 40 points from 340 days ago (inserted directly: entries cannot be back-dated through the
    // service) and 10 from today. With a 12-month period the old 40 go within 30 days.
    const owner = await t.db.user.findFirstOrThrow({ select: { id: true } });
    await t.db.$executeRaw`
      INSERT INTO "loyalty_entries" ("id", "kind", "member_id", "points", "value_base", "note", "created_by", "created_at")
      VALUES (gen_random_uuid(), 'ADJUST', ${m.id}::uuid, 40, 200, 'قديم', ${owner.id}::uuid, now() - interval '340 days')`;
    await loyalty.adjustPoints(m.id, { points: 10, reason: 'جديد' }, w.owner);
    await loyalty.updateSettings({ ...rules, expiryMonths: 12, birthdayPoints: 0 }, w.owner);
    expect((await loyalty.getMember(m.id, w.owner)).expiringSoon).toBe(40);
    expect((await loyalty.runDaily()).expired.points).toBe(0);

    await loyalty.updateSettings({ ...rules, expiryMonths: 0, birthdayPoints: 0 }, w.owner);
    expect((await loyalty.runDaily(later(60))).expired.points).toBe(0);
    expect((await loyalty.getMember(m.id, w.owner)).expiringSoon).toBe(0);
    expect(await pointsOf(m.id)).toBe(50);
  });

  it('gives birthday points once a year, in the birthday month, to active members only', async () => {
    await loyalty.updateSettings({ ...rules, expiryMonths: 12, birthdayPoints: 100 }, w.owner);
    const now = new Date();
    const thisMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus' })
      .format(now)
      .slice(5, 7);
    const otherMonth = thisMonth === '06' ? '07' : '06';
    const born = await loyalty.createMember(
      { nameAr: 'صاحب العيد', phone: '0933 000 001', birthDate: `1990-${thisMonth}-15` },
      clerk(),
    );
    await loyalty.createMember(
      { nameAr: 'مو شهره', phone: '0933 000 002', birthDate: `1990-${otherMonth}-15` },
      clerk(),
    );
    const stopped = await loyalty.createMember(
      { nameAr: 'موقوف', phone: '0933 000 003', birthDate: `1990-${thisMonth}-01` },
      clerk(),
    );
    await loyalty.updateMember(stopped.id, { isActive: false }, clerk());

    expect((await loyalty.runDaily(now)).birthdays).toEqual({ members: 1, points: 100 });
    expect(await pointsOf(born.id)).toBe(100);
    // Again the same month: nothing more.
    expect((await loyalty.runDaily(now)).birthdays.points).toBe(0);
    expect(await balance('2105')).toBe(-500n);
    expect(await balance('5216')).toBe(500n);
  });
});
