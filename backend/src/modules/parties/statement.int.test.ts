import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../shared/permissions.js';
import { actorWith, createTestContext, USD, write, type World } from '../../../test/helpers.js';
import { businessDate } from '../accounting/posting.js';
import type { VariantView } from '../catalogue/catalogue.service.js';

// ADR-040: statements of account to send, payments written later, and balances agreed on.

const t = createTestContext();
const { parties, scanSessions: sessions, accounting: books, costs } = t.services;
let w: World;
let haik: string;
const day = (back: number) => businessDate(new Date(Date.now() - back * 86_400_000));

beforeEach(async () => {
  w = await t.reset();
  await books.installChart();
  haik = (
    await parties.createParty({ kind: 'SUPPLIER', nameAr: 'محمد الحايك', currency: 'USD' }, w.owner)
  ).id;
});
afterAll(async () => t.close());

async function receive(lines: [VariantView, number, number][], partyId = haik) {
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
const pay = async (amount: bigint, over: object = {}) =>
  parties.settle(haik, { byOwner: true, amount, ...over }, write(w.owner));
const statement = async (query: object = {}) => parties.statement(haik, query, w.owner);
const balance = async () => (await parties.getParty(haik, w.owner)).balance;
const closing = async (code: string) =>
  (await books.trialBalance({}, w.owner)).rows.find((r) => r.account.code === code)?.closing ?? 0n;
/** What the statement ends on is what the account and the books say. */
const agrees = async () => {
  const s = await statement();
  expect(s.closing).toBe(await balance());
  expect(s.opening + s.owed - s.settled).toBe(s.closing);
  expect((await parties.summary(w.owner)).books.payable.unassigned).toBe(0n);
  return s;
};

describe('a supplier’s statement', () => {
  it('shows goods once, at their right cost, with nothing of how the books got there', async () => {
    const first = await receive([[w.x, 5, 1]]);
    await receive([[w.y, 3, 1]]);
    await costs.adjustCosts(
      {
        batchId: randomUUID(),
        reason: 'كلف حسام',
        locationIds: [w.wh1.id],
        items: [{ productId: w.x.product.id, unitCost: '4700' }],
      },
      write(w.owner),
    );
    // Before the debt follows the cost, the statement says what is owed today: 8 $.
    expect(await agrees()).toMatchObject({ closing: 800n });
    await parties.recostBills(haik, { reason: 'كلف حسام' }, write(w.owner));
    await parties.correctReceipt(
      first,
      { changes: [{ variantId: w.x.id, quantity: 4 }], reason: 'قطعة زيادة' },
      write(w.owner),
    );
    const s = await agrees();
    expect(s.rows).toMatchObject([
      { kind: 'GOODS', text: w.x.product.nameAr, quantity: 7, amount: 32_900n, balance: 32_900n },
    ]);
    expect(s.rows[0]!.items).toMatchObject([{ quantity: 7, unit: 4_700n, amount: 32_900n }]);
    expect(
      JSON.stringify(s.rows, (_, v: unknown) => (typeof v === 'bigint' ? `${v}` : v)),
    ).not.toContain('حسام');
  });

  it('a receipt moved away leaves no trace, and is on the right supplier’s as it came', async () => {
    const saeed = await parties.createParty(
      { kind: 'SUPPLIER', nameAr: 'سعيد', currency: 'USD' },
      w.owner,
    );
    const id = await receive([[w.x, 2, 7]]);
    await parties.moveReceipts(
      haik,
      { toPartyId: saeed.id, sessionIds: [id], reason: 'المورد الغلط' },
      write(w.owner),
    );
    expect((await agrees()).rows).toEqual([]);
    expect(await parties.statement(saeed.id, {}, w.owner)).toMatchObject({
      closing: 1_400n,
      rows: [{ kind: 'GOODS', quantity: 2, amount: 1_400n }],
    });
  });
});

describe('payments written later', () => {
  it('from the owner’s own money, on the day they were made', async () => {
    await receive([[w.x, 10, 10]]);
    await pay(3_000n, { paidOn: day(20), note: 'كاش' });
    expect(await balance()).toBe(7_000n);
    // Nothing left a box: the owner put it in.
    expect(await closing('3201')).toBe(-3_000n);
    const s = await agrees();
    expect(s.from).toBe(day(20));
    expect(s.rows).toMatchObject([
      { kind: 'PAYMENT', date: day(20), text: 'كاش', amount: -3_000n, balance: -3_000n },
      { kind: 'GOODS', amount: 10_000n, balance: 7_000n },
    ]);
    // A period opens on what was before it.
    expect(await statement({ from: day(5) })).toMatchObject({
      opening: -3_000n,
      owed: 10_000n,
      settled: 0n,
      closing: 7_000n,
    });
    expect(await statement({ to: day(5) })).toMatchObject({ closing: -3_000n });

    await expect(pay(100n, { paidOn: day(-2) })).rejects.toMatchObject({ code: 'DATE_IN_FUTURE' });
    await expect(pay(100n, { byOwner: false })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('one written by mistake is undone, once, and the statement shows neither', async () => {
    await receive([[w.x, 10, 10]]);
    await pay(3_000n);
    const paid = (await parties.getParty(haik, w.owner)).entries.find((e) => e.kind === 'PAYMENT')!;
    const undo = async (id = paid.id) =>
      parties.undoPayment(haik, id, { reason: 'المبلغ غلط' }, write(w.owner));
    await undo();
    expect(await balance()).toBe(10_000n);
    expect(await closing('3201')).toBe(0n);
    expect((await agrees()).rows).toHaveLength(1);
    await expect(undo()).rejects.toMatchObject({ code: 'PAYMENT_NOT_UNDOABLE' });
    const bill = (await parties.getParty(haik, w.owner)).entries.find((e) => e.kind === 'BILL')!;
    await expect(undo(bill.id)).rejects.toMatchObject({ code: 'PAYMENT_NOT_UNDOABLE' });
  });
});

describe('a balance agreed on', () => {
  it('opens the next statement; what is written later about before it shows for itself', async () => {
    await receive([[w.x, 10, 1]]);
    const through = day(0);
    const confirm = async (balance: string, ctx = write(w.owner)) =>
      parties.confirmStatement(haik, { through, balance }, ctx);
    await expect(confirm('900')).rejects.toMatchObject({ code: 'STATEMENT_CHANGED' });
    await confirm('1000');
    expect(await agrees()).toMatchObject({
      opening: 1_000n,
      rows: [],
      confirmation: { through, balance: 1_000n, by: 'المالك' },
    });

    // The same day, after agreeing: more goods, an old payment, and a cost put right.
    await receive([[w.y, 1, 50]]);
    await pay(300n, { paidOn: day(9) });
    await costs.adjustCosts(
      {
        batchId: randomUUID(),
        reason: 'كلفة',
        locationIds: [w.wh1.id],
        items: [{ variantId: w.x.id, unitCost: '200' }],
      },
      write(w.owner),
    );
    await parties.recostBills(haik, { reason: 'كلفة' }, write(w.owner));
    const s = await agrees();
    expect(s.opening).toBe(1_000n);
    expect(s.rows.map((r) => [r.kind, r.amount])).toEqual([
      ['ADJUSTMENT', 1_000n],
      ['PAYMENT', -300n],
      ['GOODS', 5_000n],
    ]);

    const reader = actorWith(w.owner, [PERMISSIONS.parties.read]);
    await expect(confirm('1', write(reader))).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect((await parties.statement(haik, {}, reader)).closing).toBe(6_700n);
  });
});

describe('a customer pays their debt by Sham Cash (ADR-042)', () => {
  it('into the wallet, in its dollars or its pounds, and says so on the statement', async () => {
    await t.services.rates.setRate({ currency: 'SYP', rate: '144' }, w.owner);
    const { id } = await parties.createParty(
      { kind: 'CUSTOMER', nameAr: 'عبدالقادر', currency: 'USD' },
      w.owner,
    );
    const collect = async (over: object) => parties.settle(id, over, write(w.owner));
    expect((await collect({ wallet: 'USD', amount: 2_000n })).balance).toBe(-2_000n);
    // 1,440 ل.س at 144 is 10 $.
    expect((await collect({ wallet: 'SYP', amount: 144_000n, note: 'أول دفعة' })).balance).toBe(
      -3_000n,
    );
    expect(await closing('110107')).toBe(1_000n);
    expect(await closing('110108')).toBe(2_000n);
    expect((await parties.statement(id, {}, w.owner)).rows.map((r) => r.text)).toEqual([
      'شام كاش',
      'شام كاش — أول دفعة',
    ]);
    await expect(collect({ wallet: 'USD', byOwner: true, amount: 1n })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});
