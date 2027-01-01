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
import type { SaleInput } from './retail.schema.js';

// ADR-036: paying in dollars at the dollar price, and into the shop's Sham Cash wallet. Neon test
// database. At 144 ل.س to the dollar X is 20 $ = 2,900.00 and Y is 30 $ = 4,400.00.

const t = createTestContext();
const pos = t.services.retail;
let w: World;
let shiftId: string;
const wallet = { address: 'ab'.repeat(16), ownerName: 'محل التجربة' };

beforeEach(async () => {
  w = await t.reset();
  await t.services.accounting.installChart();
  await t.services.rates.setRate({ currency: 'SYP', rate: '144' }, w.owner);
  for (const [v, price] of [
    [w.x, '2000'],
    [w.y, '3000'],
  ] as const) {
    await stock(t.services, w, v, w.wh1, 5, USD(10));
    await t.services.inventory.transferStock(
      { variantId: v.id, fromLocationId: w.wh1.id, toLocationId: w.store.id, quantity: 5 },
      write(w.owner),
    );
    await t.services.catalogue.setPrices({ variantIds: [v.id], retailUsd: price }, w.owner);
  }
  await pos.setWallet(wallet, w.owner);
  shiftId = (await pos.openShift({ locationId: w.store.id, opening: {} }, w.owner)).id;
});
afterAll(async () => t.close());

const cashier = () => actorWith(w.owner, [PERMISSIONS.retail.sell, PERMISSIONS.inventory.view]);
/** X and Y together: 50 $, or 7,300 ل.س. */
const sellBoth = async (payments: SaleInput['payments'], over: Partial<SaleInput> = {}) =>
  pos.sell(
    {
      shiftId,
      lines: [
        { variantId: w.x.id, quantity: 1 },
        { variantId: w.y.id, quantity: 1 },
      ],
      payments,
      ...over,
    },
    write(cashier()),
  );
const drawer = async () =>
  Object.fromEntries(
    (await pos.getShift(shiftId, w.owner)).cash.map((c) => [c.currency, c.expected]),
  );
const balance = async (code: string) =>
  (await t.services.accounting.trialBalance({}, w.owner)).rows.find((r) => r.account.code === code)
    ?.closing ?? 0n;
const close = async (counted: Record<string, bigint>) =>
  pos.closeShift(shiftId, { counted }, w.owner);

describe('in dollars', () => {
  it('the dollar price is the price: 50 $ settles it, and the books take exactly 50 $', async () => {
    const sale = await sellBoth([{ currency: 'USD', amount: 5_000n }]);
    expect(sale).toMatchObject({ total: 730_000n, totalBase: 5_000n, change: 0n });
    expect(sale.sameWay).toEqual({ method: 'CASH', currency: 'USD' });
    expect(await drawer()).toMatchObject({ USD: 5_000n, SYP: 0n });
    await close({ USD: 5_000n });
    expect(await balance('110102')).toBe(5_000n);
    expect(await balance('4101')).toBe(-5_000n);
    expect(await balance('5501')).toBe(0n);
    expect((await t.services.accounting.checkBooks(w.owner)).ok).toBe(true);
  });

  it('part in dollars and the rest in pounds; too little is refused', async () => {
    await expect(
      sellBoth([
        { currency: 'USD', amount: 2_000n },
        { currency: 'SYP', amount: 430_000n },
      ]),
    ).rejects.toMatchObject({ code: 'PAYMENT_TOO_LOW' });
    await expect(sellBoth([{ currency: 'USD', amount: 4_900n }])).rejects.toMatchObject({
      code: 'PAYMENT_TOO_LOW',
    });
    const sale = await sellBoth([
      { currency: 'USD', amount: 2_000n },
      { currency: 'SYP', amount: 440_000n },
    ]);
    expect(sale).toMatchObject({ change: 0n, sameWay: null });
    expect(await drawer()).toMatchObject({ USD: 2_000n, SYP: 440_000n });
  });

  it('a 100 $ note for 50 $: the pounds given back leave the drawer', async () => {
    const sale = await sellBoth([{ currency: 'USD', amount: 10_000n }]);
    expect(sale.change).toBe(720_000n);
    expect(await drawer()).toMatchObject({ USD: 10_000n, SYP: -720_000n });
  });

  it('comes back in dollars, a piece at a time, or in pounds when asked', async () => {
    const sale = await sellBoth([{ currency: 'USD', amount: 5_000n }]);
    const back = async (lineNo: number, sameWay: boolean) =>
      pos.refund(
        sale.id,
        { shiftId, lines: [{ lineNo, quantity: 1 }], reason: 'ما عجبه', sameWay },
        write(w.owner),
      );
    const first = await back(1, true);
    expect(first.payments).toMatchObject([{ currency: 'USD', amount: -2_000n }]);
    expect(first.totalBase).toBe(2_000n);
    expect(await drawer()).toMatchObject({ USD: 3_000n, SYP: 0n });
    expect((await back(2, false)).payments).toMatchObject([{ currency: 'SYP', amount: -440_000n }]);
  });
});

describe('Sham Cash', () => {
  it('goes to its own box, never the drawer, and the shift says how much to look for', async () => {
    const sale = await sellBoth([{ method: 'SHAM_CASH', currency: 'SYP', amount: 730_000n }]);
    expect(sale.sameWay).toEqual({ method: 'SHAM_CASH', currency: 'SYP' });
    await sellBoth([
      { method: 'SHAM_CASH', currency: 'SYP', amount: 300_000n },
      { currency: 'SYP', amount: 430_000n },
    ]);
    const shift = await pos.getShift(shiftId, w.owner);
    expect(shift.wallet).toEqual([{ currency: 'SYP', net: 1_030_000n, count: 2 }]);
    expect(await drawer()).toMatchObject({ SYP: 430_000n });

    await close({ SYP: 430_000n });
    expect(await balance('110107')).toBe(7_153n); // 10,300.00 at 144
    expect(await balance('110101')).toBe(2_986n);
    expect(await balance('5298')).toBe(0n);
    expect((await t.services.accounting.checkBooks(w.owner)).ok).toBe(true);
  });

  it('takes dollars too, and goes back out of the wallet', async () => {
    const sale = await sellBoth([{ method: 'SHAM_CASH', currency: 'USD', amount: 5_000n }]);
    const refund = await pos.refund(
      sale.id,
      {
        shiftId,
        lines: [
          { lineNo: 1, quantity: 1 },
          { lineNo: 2, quantity: 1 },
        ],
        reason: 'رجّعهن',
        sameWay: true,
      },
      write(w.owner),
    );
    expect(refund.payments).toMatchObject([
      { method: 'SHAM_CASH', currency: 'USD', amount: -5_000n },
    ]);
    expect((await pos.getShift(shiftId, w.owner)).wallet).toEqual([
      { currency: 'USD', net: 0n, count: 2 },
    ]);
    expect(await drawer()).toMatchObject({ USD: 0n, SYP: 0n });
  });

  it('is refused when switched off, offline, in lira, or as the way back of a cash sale', async () => {
    const paid = [{ method: 'SHAM_CASH' as const, currency: 'SYP' as const, amount: 730_000n }];
    await expect(
      sellBoth([{ method: 'SHAM_CASH', currency: 'TRY', amount: 1_000n }]),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      sellBoth(paid, {
        clientRef: crypto.randomUUID(),
        offline: {
          soldAt: new Date(),
          prices: [
            { variantId: w.x.id, unitPrice: 290_000n },
            { variantId: w.y.id, unitPrice: 440_000n },
          ],
          rates: { SYP: '144' },
        },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await pos.setWallet({ ...wallet, isActive: false }, w.owner);
    await expect(sellBoth(paid)).rejects.toMatchObject({ code: 'WALLET_OFF' });

    const cash = await sellBoth([{ currency: 'SYP', amount: 730_000n }]);
    await expect(
      pos.refund(
        cash.id,
        { shiftId, lines: [{ lineNo: 1, quantity: 1 }], reason: 'رجّعها', sameWay: true },
        write(w.owner),
      ),
    ).rejects.toMatchObject({ code: 'REFUND_WAY_NOT_POSSIBLE' });
  });

  it('only the owner says where the money goes; the till reads it', async () => {
    for (const role of ['manager', 'accountant', 'store_staff'])
      await expect(
        pos.setWallet(wallet, actorWith(w.owner, [...permissionsFor([role])])),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(
      pos.setWallet({ ...wallet, address: 'https://pay.example' }, w.owner),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await pos.wallet(cashier())).toEqual({ ...wallet, isActive: true });
  });
});

describe('sold for more than its price (ADR-037)', () => {
  const sellX = async (
    price: { currency: 'SYP' | 'USD'; amount: bigint } | undefined,
    payments: SaleInput['payments'],
    quantity = 1,
  ) =>
    pos.sell(
      { shiftId, lines: [{ variantId: w.x.id, quantity, ...(price ? { price } : {}) }], payments },
      write(cashier()),
    );

  it('a cashier sells at 3,500 what is 2,900: the receipt, the drawer and the refund follow', async () => {
    const sale = await sellX({ currency: 'SYP', amount: 350_000n }, [
      { currency: 'SYP', amount: 350_000n },
    ]);
    expect(sale).toMatchObject({ total: 350_000n, change: 0n });
    expect(sale.lines[0]).toMatchObject({ unitPrice: 350_000n, listPrice: 290_000n });
    expect(await drawer()).toMatchObject({ SYP: 350_000n });
    const back = await pos.refund(
      sale.id,
      { shiftId, lines: [{ lineNo: 1, quantity: 1 }], reason: 'رجّعها' },
      write(w.owner),
    );
    expect(back.total).toBe(350_000n);
    // The price itself did not move.
    expect((await pos.lookup(w.x.barcode, w.store.id, cashier())).price).toBe(290_000n);
  });

  it('in dollars: 25 $ is 25 $, or 3,600 ل.س', async () => {
    const own = { currency: 'USD' as const, amount: 2_500n };
    const dollars = await sellX(own, [{ currency: 'USD', amount: 2_500n }]);
    expect(dollars).toMatchObject({ total: 360_000n, totalBase: 2_500n, change: 0n });
    await expect(sellX(own, [{ currency: 'USD', amount: 2_000n }])).rejects.toMatchObject({
      code: 'PAYMENT_TOO_LOW',
    });
    const pounds = await sellX(own, [{ currency: 'SYP', amount: 720_000n }], 2);
    expect(pounds).toMatchObject({ total: 720_000n, change: 0n });
  });

  it('never for less, nor absurdly more, and its own price is not marked as more', async () => {
    const enough = [{ currency: 'SYP' as const, amount: 9_000_000n }];
    await expect(sellX({ currency: 'SYP', amount: 289_900n }, enough)).rejects.toMatchObject({
      code: 'PRICE_BELOW_LIST',
    });
    await expect(sellX({ currency: 'USD', amount: 1_999n }, enough)).rejects.toMatchObject({
      code: 'PRICE_BELOW_LIST',
    });
    await expect(sellX({ currency: 'SYP', amount: 2_900_100n }, enough)).rejects.toMatchObject({
      code: 'PRICE_TOO_HIGH',
    });
    expect(await t.db.posSale.count()).toBe(0);
    const same = await sellX({ currency: 'USD', amount: 2_000n }, [
      { currency: 'SYP', amount: 290_000n },
    ]);
    expect(same.lines[0]).toMatchObject({ unitPrice: 290_000n, listPrice: null });
  });
});

describe('several ways at once, and change either way (ADR-044)', () => {
  const paidOf = (sale: { payments: { method: string; currency: string; amount: bigint }[] }) =>
    Object.fromEntries(sale.payments.map((p) => [`${p.method} ${p.currency}`, p.amount]));

  it('dollars, pounds and the wallet on one bill, each in its own box, and nothing left over', async () => {
    // 50 $: 10 $ + 10 $ by wallet leave 30 $ = 4,400: 1,400 by wallet and 3,000 in cash.
    const sale = await sellBoth([
      { currency: 'USD', amount: 1_000n },
      { method: 'SHAM_CASH', currency: 'USD', amount: 1_000n },
      { method: 'SHAM_CASH', currency: 'SYP', amount: 140_000n },
      { currency: 'SYP', amount: 300_000n },
    ]);
    expect(sale).toMatchObject({ total: 730_000n, change: 0n, sameWay: null });
    expect(await drawer()).toMatchObject({ USD: 1_000n, SYP: 300_000n });
    expect((await pos.getShift(shiftId, w.owner)).wallet).toEqual([
      { currency: 'SYP', net: 140_000n, count: 1 },
      { currency: 'USD', net: 1_000n, count: 1 },
    ]);
    await close({ USD: 1_000n, SYP: 300_000n });
    // What was sold is what came in: 20 $, 1,400 ل.س (9.72 $) and 3,000 ل.س (20.83 $).
    expect(await balance('4101')).toBe(-(2_000n + 972n + 2_083n));
    expect(await balance('5501')).toBeGreaterThanOrEqual(-1n);
    expect(await balance('5501')).toBeLessThanOrEqual(1n);
    expect((await t.services.accounting.checkBooks(w.owner)).ok).toBe(true);
  });

  it('a 100 $ note, 40 $ back in dollars and the rest in pounds', async () => {
    const sale = await sellBoth([{ currency: 'USD', amount: 10_000n }], { changeUsd: 4_000n });
    expect(sale.change).toBe(144_000n);
    expect(paidOf(sale)).toEqual({ 'CASH USD': 6_000n });
    expect(sale.totalBase).toBe(5_000n);
    expect(await drawer()).toMatchObject({ USD: 6_000n, SYP: -144_000n });
  });

  it('more than the bill sent by wallet: the rest goes back from the drawer, in either money', async () => {
    const pounds = await sellBoth([{ method: 'SHAM_CASH', currency: 'USD', amount: 6_000n }]);
    expect(pounds.change).toBe(144_000n);
    const dollars = await sellBoth([{ method: 'SHAM_CASH', currency: 'USD', amount: 6_000n }], {
      changeUsd: 1_000n,
    });
    expect(dollars.change).toBe(0n);
    expect(paidOf(dollars)).toEqual({ 'SHAM_CASH USD': 6_000n, 'CASH USD': -1_000n });
    const shift = await pos.getShift(shiftId, w.owner);
    expect(shift.cash.find((c) => c.currency === 'USD')).toMatchObject({
      takings: 0n,
      change: 1_000n,
      refunds: 0n,
      expected: -1_000n,
    });
    // Cancelled, all of it goes back as it came, and the drawer is as it was.
    await pos.cancelSale(dollars.id, { shiftId, reason: 'بالغلط' }, write(w.owner));
    expect(await drawer()).toMatchObject({ USD: 0n, SYP: -144_000n });
  });

  it('never gives back more than there is, nor on a bill that is owed', async () => {
    await expect(
      sellBoth([{ currency: 'USD', amount: 6_000n }], { changeUsd: 1_100n }),
    ).rejects.toMatchObject({ code: 'PAYMENT_TOO_LOW' });
    await expect(
      sellBoth([{ currency: 'SYP', amount: 730_000n }], { changeUsd: 100n }),
    ).rejects.toMatchObject({ code: 'PAYMENT_TOO_LOW' });
    await expect(
      sellBoth([{ currency: 'USD', amount: 900_000n }], { changeUsd: 890_000n }),
    ).rejects.toMatchObject({ code: 'PAYMENT_TOO_HIGH' });
    await expect(
      sellBoth([], {
        changeUsd: 100n,
        account: { partyId: crypto.randomUUID(), currency: 'USD', amount: 5_000n },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await t.db.posSale.count()).toBe(0);
  });

  it('the difference of an exchange in dollars, or by wallet', async () => {
    const swapUp = async (payments: SaleInput['payments'], changeUsd = 0n) => {
      const sold = await pos.sell(
        {
          shiftId,
          lines: [{ variantId: w.x.id, quantity: 1 }],
          payments: [{ currency: 'SYP', amount: 290_000n }],
        },
        write(cashier()),
      );
      return pos.exchange(
        sold.id,
        {
          shiftId,
          lines: [{ lineNo: 1, quantity: 1 }],
          reason: 'القياس',
          items: [{ variantId: w.y.id, quantity: 1 }],
          payments: payments ?? [],
          changeUsd,
        },
        write(cashier()),
      );
    };
    // From 20 $ to 30 $: 10 $.
    expect((await swapUp([{ currency: 'USD', amount: 1_000n }])).change).toBe(0n);
    expect(await drawer()).toMatchObject({ USD: 1_000n, SYP: 290_000n });
    await swapUp([{ method: 'SHAM_CASH', currency: 'SYP', amount: 150_000n }]);
    await swapUp([{ currency: 'USD', amount: 2_000n }], 1_000n);
    expect(await drawer()).toMatchObject({ USD: 2_000n, SYP: 870_000n });
    await expect(swapUp([{ currency: 'USD', amount: 900n }])).rejects.toMatchObject({
      code: 'PAYMENT_TOO_LOW',
    });
  });
});

describe('a rate to take dollars at (ADR-048)', () => {
  const setRates = async (rate: string, buyRate?: string | null, actor = w.owner) =>
    t.services.rates.setShopRate({ rate, ...(buyRate === undefined ? {} : { buyRate }) }, actor);

  it('the prices stay, and pounds are given back for dollars at it', async () => {
    await setRates('144', '140');
    const exact = await sellBoth([{ currency: 'USD', amount: 5_000n }]);
    expect(exact).toMatchObject({ total: 730_000n, change: 0n });
    const over = await sellBoth([{ currency: 'USD', amount: 10_000n }]);
    expect(over.change).toBe(700_000n); // 50 $ at 140
    const back = await sellBoth([{ currency: 'USD', amount: 10_000n }], { changeUsd: 5_000n });
    expect(back.change).toBe(0n);
    expect(await drawer()).toMatchObject({ USD: 20_000n, SYP: -700_000n });
  });

  it('is at most the selling rate, not far under it, the owner’s alone, and never left unfit', async () => {
    for (const buy of ['145', '100', '14'])
      await expect(setRates('144', buy)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setRates('144', '140', cashier())).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(await t.services.rates.shopRate()).toMatchObject({ rate: '144', buyRate: '144' });
    await setRates('144', '140');
    expect(await setRates('145')).toMatchObject({ rate: '145', buyRate: '140' });
    expect(await setRates('139')).toMatchObject({ rate: '139', buyRate: '139' });
    await setRates('144', '140');
    expect(await setRates('144', null)).toMatchObject({ buyRate: '144' });
  });
});
