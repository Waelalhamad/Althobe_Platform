import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Currency } from '../../shared/money.js';
import { PERMISSIONS } from '../../shared/permissions.js';
import { actorWith, createTestContext, USD, write, type World } from '../../../test/helpers.js';
import type { VariantView } from '../catalogue/catalogue.service.js';

// ADR-030: goods billed at a stand-in 1 $, whose real cost came later; and receipts written on
// the wrong supplier.

const t = createTestContext();
const { parties, scanSessions: sessions, accounting: books, costs, inventory } = t.services;
let w: World;

beforeEach(async () => {
  w = await t.reset();
  await books.installChart();
});
afterAll(async () => t.close());

const supplier = async (nameAr: string, currency: Currency = 'USD') =>
  parties.createParty({ kind: 'SUPPLIER', nameAr, currency }, w.owner);

/** Received at WH1 from a supplier, each line `quantity` × `variant` at `dollars`. */
async function receive(partyId: string, lines: [VariantView, number, number][]) {
  const s = await sessions.openSession({ kind: 'RECEIVE', locationId: w.wh1.id }, w.owner);
  for (const [v, quantity, dollars] of lines) {
    await sessions.scan({ sessionId: s.id, barcode: v.barcode, scanId: randomUUID() }, w.owner);
    await sessions.setLineQuantity({ sessionId: s.id, variantId: v.id, quantity }, w.owner);
    await sessions.setLineCost(
      { sessionId: s.id, variantId: v.id, unitCost: USD(dollars) },
      w.owner,
    );
  }
  await parties.commitReceipt(s.id, { source: 'SUPPLIER', partyId }, w.owner);
  return s.id;
}
const adjust = async (items: object[]) =>
  costs.adjustCosts(
    { batchId: randomUUID(), reason: 'كلف حسام', locationIds: [w.wh1.id, w.store.id], items },
    write(w.owner),
  );
/** Pieces gone from WH1 at the cost they had. */
const lose = async (v: VariantView, quantity: number) =>
  inventory.damageStock(
    { variantId: v.id, locationId: w.wh1.id, quantity, reason: 'تالف' },
    write(w.owner),
  );
const recost = async (id: string, over: object = {}, ctx = write(w.owner)) =>
  parties.recostBills(id, { reason: 'كلف حسام', ...over }, ctx);
const owed = async (id: string) => (await parties.getParty(id, w.owner)).balance;
const closing = async (code: string) =>
  (await books.trialBalance({}, w.owner)).rows.find((r) => r.account.code === code)?.closing ?? 0n;
const inStep = async () =>
  expect((await parties.summary(w.owner)).books.payable.unassigned).toBe(0n);

describe('a supplier’s bills at the costs put right since', () => {
  it('counts every piece received, gone since or not; from 3902; and once', async () => {
    const haik = await supplier('محمد الحايك');
    // X: 5 in, 2 gone before the cost was put right. Y: 3 in, all gone. Z came at its real cost.
    await receive(haik.id, [
      [w.x, 5, 1],
      [w.y, 3, 1],
    ]);
    await lose(w.x, 2);
    await lose(w.y, 3);
    await adjust([{ productId: w.x.product.id, unitCost: '4700' }]);
    // A delivery after that, at its own cost, is not touched.
    await receive(haik.id, [[w.x, 1, 50]]);
    const stock = (await closing('110501')) + (await closing('110503'));
    expect(await owed(haik.id)).toBe(5_800n);

    const seen = await recost(haik.id, { dryRun: true });
    expect(seen).toMatchObject({
      receipts: 2,
      changed: 1,
      pieces: 9,
      billed: 5_800n,
      right: 42_600n,
      difference: 36_800n,
    });
    expect(await owed(haik.id)).toBe(5_800n);

    await recost(haik.id);
    expect(await owed(haik.id)).toBe(42_600n);
    expect(await closing('2101')).toBe(-42_600n);
    // Stock was raised 3 × 46 $ from 3902; the bill, all 8 × 46 $: what left is what remains.
    expect(await closing('3902')).toBe(36_800n - 13_800n);
    expect((await closing('110501')) + (await closing('110503'))).toBe(stock);
    await inStep();

    expect(await recost(haik.id)).toMatchObject({ changed: 0, difference: 0n });
    expect(await owed(haik.id)).toBe(42_600n);
    // The cost changes again: only what changed is added.
    await adjust([{ productId: w.x.product.id, unitCost: '4800' }]);
    expect(await recost(haik.id)).toMatchObject({ billed: 42_600n, right: 43_200n });
    await inStep();
  });

  it('a size in stock whose cost was left as it was keeps its receipt’s cost', async () => {
    const haik = await supplier('محمد الحايك');
    await receive(haik.id, [
      [w.x, 2, 1],
      [w.y, 2, 5],
    ]);
    await adjust([{ variantId: w.x.id, unitCost: '800' }]);
    expect(await recost(haik.id, { dryRun: true })).toMatchObject({ right: 2_600n });
  });

  it('a receipt corrected afterwards takes its pieces off at the right cost', async () => {
    const haik = await supplier('محمد الحايك');
    const id = await receive(haik.id, [[w.x, 5, 1]]);
    await adjust([{ productId: w.x.product.id, unitCost: '4700' }]);
    await recost(haik.id);
    await parties.correctReceipt(
      id,
      { changes: [{ variantId: w.x.id, quantity: 4 }], reason: 'قطعة زيادة' },
      write(w.owner),
    );
    expect(await owed(haik.id)).toBe(18_800n);
    expect(await closing('3902')).toBe(0n);
    // One of them was another size: the same piece, the same cost, the same bill.
    await parties.correctReceipt(
      id,
      {
        changes: [{ variantId: w.x.id, quantity: 3, toVariantId: w.y.id }],
        reason: 'المقاس غلط',
      },
      write(w.owner),
    );
    expect(await owed(haik.id)).toBe(18_800n);
    await inStep();
  });

  it('refuses another currency and whoever may not manage suppliers', async () => {
    const lira = await supplier('مورد ليرة', 'SYP');
    await expect(recost(lira.id)).rejects.toMatchObject({ code: 'PARTY_CURRENCY_MISMATCH' });
    const haik = await supplier('محمد الحايك');
    const reader = write(actorWith(w.owner, [PERMISSIONS.parties.read]));
    await expect(recost(haik.id, {}, reader)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});

describe('a receipt written on the wrong supplier', () => {
  it('goes to the right one with its bill; the books do not move; later recosts follow it', async () => {
    const barakat = await supplier('عبدالله بركات');
    const saeed = await supplier('سعيد دعدوش');
    const wrong = await receive(barakat.id, [[w.x, 5, 1]]);
    await receive(barakat.id, [[w.y, 2, 3]]);
    const move = async (over: object = {}, ctx = write(w.owner)) =>
      parties.moveReceipts(
        barakat.id,
        { toPartyId: saeed.id, sessionIds: [wrong], reason: 'اليلك من سعيد', ...over },
        ctx,
      );
    const key = write(w.owner);
    expect(await move({}, key)).toMatchObject({ receipts: 1, pieces: 5, value: 500n });
    // The same click sent twice moves it once.
    await move({}, key);
    expect(await owed(barakat.id)).toBe(600n);
    expect(await owed(saeed.id)).toBe(500n);
    expect(await closing('2101')).toBe(-1_100n);
    await inStep();

    await expect(move()).rejects.toMatchObject({ code: 'RECEIPT_NOT_OF_PARTY' });
    await adjust([{ variantId: w.x.id, unitCost: '700' }]);
    await recost(saeed.id);
    expect(await owed(saeed.id)).toBe(3_500n);
    expect(await owed(barakat.id)).toBe(600n);
    // Back again, at what it is billed at now.
    await parties.moveReceipts(
      saeed.id,
      { toPartyId: barakat.id, sessionIds: [wrong], reason: 'رجعت' },
      write(w.owner),
    );
    expect(await owed(saeed.id)).toBe(0n);
    expect(await owed(barakat.id)).toBe(4_100n);
    expect((await parties.receiptsOf(barakat.id, w.owner)).map((r) => r.billed).sort()).toEqual(
      [3_500n, 600n].sort(),
    );
    await inStep();

    const reader = write(actorWith(w.owner, [PERMISSIONS.parties.read]));
    await expect(move({}, reader)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});
