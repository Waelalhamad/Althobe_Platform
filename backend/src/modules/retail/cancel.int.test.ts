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
import type { SaleInput } from './retail.schema.js';

// ADR-041: a sale made by mistake never was: not a sale, and not a refund either. Neon test database.
// At 144 ل.س to the dollar X is 20 $ = 2,900.00 and Y is 30 $ = 4,400.00.

const t = createTestContext();
const { retail: pos, parties, accounting, rates, inventory, loyalty } = t.services;
let w: World;
let shiftId: string;

const open = async (opening = {}) => {
  const last = await pos.lastCount(w.store.id, w.owner);
  shiftId = (
    await pos.openShift({ locationId: w.store.id, opening: last ? last.counted : opening }, w.owner)
  ).id;
};
beforeEach(async () => {
  w = await t.reset();
  await accounting.installChart();
  await rates.setRate({ currency: 'SYP', rate: '144' }, w.owner);
  for (const [v, price] of [
    [w.x, '2000'],
    [w.y, '3000'],
  ] as const) {
    await stock(t.services, w, v, w.wh1, 2, USD(10));
    await inventory.transferStock(
      { variantId: v.id, fromLocationId: w.wh1.id, toLocationId: w.store.id, quantity: 1 },
      write(w.owner),
    );
    await t.services.catalogue.setPrices({ variantIds: [v.id], retailUsd: price }, w.owner);
  }
  await pos.setWallet({ address: 'ab'.repeat(16), ownerName: 'محل التجربة' }, w.owner);
  await open({ SYP: 1_000_000n, USD: 10_000n });
});
afterAll(async () => t.close());

const cashier = () => actorWith(w.owner, [PERMISSIONS.retail.sell, PERMISSIONS.inventory.view]);
const sellX = async (
  payments: SaleInput['payments'],
  over: Partial<SaleInput> = {},
  ctx = cashier(),
) =>
  pos.sell({ shiftId, lines: [{ variantId: w.x.id, quantity: 1 }], payments, ...over }, write(ctx));
const lira = (amount: bigint) => [{ currency: 'SYP' as const, amount }];
const cancel = async (id: string, ctx = write(w.owner)) =>
  pos.cancelSale(id, { shiftId, reason: 'تدريب موظف' }, ctx);
const left = async (variantId: string) =>
  (await inventory.getBalance({ variantId, locationId: w.store.id }, w.owner)).quantity;
const shift = async () => pos.getShift(shiftId, w.owner);
const expected = async () =>
  Object.fromEntries((await shift()).cash.map((c) => [c.currency, c.expected]));
const balance = async (code: string) =>
  (await accounting.trialBalance({}, w.owner)).rows.find((r) => r.account.code === code)?.closing ??
  0n;
const close = async () => {
  await pos.closeShift(shiftId, { counted: await expected() }, w.owner);
  expect((await accounting.checkBooks(w.owner)).ok).toBe(true);
};

describe('cancelling a sale made by mistake', () => {
  it('leaves nothing: no sale, no refund, no money in or out, and the piece on the shelf', async () => {
    const sale = await sellX([{ method: 'SHAM_CASH', currency: 'SYP', amount: 290_000n }]);
    const key = write(w.owner);
    const cancelled = await cancel(sale.id, key);
    await cancel(sale.id, key);
    expect(cancelled).toMatchObject({
      id: sale.id,
      kind: 'SALE',
      cancelled: { reason: 'تدريب موظف', by: 'المالك', replacedBy: null },
    });
    expect(await left(w.x.id)).toBe(1);
    expect(await shift()).toMatchObject({
      salesCount: 0,
      refundsCount: 0,
      cancelledCount: 1,
      salesTotal: 0n,
      refundsTotal: 0n,
      wallet: [],
    });
    expect(await expected()).toMatchObject({ SYP: 1_000_000n, USD: 10_000n });
    // One line in the shift: the receipt itself, cancelled.
    expect(await pos.listSales({ shiftId }, w.owner)).toHaveLength(1);
    expect(await pos.today(w.owner)).toMatchObject({
      receipts: 0,
      refunds: 0,
      total: 0n,
      profitBase: 0n,
      pieces: 0,
    });
    await close();
    const roles = await accounting.listAccounts(w.owner);
    for (const role of ['RETAIL_SALES_SY', 'SALES_RETURNS', 'COGS', 'SHAM_CASH_SYP'] as const) {
      expect(await balance(roles.find((a) => a.systemRole === role)!.code)).toBe(0n);
    }
  });

  it('gives back each payment as it came: dollars, and the pounds of change', async () => {
    // 25 $ for a piece of 20 $: 720 ل.س back.
    const sale = await sellX([{ currency: 'USD', amount: 2_500n }]);
    expect(sale.change).toBe(72_000n);
    expect(await expected()).toMatchObject({ SYP: 928_000n, USD: 12_500n });
    await cancel(sale.id);
    expect(await expected()).toMatchObject({ SYP: 1_000_000n, USD: 10_000n });
    await close();
  });

  it('takes it off the customer’s account, and their statement shows neither', async () => {
    const c = await parties.createParty(
      { kind: 'CUSTOMER', nameAr: 'عبدالقادر', currency: 'USD' },
      w.owner,
    );
    const sale = await sellX([], { account: { partyId: c.id, currency: 'USD', amount: 2_000n } });
    await cancel(sale.id);
    expect((await parties.getParty(c.id, w.owner)).balance).toBe(0n);
    expect((await parties.statement(c.id, {}, w.owner)).rows).toEqual([]);
    await close();
    expect(await balance('1103')).toBe(0n);
  });

  it('puts a member’s points back as they were', async () => {
    await loyalty.updateSettings(
      {
        enabled: true,
        pointsPerUsd: 1,
        pointValueCents: 5,
        minRedeem: 1,
        expiryMonths: 0,
        birthdayPoints: 0,
      },
      w.owner,
    );
    const m = await loyalty.createMember({ nameAr: 'ليلى', phone: '0933000111' }, w.owner);
    const sale = await sellX(lira(290_000n), { member: { memberId: m.id, spend: 0 } });
    expect(sale.pointsEarned).toBeGreaterThan(0);
    await cancel(sale.id);
    expect((await loyalty.getMember(m.id, w.owner)).points).toBe(0);
    await close();
  });

  it('one of an earlier shift is less sold today, not more returned', async () => {
    const sale = await sellX(lira(290_000n));
    await close();
    const roles = await accounting.listAccounts(w.owner);
    const code = (role: string) => roles.find((a) => a.systemRole === role)!.code;
    expect(await balance(code('RETAIL_SALES_SY'))).toBeLessThan(0n);
    await open();
    await cancel(sale.id);
    expect(await expected()).toMatchObject({ SYP: 1_000_000n });
    expect(await shift()).toMatchObject({ salesCount: 0, refundsCount: 0, cancelledCount: 1 });
    expect(await pos.listSales({ shiftId }, w.owner)).toMatchObject([
      { kind: 'VOID', refundOf: { receiptNo: sale.receiptNo } },
    ]);
    await close();
    expect(await balance(code('RETAIL_SALES_SY'))).toBe(0n);
    expect(await balance(code('SALES_RETURNS'))).toBe(0n);
  });

  it('is a manager’s, once, and not for a sale with something brought back', async () => {
    const sale = await sellX(lira(290_000n));
    await expect(cancel(sale.id, write(cashier()))).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await cancel(sale.id);
    await expect(cancel(sale.id)).rejects.toMatchObject({
      code: 'SALE_NOT_CANCELLABLE',
      details: { reason: 'ALREADY_CANCELLED' },
    });
    const back = { shiftId, lines: [{ lineNo: 1, quantity: 1 }], reason: 'القياس' };
    await expect(pos.refund(sale.id, back, write(w.owner))).rejects.toMatchObject({
      code: 'REFUND_EXCEEDS_SALE',
    });
    const other = await sellX(lira(290_000n));
    await pos.refund(other.id, back, write(w.owner));
    await expect(cancel(other.id)).rejects.toMatchObject({ details: { reason: 'HAS_RETURNS' } });
    const third = await sellX(lira(290_000n));
    const swapped = await pos.exchange(
      third.id,
      { ...back, items: [{ variantId: w.y.id, quantity: 1 }], paid: 150_000n },
      write(w.owner),
    );
    await expect(cancel(swapped.id)).rejects.toMatchObject({ details: { reason: 'EXCHANGE' } });
    await close();
  });
});

describe('putting a sale right', () => {
  it('a cashier replaces the wrong sale in one step, even with the only piece there is', async () => {
    const wrong = await sellX(lira(290_000n));
    expect(await left(w.x.id)).toBe(0);
    // The same piece, really paid in dollars, and one that was forgotten.
    const right = await pos.sell(
      {
        shiftId,
        lines: [
          { variantId: w.x.id, quantity: 1 },
          { variantId: w.y.id, quantity: 1 },
        ],
        payments: [{ currency: 'USD', amount: 5_000n }],
        replaces: { saleId: wrong.id, reason: 'نسينا قطعة' },
      },
      write(cashier()),
    );
    expect(right.replaces).toMatchObject({ receiptNo: wrong.receiptNo });
    expect((await pos.getSale(wrong.id, w.owner)).cancelled).toMatchObject({
      reason: 'نسينا قطعة',
      replacedBy: { id: right.id },
    });
    expect([await left(w.x.id), await left(w.y.id)]).toEqual([0, 0]);
    expect(await expected()).toMatchObject({ SYP: 1_000_000n, USD: 15_000n });
    expect(await shift()).toMatchObject({ salesCount: 1, cancelledCount: 1 });
    // And the right one can be put right again.
    await cancel(right.id);
    expect(await expected()).toMatchObject({ SYP: 1_000_000n, USD: 10_000n });
    await close();
  });

  it('is all or nothing, and an earlier shift’s takes a manager', async () => {
    const wrong = await sellX(lira(290_000n));
    const replace = async (over: Partial<SaleInput>, ctx = cashier()) =>
      sellX(lira(290_000n), { replaces: { saleId: wrong.id, reason: 'غلط' }, ...over }, ctx);
    await expect(replace({ payments: lira(100n) })).rejects.toMatchObject({
      code: 'PAYMENT_TOO_LOW',
    });
    expect((await pos.getSale(wrong.id, w.owner)).cancelled).toBeNull();
    expect(await left(w.x.id)).toBe(0);
    await close();
    await open();
    await expect(replace({ shiftId })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect((await replace({ shiftId }, w.owner)).replaces).toMatchObject({ id: wrong.id });
    await close();
  });

  it('the store’s last receipts are listed newest first, cancelled ones marked', async () => {
    const a = await sellX(lira(290_000n));
    await cancel(a.id);
    const b = await sellX(lira(290_000n));
    const list = await pos.listSales({ locationId: w.store.id }, cashier());
    expect(list.map((s) => [s.id, s.cancelled !== null])).toEqual([
      [b.id, false],
      [a.id, true],
    ]);
  });
});
