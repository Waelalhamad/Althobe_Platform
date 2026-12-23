import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../shared/permissions.js';
import {
  createTestContext,
  stock,
  USD,
  withoutPermission,
  write,
  type World,
} from '../../../test/helpers.js';

// «تعديل الكلفة» (ADR-029): stock received at a stand-in 1 $ put at its real cost.
// Neon test database.

const t = createTestContext();
const { costs, inventory, accounting, parties, scanSessions } = t.services;
let w: World;

beforeEach(async () => {
  w = await t.reset();
  await accounting.installChart();
});
afterAll(async () => t.close());

const adjust = async (items: object[], over: object = {}, ctx = write(w.owner)) =>
  costs.adjustCosts(
    {
      batchId: randomUUID(),
      reason: 'كلف حسام',
      locationIds: [w.wh1.id, w.store.id],
      items,
      ...over,
    },
    ctx,
  );
const balance = async (variantId: string, locationId: string) =>
  inventory.getBalance({ variantId, locationId }, w.owner);
/** What each account holds, USD cents, by its code. */
const books = async () => {
  await accounting.entries({}, w.owner);
  const rows = await t.db.journalLine.groupBy({ by: ['accountId'], _sum: { amountBase: true } });
  const accounts = await accounting.listAccounts(w.owner);
  return Object.fromEntries(
    rows.map((r) => [accounts.find((a) => a.id === r.accountId)!.code, r._sum.amountBase!]),
  );
};
const consistent = async () => {
  const drift = await inventory.verifyLedger();
  expect(Object.values(drift).flat()).toEqual([]);
};

describe('adjusting costs', () => {
  it('puts every piece at the locations at the new cost; the difference is equity, nothing else', async () => {
    await stock(t.services, w, w.x, w.wh1, 10, USD(1));
    await stock(t.services, w, w.y, w.wh1, 4, USD(1));
    await inventory.transferStock(
      { variantId: w.x.id, fromLocationId: w.wh1.id, toLocationId: w.store.id, quantity: 6 },
      write(w.owner),
    );
    const before = await books();

    const done = await adjust([{ productId: w.x.product.id, unitCost: '4700' }]);
    // 14 pieces, 46 $ more each.
    expect(done).toMatchObject({ changed: 3, pieces: 14, difference: '64400' });
    expect(await balance(w.x.id, w.store.id)).toMatchObject({
      quantity: 6,
      averageCostBaseAmount: 4_700n,
      valueBaseAmount: 28_200n,
    });
    expect((await balance(w.x.id, w.wh1.id)).valueBaseAmount).toBe(18_800n);
    expect((await balance(w.y.id, w.wh1.id)).averageCostBaseAmount).toBe(4_700n);

    const after = await books();
    const moved = Object.keys({ ...before, ...after }).filter(
      (code) => (after[code] ?? 0n) !== (before[code] ?? 0n),
    );
    // The two stock accounts and 3902: no supplier (2101), box, stock difference (5103) or COGS.
    expect(moved.filter((c) => !c.startsWith('1105'))).toEqual(['3902']);
    expect(after['3902']).toBe(-64_400n);
    await consistent();
  });

  it('what was sold keeps its cost; what is sold after leaves at the new one', async () => {
    await stock(t.services, w, w.x, w.wh1, 10, USD(1));
    const issue = async () =>
      inventory.issueStock(
        { variantId: w.x.id, locationId: w.wh1.id, quantity: 2 },
        write(w.owner),
      );
    await issue();
    await adjust([{ variantId: w.x.id, unitCost: '2150' }]);
    expect((await books())['5101']).toBe(200n);
    await issue();
    expect((await books())['5101']).toBe(200n + 4_300n);
    await consistent();
  });

  it('a size wins over its product; other locations, and what is already right, are left alone', async () => {
    await stock(t.services, w, w.x, w.wh1, 2, USD(1));
    await stock(t.services, w, w.y, w.wh1, 2, USD(1));
    await stock(t.services, w, w.x, w.wh2, 5, USD(1));
    await adjust([
      { productId: w.x.product.id, unitCost: '1800' },
      { variantId: w.y.id, unitCost: '2000' },
    ]);
    expect((await balance(w.x.id, w.wh1.id)).averageCostBaseAmount).toBe(1_800n);
    expect((await balance(w.y.id, w.wh1.id)).averageCostBaseAmount).toBe(2_000n);
    expect((await balance(w.x.id, w.wh2.id)).averageCostBaseAmount).toBe(100n);

    const again = await adjust([{ variantId: w.x.id, unitCost: '1800' }]);
    expect(again).toMatchObject({ changed: 0, difference: '0' });
  });

  it('the log says who, when, why, and each cost before and after; a retry applies once', async () => {
    await stock(t.services, w, w.x, w.wh1, 3, USD(1));
    const batchId = randomUUID();
    const ctx = write(w.owner);
    const first = await adjust([{ variantId: w.x.id, unitCost: '4700' }], { batchId }, ctx);
    expect(await adjust([{ variantId: w.x.id, unitCost: '4700' }], { batchId }, ctx)).toEqual(
      first,
    );

    const [entry] = await costs.costLog(w.owner);
    expect(entry).toMatchObject({
      batchId,
      createdById: w.owner.userId,
      reason: 'كلف حسام',
      changed: 1,
      pieces: 3,
      difference: 13_800n,
    });
    expect(await costs.costLogLines(batchId, w.owner)).toMatchObject([
      { locationId: w.wh1.id, quantity: 3, oldUnitCost: 100n, newUnitCost: 4_700n },
    ]);
    // Not among the pieces' comings and goings, but in the item's own history.
    const types = async (variantId?: string) =>
      (await inventory.getMovementHistory({ variantId }, w.owner)).map((r) => r.movement.type);
    expect(await types()).not.toContain('COST_ADJUSTMENT');
    expect(await types(w.x.id)).toContain('COST_ADJUSTMENT');
  });

  it('refuses no permission, a zero cost, no reason, and pieces on the road', async () => {
    await stock(t.services, w, w.x, w.wh1, 1, USD(1));
    const item = [{ variantId: w.x.id, unitCost: '4700' }];
    for (const p of [PERMISSIONS.inventory.adjustApprove, PERMISSIONS.inventory.costView]) {
      await expect(adjust(item, {}, write(withoutPermission(w.owner, p)))).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
    }
    await expect(adjust([{ variantId: w.x.id, unitCost: '0' }])).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(adjust(item, { reason: '' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(adjust([{ productId: randomUUID(), unitCost: '100' }])).rejects.toMatchObject({
      code: 'PRODUCT_NOT_FOUND',
    });
    expect((await balance(w.x.id, w.wh1.id)).averageCostBaseAmount).toBe(100n);
  });
});

describe('a receipt corrected after its cost was adjusted', () => {
  /** 10 of X received from a supplier at 1 $, then put at 47 $. */
  async function received() {
    const supplier = await parties.createParty(
      { kind: 'SUPPLIER', nameAr: 'محمد', currency: 'USD' },
      w.owner,
    );
    const s = await scanSessions.openSession({ kind: 'RECEIVE', locationId: w.wh1.id }, w.owner);
    const line = { sessionId: s.id, variantId: w.x.id };
    await scanSessions.scan(
      { sessionId: s.id, barcode: w.x.barcode, scanId: randomUUID() },
      w.owner,
    );
    await scanSessions.setLineQuantity({ ...line, quantity: 10 }, w.owner);
    await scanSessions.setLineCost({ ...line, unitCost: USD(1) }, w.owner);
    await parties.commitReceipt(s.id, { source: 'SUPPLIER', partyId: supplier.id }, w.owner);
    await adjust([{ variantId: w.x.id, unitCost: '4700' }]);
    const owed = async () => (await parties.getParty(supplier.id, w.owner)).entries[0]!.balance;
    const correct = async (change: object) =>
      parties.correctReceipt(
        s.id,
        { reason: 'غلط بالعد', changes: [{ variantId: w.x.id, ...change }] },
        write(w.owner),
      );
    return { owed, correct };
  }

  it('fewer, more, or another size: the supplier moves at the receipt’s cost, the pieces keep theirs', async () => {
    const { owed, correct } = await received();
    await correct({ quantity: 8 });
    expect(await owed()).toBe(800n);
    expect(await balance(w.x.id, w.wh1.id)).toMatchObject({
      quantity: 8,
      averageCostBaseAmount: 4_700n,
    });

    await correct({ quantity: 9 });
    expect(await owed()).toBe(900n);
    expect((await balance(w.x.id, w.wh1.id)).averageCostBaseAmount).toBe(4_700n);

    await correct({ quantity: 6, toVariantId: w.y.id });
    expect(await owed()).toBe(900n);
    expect(await balance(w.y.id, w.wh1.id)).toMatchObject({
      quantity: 3,
      averageCostBaseAmount: 4_700n,
    });

    // All of it back: no value is left without pieces, and equity holds only what is in stock.
    await correct({ quantity: 0 });
    expect(await balance(w.x.id, w.wh1.id)).toMatchObject({ quantity: 0, valueBaseAmount: 0n });
    expect((await books())['3902']).toBe(-4_600n * 3n);
    await consistent();
  });

  it('its cost is not corrected a second time on the receipt', async () => {
    const { correct } = await received();
    await expect(correct({ quantity: 10, unitCost: '4700' })).rejects.toMatchObject({
      code: 'RECEIPT_COST_ADJUSTED',
    });
  });
});
