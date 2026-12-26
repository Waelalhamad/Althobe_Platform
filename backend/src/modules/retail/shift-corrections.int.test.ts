import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../shared/permissions.js';
import { permissionsFor } from '../auth/roles.js';
import {
  actorWith,
  createTestContext,
  stock,
  USD,
  write,
  type World,
} from '../../../test/helpers.js';

// ADR-034: a wrong count put right after closing, a wrong opening put right while open, and an opening
// that differs from the last count. Neon test database. At 122 ل.س to the dollar, X sells at 1,220.00.

const t = createTestContext();
const pos = t.services.retail;
let w: World;

beforeEach(async () => {
  w = await t.reset();
  await t.services.accounting.installChart();
  await t.services.rates.setRate({ currency: 'SYP', rate: '122' }, w.owner);
  await stock(t.services, w, w.x, w.wh1, 5, USD(10));
  await t.services.inventory.transferStock(
    { variantId: w.x.id, fromLocationId: w.wh1.id, toLocationId: w.store.id, quantity: 5 },
    write(w.owner),
  );
  await t.services.catalogue.setPrices({ variantIds: [w.x.id], retailSyp: '122000' }, w.owner);
});
afterAll(async () => t.close());

const as = (role: string) => actorWith(w.owner, [...permissionsFor([role])]);
const open = async (opening: Record<string, bigint> = {}, note?: string) =>
  pos.openShift({ locationId: w.store.id, opening, ...(note ? { note } : {}) }, w.owner);
const sellX = async (shiftId: string) =>
  pos.sell(
    {
      shiftId,
      lines: [{ variantId: w.x.id, quantity: 1 }],
      payments: [{ currency: 'SYP', amount: 122_000n }],
    },
    write(w.owner),
  );
const balance = async (code: string) =>
  (await t.services.accounting.trialBalance({}, w.owner)).rows.find((r) => r.account.code === code)
    ?.closing ?? 0n;
const syp = <T extends { currency: string }>(cash: T[]) => cash.find((c) => c.currency === 'SYP')!;

/** A shift that sold 1,220.00 and was closed with 0 typed, as on 2026-12-25. */
async function closedOnZero() {
  const shift = await open();
  await sellX(shift.id);
  return pos.closeShift(shift.id, { counted: { SYP: 0n }, note: 'انكتب صفر' }, w.owner);
}

describe('تصحيح المعدود', () => {
  it('shows the right count, clears the false shortage, and says who, when and why', async () => {
    const shift = await closedOnZero();
    expect(await balance('5298')).toBe(1_000n); // 10.00 $ short that never was
    // The rate moved since: the correction still clears the shortage to the cent.
    await t.services.rates.setRate({ currency: 'SYP', rate: '150' }, w.owner);

    const reason = 'المصاري كانت بالدرج';
    const fixed = await pos.correctCount(
      shift.id,
      { counted: { SYP: 122_000n }, reason },
      as('accountant'),
    );
    expect(syp(fixed.cash)).toMatchObject({ counted: 122_000n, difference: 0n });
    expect(fixed.corrections).toHaveLength(1);
    expect(fixed.corrections[0]).toMatchObject({
      kind: 'COUNT',
      currency: 'SYP',
      before: 0n,
      after: 122_000n,
      reason,
      createdBy: { id: w.owner.userId },
    });
    const entry = await t.services.accounting.entry(fixed.corrections[0]!.journalEntryId!, w.owner);
    expect(entry).toMatchObject({ voucherType: 'RETAIL', sourceType: 'POS_SHIFT_CORRECTION' });
    expect(entry.memo).toContain(reason);
    expect(await balance('5298')).toBe(0n);
    expect(await balance('110101')).toBe(1_000n);
    expect((await t.services.accounting.checkBooks(w.owner)).ok).toBe(true);

    // The next shift starts from the right count.
    expect((await pos.lastCount(w.store.id, w.owner))!.counted.SYP).toBe(122_000n);
    await expect(open({ SYP: 122_000n })).resolves.toMatchObject({ openingNote: null });
  });

  it('happens once: the same count again, or two people at once, post one entry', async () => {
    const shift = await closedOnZero();
    const input = { counted: { SYP: 122_000n }, reason: 'انكتب صفر بالغلط' };
    const both = await Promise.allSettled([
      pos.correctCount(shift.id, input, w.owner),
      pos.correctCount(shift.id, input, w.owner),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(pos.correctCount(shift.id, input, w.owner)).rejects.toMatchObject({
      code: 'NOTHING_TO_CORRECT',
    });
    expect(await balance('5298')).toBe(0n);
  });

  it('is for a closed shift, with a reason, and never for a cashier or a manager', async () => {
    const shift = await open();
    const input = { counted: { SYP: 5_000n }, reason: 'سبب واضح' };
    await expect(pos.correctCount(shift.id, input, w.owner)).rejects.toMatchObject({
      code: 'SHIFT_NOT_CLOSED',
    });
    await pos.closeShift(shift.id, { counted: {} }, w.owner);
    await expect(
      pos.correctCount(shift.id, { counted: { SYP: 5_000n } }, w.owner),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    for (const role of ['store_staff', 'manager'])
      await expect(pos.correctCount(shift.id, input, as(role))).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
    expect((await pos.getShift(shift.id, w.owner)).corrections).toEqual([]);
  });
});

describe('المبلغ الافتتاحي', () => {
  it('starts from the last count; another amount needs a reason, which is kept', async () => {
    const first = await open({ SYP: 100_000n }); // the first shift ever has nothing to compare with
    await pos.closeShift(first.id, { counted: { SYP: 100_000n } }, w.owner);
    await expect(open()).rejects.toMatchObject({
      code: 'OPENING_UNEXPLAINED',
      details: { differences: [{ currency: 'SYP', lastCount: 100_000n, opening: 0n }] },
    });
    const second = await open({ SYP: 60_000n }, 'انسحب 400 للصندوق الرئيسي');
    expect(second.openingNote).toBe('انسحب 400 للصندوق الرئيسي');
    await pos.closeShift(second.id, { counted: { SYP: 60_000n } }, w.owner);
    await expect(open({ SYP: 60_000n })).resolves.toMatchObject({ openingNote: null });
  });

  it('is put right while the shift is open: the drawer should hold more, the books do not move', async () => {
    const shift = await open();
    await sellX(shift.id);
    const reason = 'المصاري ضلت من الوردية القديمة';
    const input = { opening: { SYP: 50_000n }, reason };
    await expect(pos.correctOpening(shift.id, input, as('manager'))).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    const fixed = await pos.correctOpening(shift.id, input, as('accountant'));
    expect(syp(fixed.cash)).toMatchObject({ opening: 50_000n, expected: 172_000n });
    expect(fixed.corrections[0]).toMatchObject({ kind: 'OPENING', journalEntryId: null, reason });

    // Closing on what is really there: no surplus.
    await pos.closeShift(shift.id, { counted: { SYP: 172_000n } }, w.owner);
    expect(await balance('5298')).toBe(0n);
    await expect(pos.correctOpening(shift.id, input, w.owner)).rejects.toMatchObject({
      code: 'SHIFT_NOT_OPEN',
    });
  });
});

describe('closing on zero', () => {
  it('asks why, however little the drawer should hold', async () => {
    const shift = await open({ SYP: 10_000n }); // 0.82 $
    await expect(pos.closeShift(shift.id, { counted: { SYP: 0n } }, w.owner)).rejects.toMatchObject(
      { code: 'COUNT_UNEXPLAINED' },
    );
    expect((await pos.getShift(shift.id, w.owner)).status).toBe('OPEN');
  });
});

describe('who sees the shifts', () => {
  it('the accountant reads them and their receipts, and sells nothing', async () => {
    const shift = await open();
    await sellX(shift.id);
    const accountant = as('accountant');
    expect(await pos.listShifts({ locationId: w.store.id }, accountant)).toHaveLength(1);
    expect(await pos.listSales({ shiftId: shift.id }, accountant)).toHaveLength(1);
    await expect(
      pos.openShift({ locationId: w.store.id, opening: {} }, accountant),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(
      pos.lookup('x', w.store.id, actorWith(w.owner, [PERMISSIONS.retail.correct])),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});
