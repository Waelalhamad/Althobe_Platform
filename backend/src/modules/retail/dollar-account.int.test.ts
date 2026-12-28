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

// ADR-038: selling on the account of a customer kept in dollars. Neon test database. At 144 ل.س to
// the dollar X is 20 $ = 2,900.00 and Y is 30 $ = 4,400.00.

const t = createTestContext();
const { retail: pos, parties, accounting, rates } = t.services;
let w: World;
let shiftId: string;
let customer: string;

beforeEach(async () => {
  w = await t.reset();
  await accounting.installChart();
  await rates.setRate({ currency: 'SYP', rate: '144' }, w.owner);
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
  shiftId = (await pos.openShift({ locationId: w.store.id, opening: {} }, w.owner)).id;
  customer = (
    await parties.createParty(
      { kind: 'CUSTOMER', nameAr: 'عبدالقادر', currency: 'USD', branch: 'SY' },
      w.owner,
    )
  ).id;
});
afterAll(async () => t.close());

const cashier = () => actorWith(w.owner, [PERMISSIONS.retail.sell, PERMISSIONS.inventory.view]);
/** X and Y together: 50 $, or 7,300 ل.س; `usd` cents of it owed. */
const sellBoth = async (
  usd: bigint,
  payments: SaleInput['payments'] = [],
  over: Partial<SaleInput> = {},
) =>
  pos.sell(
    {
      shiftId,
      lines: [
        { variantId: w.x.id, quantity: 1 },
        { variantId: w.y.id, quantity: 1 },
      ],
      payments,
      account: { partyId: customer, currency: 'USD', amount: usd },
      ...over,
    },
    write(cashier()),
  );
const owed = async () => (await parties.getParty(customer, w.owner)).balance;
const drawer = async () =>
  Object.fromEntries(
    (await pos.getShift(shiftId, w.owner)).cash.map((c) => [c.currency, c.expected]),
  );
const balance = async (code: string) =>
  (await accounting.trialBalance({}, w.owner)).rows.find((r) => r.account.code === code)?.closing ??
  0n;
/** The drawer closes on what it should hold; the books agree, with no exchange difference. */
const closesClean = async () => {
  const counted = await drawer();
  await pos.closeShift(shiftId, { counted }, w.owner);
  expect((await accounting.checkBooks(w.owner)).ok).toBe(true);
  expect(await balance('1103')).toBe(await owed());
  expect((await parties.summary(w.owner)).books.receivable.unassigned).toBe(0n);
  const fx = (await accounting.listAccounts(w.owner)).find((a) => a.systemRole === 'FX_REALIZED')!;
  expect(await balance(fx.code)).toBe(0n);
};
const back = (...lineNos: number[]) => ({
  shiftId,
  lines: lineNos.map((lineNo) => ({ lineNo, quantity: 1 })),
  reason: 'المقاس',
});

describe('on account in dollars', () => {
  it('owes the dollar prices to the cent, and still does when the pound falls', async () => {
    const sale = await sellBoth(5_000n);
    expect(sale).toMatchObject({
      total: 730_000n,
      totalBase: 5_000n,
      onAccount: 730_000n,
      onAccountUsd: 5_000n,
      change: 0n,
      sameWay: null,
    });
    expect(await owed()).toBe(5_000n);
    expect(await drawer()).toMatchObject({ SYP: 0n, USD: 0n });
    await rates.setRate({ currency: 'SYP', rate: '200' }, w.owner);
    expect(await owed()).toBe(5_000n);
    await closesClean();
  });

  it('part paid in dollars, or in pounds by their share of the bill', async () => {
    expect(await sellBoth(3_000n, [{ currency: 'USD', amount: 2_000n }])).toMatchObject({
      onAccountUsd: 3_000n,
      onAccount: 438_000n,
      change: 0n,
    });
    // Half the pounds pay half the dollars.
    expect(await sellBoth(2_500n, [{ currency: 'SYP', amount: 365_000n }])).toMatchObject({
      onAccountUsd: 2_500n,
      onAccount: 365_000n,
      change: 0n,
    });
    expect(await owed()).toBe(5_500n);
    expect(await drawer()).toMatchObject({ SYP: 365_000n, USD: 2_000n });
    await closesClean();
  });

  it('refuses another amount than what is left, nothing left, and the other currency', async () => {
    await expect(sellBoth(4_900n)).rejects.toMatchObject({
      code: 'ACCOUNT_AMOUNT_CHANGED',
      details: { shown: 4_900n, right: 5_000n },
    });
    await expect(sellBoth(1n, [{ currency: 'USD', amount: 5_000n }])).rejects.toMatchObject({
      code: 'ACCOUNT_AMOUNT_CHANGED',
    });
    await expect(
      sellBoth(0n, [], { account: { partyId: customer, amount: 730_000n } }),
    ).rejects.toMatchObject({ code: 'PARTY_NOT_USABLE' });
    expect(await owed()).toBe(0n);
  });

  it('a manager’s discount takes its dollars off', async () => {
    // 1,440 ل.س off is 10 $.
    const sale = await pos.sell(
      {
        shiftId,
        lines: [
          { variantId: w.x.id, quantity: 1 },
          { variantId: w.y.id, quantity: 1 },
        ],
        discount: 144_000n,
        payments: [],
        account: { partyId: customer, currency: 'USD', amount: 4_000n },
      },
      write(w.owner),
    );
    expect(sale.onAccountUsd).toBe(4_000n);
    await closesClean();
  });

  it('pieces brought back come off the account in dollars, whatever the rate is now', async () => {
    const sale = await sellBoth(5_000n);
    await rates.setRate({ currency: 'SYP', rate: '200' }, w.owner);
    const first = await pos.refund(sale.id, back(1), write(w.owner));
    // 2,900 of 7,300 ل.س is 19.86 $, but a piece of 20 $ takes 20 $ off; the last one, what is left.
    expect(first).toMatchObject({ onAccountUsd: 2_000n, payments: [] });
    expect(await owed()).toBe(3_000n);
    await pos.refund(sale.id, back(2), write(w.owner));
    expect(await owed()).toBe(0n);
    expect(await drawer()).toMatchObject({ SYP: 0n, USD: 0n });
    await closesClean();
  });

  it('part paid in cash: the account is cleared first, then pounds from the drawer', async () => {
    const sale = await sellBoth(2_500n, [{ currency: 'SYP', amount: 365_000n }]);
    const all = await pos.refund(sale.id, back(1, 2), write(w.owner));
    expect(all).toMatchObject({ onAccountUsd: 2_500n });
    expect(all.payments).toMatchObject([{ currency: 'SYP', amount: -365_000n }]);
    expect(await owed()).toBe(0n);
    await closesClean();
  });

  it('an exchange moves only the account, by the dollar prices', async () => {
    const sale = await sellBoth(2_000n, [], { lines: [{ variantId: w.x.id, quantity: 1 }] });
    await rates.setRate({ currency: 'SYP', rate: '200' }, w.owner);
    const same = await pos.exchange(
      sale.id,
      { ...back(1), items: [{ variantId: w.x.id, quantity: 1 }] },
      write(cashier()),
    );
    expect(same.onAccountUsd).toBe(2_000n);
    expect(await owed()).toBe(2_000n);
    await pos.exchange(
      same.id,
      { ...back(1), items: [{ variantId: w.y.id, quantity: 1 }] },
      write(cashier()),
    );
    expect(await owed()).toBe(3_000n);
    expect(await drawer()).toMatchObject({ SYP: 0n, USD: 0n });
    await closesClean();
  });
});
