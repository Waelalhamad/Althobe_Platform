import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../shared/permissions.js';
import { actorWith, createTestContext, type World } from '../../../test/helpers.js';

// ADR-034: «قطعة مش موجودة بالسيستم»: told at the till, answered by whoever keeps the stock.

const t = createTestContext();
const missing = t.services.missingPieces;
let w: World;

beforeEach(async () => {
  w = await t.reset();
});
afterAll(async () => t.close());

const cashier = () => actorWith(w.owner, [PERMISSIONS.retail.sell]);
const keeper = () => actorWith(w.owner, [PERMISSIONS.inventory.receive]);
const piece = { description: 'ثوب سماوي 50', barcode: '900001' };

describe('a piece the system does not have', () => {
  it('waits for the stock team, and the cashier reads the answer', async () => {
    const told = await missing.report({ locationId: w.store.id, ...piece }, cashier());
    expect(told).toMatchObject({ ...piece, answer: null });
    expect(await missing.list({}, keeper())).toHaveLength(1);

    const answered = await missing.answer(told.id, { answer: 'دخلت، بيعها' }, keeper());
    expect(answered.answeredBy!.id).toBe(w.owner.userId);
    expect(await missing.list({ locationId: w.store.id }, cashier())).toMatchObject([
      { id: told.id, answer: 'دخلت، بيعها' },
    ]);
    // It moves no stock by itself.
    expect(await t.db.inventoryMovement.count()).toBe(0);
  });

  it('lists what waits first, and drops what was answered days ago', async () => {
    const a = await missing.report({ locationId: w.store.id, description: 'فروة بيج' }, cashier());
    const b = await missing.report({ locationId: w.store.id, description: 'شال أحمر' }, cashier());
    await missing.answer(a.id, { answer: 'تمام' }, keeper());
    expect((await missing.list({}, keeper())).map((m) => m.id)).toEqual([b.id, a.id]);
    await t.db.missingPiece.update({
      where: { id: a.id },
      data: { answeredAt: new Date(Date.now() - 3 * 86_400_000) },
    });
    expect((await missing.list({}, keeper())).map((m) => m.id)).toEqual([b.id]);
  });

  it('is answered once, by the stock team, and needs words', async () => {
    await expect(
      missing.report({ locationId: w.store.id, description: ' ' }, cashier()),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const told = await missing.report({ locationId: w.store.id, ...piece }, cashier());
    await expect(missing.answer(told.id, { answer: 'تمام' }, cashier())).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    const both = await Promise.allSettled([
      missing.answer(told.id, { answer: 'دخلت' }, keeper()),
      missing.answer(told.id, { answer: 'مو إلنا' }, keeper()),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(
      missing.report({ locationId: w.store.id, ...piece }, keeper()),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});
