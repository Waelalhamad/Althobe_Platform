import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestContext,
  stock,
  USD,
  withoutPermission,
  write,
  type World,
} from '../../../test/helpers.js';

// «بدّل الكود» (ADR-032): a piece counted under a wrong code goes to the right one with its value.
// Neon test database.

const t = createTestContext();
const { inventory, accounting } = t.services;
let w: World;

beforeEach(async () => {
  w = await t.reset();
  await accounting.installChart();
  await stock(t.services, w, w.x, w.wh1, 3, USD(17));
  await stock(t.services, w, w.y, w.wh1, 1, USD(27));
});
afterAll(async () => t.close());

const at = async (variantId: string) =>
  inventory.getBalance({ variantId, locationId: w.wh1.id }, w.owner);
const recode = async (quantity = 1, ctx = write(w.owner)) =>
  inventory.recodeStock(
    { fromVariantId: w.x.id, toVariantId: w.y.id, locationId: w.wh1.id, quantity },
    ctx,
  );

describe('recodeStock', () => {
  it('moves the piece and exactly its value, and the profit does not change', async () => {
    await recode();
    expect(await at(w.x.id)).toMatchObject({ quantity: 2, valueBaseAmount: 3_400n });
    expect(await at(w.y.id)).toMatchObject({ quantity: 2, valueBaseAmount: 4_400n });
    const { rows } = await accounting.trialBalance({}, w.owner);
    expect(rows.find((r) => r.account.code === '5103')?.closing ?? 0n).toBe(0n);
    expect((await accounting.checkBooks(w.owner)).ok).toBe(true);
    expect(Object.values(await inventory.verifyLedger()).flat()).toEqual([]);
    const [last] = await inventory.getMovements({ variantId: w.y.id }, w.owner);
    expect(last!.reason).toBe(`تبديل كود من ${w.x.sku} إلى ${w.y.sku}`);
  });

  it('happens once for one request, and is undone by recoding back, never by half', async () => {
    const ctx = write(w.owner);
    const first = await recode(1, ctx);
    expect((await recode(1, ctx)).movements.map((m) => m.id)).toEqual(
      first.movements.map((m) => m.id),
    );
    await expect(
      inventory.undoMovement(first.movements[0]!.id, { reason: 'بالغلط' }, write(w.owner)),
    ).rejects.toMatchObject({ code: 'MOVEMENT_NOT_UNDOABLE' });
  });

  it('refuses more than is there, the same code twice, and anyone who may not approve', async () => {
    await expect(recode(4)).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    await expect(
      inventory.recodeStock(
        { fromVariantId: w.x.id, toVariantId: w.x.id, locationId: w.wh1.id, quantity: 1 },
        write(w.owner),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      recode(1, write(withoutPermission(w.owner, 'inventory.adjust.approve'))),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect((await at(w.x.id)).quantity).toBe(3);
  });

  it('two at once take the last piece once', async () => {
    const both = await Promise.allSettled([recode(2), recode(2)]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await at(w.x.id)).quantity).toBe(1);
  });

  it('is not an adjustment reason: one item alone cannot be recoded', async () => {
    await expect(
      inventory.adjustStock(
        { variantId: w.x.id, locationId: w.wh1.id, delta: -1, reasonCode: 'WRONG_CODE' },
        write(w.owner),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
