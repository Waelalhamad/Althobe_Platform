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

// ADR-045: what vouchers move in or out of the store box while a shift is open is in what the drawer
// should hold; and money taken out of the Sham Cash wallet into it. Neon test database. At 144 ل.س to
// the dollar X is 20 $ = 2,900.00.

const t = createTestContext();
const pos = t.services.retail;
const books = t.services.accounting;
let w: World;
let shiftId: string;

beforeEach(async () => {
  w = await t.reset();
  await books.installChart();
  await t.services.rates.setRate({ currency: 'SYP', rate: '144' }, w.owner);
  await stock(t.services, w, w.x, w.wh1, 9, USD(10));
  await t.services.inventory.transferStock(
    { variantId: w.x.id, fromLocationId: w.wh1.id, toLocationId: w.store.id, quantity: 9 },
    write(w.owner),
  );
  await t.services.catalogue.setPrices({ variantIds: [w.x.id], retailUsd: '2000' }, w.owner);
  await pos.setWallet({ address: 'ab'.repeat(16), ownerName: 'محل التجربة' }, w.owner);
  shiftId = (await pos.openShift({ locationId: w.store.id, opening: {} }, w.owner)).id;
});
afterAll(async () => t.close());

const as = (role: string) => actorWith(w.owner, [...permissionsFor([role])]);
const account = async (code: string) =>
  (await books.listAccounts(w.owner)).find((a) => a.code === code)!.id;
const box = async (code: string) =>
  (await books.boxes(w.owner)).find((b) => b.account.code === code)!.balance;
const sell = async (method: 'CASH' | 'SHAM_CASH', id = shiftId) =>
  pos.sell(
    {
      shiftId: id,
      lines: [{ variantId: w.x.id, quantity: 1 }],
      payments: [{ method, currency: 'SYP', amount: 290_000n }],
    },
    write(w.owner),
  );
const exchange = async (syp: bigint, usd: bigint) =>
  books.postVoucher(
    {
      kind: 'EXCHANGE',
      fromBoxId: await account('110101'),
      fromAmount: syp,
      toBoxId: await account('110102'),
      toAmount: usd,
    },
    write(w.owner),
  );
const pay = async (amount: bigint, memo = 'كهرباء', date?: string) =>
  books.postVoucher(
    {
      kind: 'PAYMENT',
      boxId: await account('110101'),
      counterAccountId: await account('5203'),
      amount,
      memo,
      ...(date ? { date } : {}),
    },
    write(w.owner),
  );
const expected = async (id = shiftId) =>
  Object.fromEntries((await pos.getShift(id, w.owner)).cash.map((c) => [c.currency, c.expected]));

describe('what the drawer should hold', () => {
  it('follows exchanges, payments and their reversals, and closes on the count as it is', async () => {
    await sell('CASH');
    await sell('CASH');
    await exchange(140_000n, 1_000n);
    const bill = await pay(50_000n);
    expect(await expected()).toMatchObject({ SYP: 390_000n, USD: 1_000n });
    await books.reverseEntry(bill.id, {}, write(w.owner));
    // Dated two days back, entered now: the books take it now, so the drawer does.
    const before = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await pay(10_000n, 'ضيافة', before);
    expect(await expected()).toMatchObject({ SYP: 430_000n, USD: 1_000n });

    const view = await pos.getShift(shiftId, w.owner);
    expect(view.cash.find((c) => c.currency === 'SYP')).toMatchObject({
      takings: 580_000n,
      moved: -150_000n,
    });
    expect(view.moves.map((m) => [m.currency, m.amount])).toEqual([
      ['SYP', -140_000n],
      ['USD', 1_000n],
      ['SYP', -50_000n],
      ['SYP', 50_000n],
      ['SYP', -10_000n],
    ]);

    // No note is asked for, nothing is short, and the box in the books is the drawer.
    const closed = await pos.closeShift(
      shiftId,
      { counted: { SYP: 430_000n, USD: 1_000n } },
      w.owner,
    );
    expect(closed.cash.map((c) => c.difference)).toEqual([0n, 0n, 0n]);
    expect(await box('110101')).toBe(430_000n);
    expect(await box('110102')).toBe(1_000n);
    expect(await box('110106')).toBe(0n);
    expect((await books.checkBooks(w.owner)).ok).toBe(true);
  });

  it('a real shortage still shows, by exactly what is missing', async () => {
    await sell('CASH');
    await pay(100_000n);
    const closed = await pos.closeShift(shiftId, { counted: { SYP: 189_000n } }, w.owner);
    expect(closed.cash.find((c) => c.currency === 'SYP')!.difference).toBe(-1_000n);
    expect(await box('110101')).toBe(189_000n);
  });

  it('a closed shift does not move with later vouchers; the next one starts after them', async () => {
    await sell('CASH');
    await pay(90_000n);
    await pos.closeShift(shiftId, { counted: { SYP: 200_000n } }, w.owner);
    await pay(30_000n, 'أجار');
    const closed = await pos.getShift(shiftId, w.owner);
    expect(closed.cash.find((c) => c.currency === 'SYP')).toMatchObject({
      moved: -90_000n,
      expected: 200_000n,
      difference: 0n,
    });
    expect(closed.moves).toHaveLength(1);
    expect(closed.walletLeft).toBeNull();

    const last = (await pos.lastCount(w.store.id, w.owner))!;
    expect([last.counted.SYP, last.moved.SYP]).toEqual([200_000n, -30_000n]);
    await expect(
      pos.openShift({ locationId: w.store.id, opening: { SYP: 200_000n } }, w.owner),
    ).rejects.toMatchObject({ code: 'OPENING_UNEXPLAINED' });
    const next = await pos.openShift(
      { locationId: w.store.id, opening: { SYP: 170_000n } },
      w.owner,
    );
    // Those of before it opened are in its opening, and not counted again.
    expect(next.cash.find((c) => c.currency === 'SYP')).toMatchObject({
      moved: 0n,
      expected: 170_000n,
    });
    await pay(20_000n);
    expect(await expected(next.id)).toMatchObject({ SYP: 150_000n });
    expect((await pos.lastCount(w.store.id, w.owner))!.moved.SYP).toBe(-30_000n);
  });

  it('one closed before this keeps its difference', async () => {
    await sell('CASH');
    await pay(90_000n);
    await pos.closeShift(shiftId, { counted: { SYP: 200_000n } }, w.owner);
    await t.db.posShiftCash.updateMany({ where: { shiftId }, data: { moved: null } });
    const old = await pos.getShift(shiftId, w.owner);
    expect(old.cash.find((c) => c.currency === 'SYP')).toMatchObject({
      moved: 0n,
      difference: -90_000n,
    });
    expect(old.moves).toEqual([]);
    expect((await pos.lastCount(w.store.id, w.owner))!.moved.SYP).toBe(0n);
  });
});

describe('«سحبت للدرج»', () => {
  const withdraw = async (body: object, ctx = write(w.owner)) =>
    pos.withdrawWallet(shiftId, { currency: 'SYP', ...body }, ctx);
  const left = async () =>
    (await pos.getShift(shiftId, w.owner)).walletLeft!.find((x) => x.currency === 'SYP')!.left;

  it('moves the money into the drawer, with what it cost, once', async () => {
    await sell('SHAM_CASH');
    await sell('SHAM_CASH');
    expect(await left()).toBe(580_000n);
    const ctx = write(w.owner);
    await withdraw({ amount: 299_000n, fee: 1_000n }, ctx);
    await withdraw({ amount: 299_000n, fee: 1_000n }, ctx); // the same press again
    expect(await left()).toBe(280_000n);
    expect(await expected()).toMatchObject({ SYP: 299_000n });

    await pos.closeShift(shiftId, { counted: { SYP: 299_000n } }, w.owner);
    expect(await box('110107')).toBe(280_000n);
    expect(await box('110101')).toBe(299_000n);
    const fees = (await books.trialBalance({}, w.owner)).rows.find(
      (r) => r.account.code === '5208',
    )!;
    expect(fees.closing).toBe(7n); // 10.00 ل.س at 144
    expect((await books.checkBooks(w.owner)).ok).toBe(true);
  });

  it('never more than the wallet holds, even twice at once', async () => {
    await sell('SHAM_CASH');
    await expect(withdraw({ amount: 290_000n, fee: 100n })).rejects.toMatchObject({
      code: 'WALLET_SHORT',
    });
    const both = await Promise.allSettled([
      withdraw({ amount: 200_000n }),
      withdraw({ amount: 200_000n }),
    ]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await left()).toBe(90_000n);
    await expect(withdraw({ currency: 'USD', amount: 100n })).rejects.toMatchObject({
      code: 'WALLET_SHORT',
    });
  });

  it('is undone by reversing its voucher, and is a manager’s, on an open shift', async () => {
    await sell('SHAM_CASH');
    const view = await withdraw({ amount: 100_000n });
    await books.reverseEntry(view.moves[0]!.entryId, {}, write(w.owner));
    expect(await left()).toBe(290_000n);
    expect(await expected()).toMatchObject({ SYP: 0n });
    await expect(withdraw({ amount: 100n }, write(as('store_staff')))).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await pos.closeShift(shiftId, { counted: { SYP: 0n } }, w.owner);
    await expect(withdraw({ amount: 100n })).rejects.toMatchObject({ code: 'SHIFT_NOT_OPEN' });
  });
});

describe('«مصروف من الدرج» (ADR-047)', () => {
  const spend = async (body: object, ctx = write(as('store_staff'))) =>
    pos.drawerExpense(
      shiftId,
      { kind: 'ELECTRICITY', currency: 'SYP', amount: 50_000n, reason: 'فاتورة المولدة', ...body },
      ctx,
    );
  const closing = async (code: string) =>
    (await books.trialBalance({}, w.owner)).rows.find((r) => r.account.code === code)?.closing ??
    0n;

  it('leaves the drawer and is an expense in the books, with why and by whom, once', async () => {
    await sell('CASH');
    const ctx = write(as('store_staff'));
    await spend({}, ctx);
    const view = await spend({}, ctx); // the same press again
    expect(view.cash.find((c) => c.currency === 'SYP')).toMatchObject({
      moved: -50_000n,
      expected: 240_000n,
    });
    expect(view.moves).toHaveLength(1);
    expect(view.moves[0]).toMatchObject({
      voucherType: 'PAYMENT',
      memo: 'مصروف من الدرج (الكهرباء والمولدة) — فاتورة المولدة',
      amount: -50_000n,
    });
    expect(view.moves[0]!.by).not.toBe('');
    expect(await closing('5203')).toBe(347n); // 500.00 ل.س at 144
    await pos.closeShift(shiftId, { counted: { SYP: 240_000n } }, w.owner);
    expect(await box('110101')).toBe(240_000n);
    expect((await books.checkBooks(w.owner)).ok).toBe(true);
  });

  it('never without a reason, nor more than the drawer holds, even twice at once', async () => {
    await sell('CASH');
    await expect(spend({ reason: '  ' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(spend({ amount: 290_100n })).rejects.toMatchObject({ code: 'DRAWER_SHORT' });
    await expect(spend({ currency: 'USD', amount: 100n })).rejects.toMatchObject({
      code: 'DRAWER_SHORT',
    });
    const both = await Promise.allSettled([
      spend({ amount: 200_000n }),
      spend({ amount: 200_000n }),
    ]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await expected()).toMatchObject({ SYP: 90_000n });
  });

  it('what the owner takes is no expense, and not a cashier’s; a mistake is reversed', async () => {
    await sell('CASH');
    await expect(spend({ kind: 'OWNER', reason: 'للبيت' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(spend({}, write(as('accountant')))).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    const view = await spend({ kind: 'OWNER', reason: 'للبيت' }, write(w.owner));
    expect(await closing('3201')).toBe(347n);
    expect(view.moves[0]!.memo).toBe('سحب المالك من الدرج — للبيت');
    await books.reverseEntry(view.moves[0]!.entryId, {}, write(w.owner));
    expect(await expected()).toMatchObject({ SYP: 290_000n });
    await pos.closeShift(shiftId, { counted: { SYP: 290_000n } }, w.owner);
    await expect(spend({})).rejects.toMatchObject({ code: 'SHIFT_NOT_OPEN' });
  });
});
