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
import type { ExchangeInput } from './retail.schema.js';

// ADR-032: استبدال in one step, returned pieces that are damaged, and closing a drawer that does not
// match. Neon test database. At 122 ل.س to the dollar: X sells at 1,220.00, Y at 1,830.00, Z at 610.00.

const t = createTestContext();
const pos = t.services.retail;
const inventory = t.services.inventory;
let w: World;
let shiftId: string;

beforeEach(async () => {
  w = await t.reset();
  await t.services.accounting.installChart();
  await t.services.rates.setRate({ currency: 'SYP', rate: '122' }, w.owner);
  for (const [v, cost, price] of [
    [w.x, 10, '122000'],
    [w.y, 12, '183000'],
    [w.z, 4, '61000'],
  ] as const) {
    await stock(t.services, w, v, w.wh1, 3, USD(cost));
    await inventory.transferStock(
      { variantId: v.id, fromLocationId: w.wh1.id, toLocationId: w.store.id, quantity: 3 },
      write(w.owner),
    );
    await t.services.catalogue.setPrices({ variantIds: [v.id], retailSyp: price }, w.owner);
  }
  shiftId = (await pos.openShift({ locationId: w.store.id, opening: { SYP: 1_000_000n } }, w.owner))
    .id;
});
afterAll(async () => t.close());

const cashier = () => actorWith(w.owner, [PERMISSIONS.retail.sell, PERMISSIONS.inventory.view]);
const at = async (variantId: string) =>
  (await inventory.getBalance({ variantId, locationId: w.store.id }, w.owner)).quantity;
const drawer = async () =>
  (await pos.getShift(shiftId, w.owner)).cash.find((c) => c.currency === 'SYP')!.expected;
const sellX = async (quantity = 1) =>
  pos.sell(
    {
      shiftId,
      lines: [{ variantId: w.x.id, quantity }],
      payments: [{ currency: 'SYP', amount: 122_000n * BigInt(quantity) }],
    },
    write(cashier()),
  );
const swap = (variantId: string, over: Partial<ExchangeInput> = {}): ExchangeInput => ({
  shiftId,
  lines: [{ lineNo: 1, quantity: 1 }],
  reason: 'القياس ما ناسب',
  items: [{ variantId, quantity: 1 }],
  ...over,
});

describe('exchange (ADR-032)', () => {
  it('a cashier swaps for a dearer piece: the customer pays the difference and gets change', async () => {
    const sold = await sellX();
    const done = await pos.exchange(sold.id, swap(w.y.id, { paid: 100_000n }), write(cashier()));

    // 1,830.00 for the new piece, 1,220.00 came back: 610.00 due, 1,000.00 given, 390.00 back.
    expect(done).toMatchObject({ kind: 'SALE', total: 183_000n, change: 39_000n });
    expect(done.exchange).toMatchObject({ total: 122_000n, cash: -122_000n });
    expect(done.exchange!.lines).toMatchObject([
      { variant: { id: w.x.id }, quantity: 1, netTotal: 122_000n },
    ]);
    expect([await at(w.x.id), await at(w.y.id)]).toEqual([3, 2]);
    expect(await drawer()).toBe(1_183_000n);

    // The first receipt says its piece came back; the refund points at what was given for it.
    expect((await pos.getSale(sold.id, w.owner)).lines[0]!.refunded).toBe(1);
    expect((await pos.getSale(done.exchange!.id, w.owner)).exchange!.id).toBe(done.id);
  });

  it('a cheaper piece gives the difference back in cash, an equal one costs nothing', async () => {
    const sold = await sellX(2);
    await pos.exchange(sold.id, swap(w.z.id), write(cashier()));
    expect(await drawer()).toBe(1_000_000n + 244_000n - 61_000n);
    const same = await pos.exchange(sold.id, swap(w.x.id), write(cashier()));
    expect(same).toMatchObject({ total: 122_000n, change: 0n });
    expect(await drawer()).toBe(1_000_000n + 244_000n - 61_000n);
    expect(await at(w.x.id)).toBe(2);
  });

  it('gives back what was really paid: a discounted piece is worth its discounted price', async () => {
    const sold = await pos.sell(
      {
        shiftId,
        lines: [{ variantId: w.x.id, quantity: 1 }],
        discount: 22_000n,
        payments: [{ currency: 'SYP', amount: 100_000n }],
      },
      write(w.owner),
    );
    await expect(pos.exchange(sold.id, swap(w.x.id), write(cashier()))).rejects.toMatchObject({
      code: 'PAYMENT_TOO_LOW',
    });
    await pos.exchange(sold.id, swap(w.x.id, { paid: 22_000n }), write(cashier()));
    expect(await drawer()).toBe(1_122_000n);
  });

  it('is all or nothing: too little money or an empty shelf leaves no refund behind', async () => {
    const sold = await sellX();
    await expect(
      pos.exchange(sold.id, swap(w.y.id, { paid: 60_000n }), write(cashier())),
    ).rejects.toMatchObject({ code: 'PAYMENT_TOO_LOW' });
    await expect(
      pos.exchange(
        sold.id,
        swap(w.z.id, { items: [{ variantId: w.z.id, quantity: 4 }], paid: 999_999n }),
        write(cashier()),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    expect(await t.db.posSale.count()).toBe(1);
    expect([await at(w.x.id), await at(w.y.id), await at(w.z.id)]).toEqual([2, 3, 3]);
  });

  it('happens once: the same request twice, or two tills at once, bring one piece back', async () => {
    const sold = await sellX();
    const ctx = write(cashier());
    const first = await pos.exchange(sold.id, swap(w.x.id), ctx);
    expect((await pos.exchange(sold.id, swap(w.x.id), ctx)).id).toBe(first.id);

    const other = await sellX();
    const both = await Promise.allSettled([
      pos.exchange(other.id, swap(w.z.id), write(cashier())),
      pos.exchange(other.id, swap(w.z.id), write(cashier())),
    ]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(both.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'REFUND_EXCEEDS_SALE' },
    });
  });

  it('after a week only a manager; and never without the right to sell', async () => {
    // A sale eight days ago, on a shift opened before it.
    const day = 86_400_000;
    await t.db.posShift.update({
      where: { id: shiftId },
      data: { openedAt: new Date(Date.now() - 10 * day) },
    });
    const old = await pos.sell(
      {
        shiftId,
        lines: [{ variantId: w.x.id, quantity: 1 }],
        payments: [{ currency: 'SYP', amount: 122_000n }],
        clientRef: crypto.randomUUID(),
        offline: {
          soldAt: new Date(Date.now() - 8 * day),
          prices: [{ variantId: w.x.id, unitPrice: 122_000n }],
          rates: { SYP: '122' },
        },
      },
      write(cashier()),
    );
    await expect(pos.exchange(old.id, swap(w.x.id), write(cashier()))).rejects.toMatchObject({
      code: 'EXCHANGE_PERIOD_OVER',
      details: { days: 7 },
    });
    await expect(
      pos.exchange(old.id, swap(w.x.id), write(actorWith(w.owner, [PERMISSIONS.inventory.view]))),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(await pos.exchange(old.id, swap(w.x.id), write(w.owner))).toMatchObject({
      kind: 'SALE',
    });
  });

  it('a piece bought on account is swapped on the account, and only the rest is paid', async () => {
    const { id: partyId } = await t.services.parties.createParty(
      { kind: 'CUSTOMER', nameAr: 'أبو أحمد', currency: 'SYP' },
      w.owner,
    );
    const sold = await pos.sell(
      {
        shiftId,
        lines: [{ variantId: w.x.id, quantity: 1 }],
        payments: [],
        account: { partyId, amount: 122_000n },
      },
      write(cashier()),
    );
    const done = await pos.exchange(sold.id, swap(w.y.id, { paid: 61_000n }), write(cashier()));
    expect(done).toMatchObject({ total: 183_000n, onAccount: 122_000n, change: 0n });
    expect(await drawer()).toBe(1_061_000n);
    expect((await t.services.parties.getParty(partyId, w.owner)).balance).toBe(122_000n);
  });

  it('keeps the books right when the shift closes', async () => {
    const sold = await sellX();
    await pos.exchange(sold.id, swap(w.y.id, { paid: 61_000n }), write(cashier()));
    await pos.closeShift(shiftId, { counted: { SYP: 1_183_000n } }, w.owner);
    const { rows } = await t.services.accounting.trialBalance({}, w.owner);
    const balance = (code: string) => rows.find((r) => r.account.code === code)?.closing ?? 0n;
    expect(balance('4101')).toBe(-2_500n); // 10 $ then 15 $ of sales
    expect(balance('4109')).toBe(1_000n); // 10 $ came back
    expect(balance('5101')).toBe(1_200n); // only the 12 $ piece is gone
    expect(balance('5298')).toBe(0n);
    expect((await t.services.accounting.checkBooks(w.owner)).ok).toBe(true);
  });
});

describe('damaged pieces brought back', () => {
  it('come back and leave as damage, so they are never sold again', async () => {
    const sold = await sellX(2);
    const lines = [{ lineNo: 1, quantity: 2, damaged: 1 }];
    await pos.refund(sold.id, { shiftId, lines, reason: 'عيب بالقماش' }, write(w.owner));
    expect(await at(w.x.id)).toBe(2);
    const [last] = await inventory.getMovements(
      { variantId: w.x.id, locationId: w.store.id },
      w.owner,
    );
    expect(last).toMatchObject({ type: 'DAMAGE', quantity: -1, valueBaseAmount: -1_000n });
    await expect(
      pos.refund(
        sold.id,
        { shiftId, lines: [{ lineNo: 1, quantity: 1, damaged: 2 }], reason: 'x' },
        write(w.owner),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('finding the sale of a piece brought back', () => {
  it('lists the sales of that piece at the store, newest first', async () => {
    const [first, second] = [await sellX(), await sellX()];
    const found = await pos.listSales({ barcode: w.x.barcode, locationId: w.store.id }, cashier());
    expect(found.map((s) => s.id)).toEqual([second.id, first.id]);
    expect(
      await pos.listSales({ barcode: w.y.barcode, locationId: w.store.id }, cashier()),
    ).toEqual([]);
    await expect(
      pos.listSales({ barcode: '0000', locationId: w.store.id }, cashier()),
    ).rejects.toMatchObject({ code: 'BARCODE_NOT_FOUND' });
  });
});

describe('closing a drawer that does not match (ADR-032)', () => {
  it('asks for every currency it should hold, and for a reason when the count is far off', async () => {
    await sellX();
    await expect(pos.closeShift(shiftId, { counted: {} }, w.owner)).rejects.toMatchObject({
      code: 'COUNT_MISSING',
      details: { currencies: ['SYP'] },
    });
    await expect(pos.closeShift(shiftId, { counted: { SYP: 0n } }, w.owner)).rejects.toMatchObject({
      code: 'COUNT_UNEXPLAINED',
    });
    expect((await pos.getShift(shiftId, w.owner)).status).toBe('OPEN');

    const note = 'المصاري انسحبت قبل العد';
    const closed = await pos.closeShift(shiftId, { counted: { SYP: 0n }, note }, w.owner);
    expect(closed).toMatchObject({ status: 'CLOSED', closeNote: note });
    const entry = await t.services.accounting.entry(closed.journalEntryId!, w.owner);
    expect(entry.memo).toContain(note);
  });

  it('a small difference closes without a reason', async () => {
    await sellX();
    // 10 $ short exactly is still small.
    const closed = await pos.closeShift(shiftId, { counted: { SYP: 1_000_000n } }, w.owner);
    expect(closed.status).toBe('CLOSED');
  });
});
