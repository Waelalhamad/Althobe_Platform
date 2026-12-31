import { expect, test } from '@playwright/test';
import { dollarsNeeded, poundsOwed, settle } from '../src/dollars';
import { api, productWithSizes } from './setup';

// ADR-044: one bill paid in dollars, pounds and Sham Cash together, the rest given back in either
// money, and the difference of an exchange paid the same ways. TEST database, owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';
const lira = (n: number) => BigInt(n) * 100n;
const usd = (n: number) => BigInt(Math.round(n * 100));

test('what is left, and what goes back, in either money', () => {
  const bill = { due: lira(7_300), dollars: usd(50), rate: '144' };
  expect(settle(bill, 0n, 0n).left).toEqual({ syp: lira(7_300), usd: usd(50) });
  expect(settle(bill, 0n, usd(30)).left).toEqual({ syp: lira(2_900), usd: usd(20) });
  // 2,900 ل.س is what 20 $ of it costs: 30 $ are left.
  expect(settle(bill, lira(2_900), 0n).left!.usd).toBe(usd(30));
  expect(settle(bill, lira(2_900), usd(30))).toEqual({ left: null, back: [] });
  expect(settle(bill, 0n, usd(100)).back).toEqual([
    { usd: 0n, syp: lira(7_200) },
    { usd: usd(50), syp: 0n },
  ]);
  expect(settle(bill, 0n, usd(50.5)).back).toEqual([{ usd: 0n, syp: lira(70) }]);
  // An exchange: 2,900 of it came back as a piece.
  expect(settle({ ...bill, already: lira(2_900) }, 0n, 0n).left!.usd).toBe(usd(30));
  // However it is paid: the dollars it says are enough, a cent less is not, and what goes back is never
  // more than there is.
  for (const [due, dollars] of [
    [7_300, 50],
    [29_000, 200],
    [4_321, 29.87],
  ] as const) {
    const b = { due: lira(due), dollars: usd(dollars), rate: '144' };
    for (let pounds = 0; pounds <= 40_000; pounds += 777) {
      const need = dollarsNeeded(b, lira(pounds));
      const owed = (d: bigint) => poundsOwed(b.due, b.dollars, d, b.rate);
      expect(owed(need) <= lira(pounds)).toBe(true);
      expect(owed(need - 1n) > lira(pounds)).toBe(true);
      for (const back of settle(b, lira(pounds), usd(40)).back) {
        expect(back.syp >= 0n).toBe(true);
        expect(owed(usd(40) - back.usd) + back.syp).toBe(lira(pounds));
      }
    }
  }
});

test('dollars, pounds and Sham Cash on one bill, and the change in either money', async ({
  page,
}) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  test.setTimeout(120_000);
  const n = Date.now().toString(36).toUpperCase();
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  const rq = page.request;
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '144' });
  await api(rq, 'PUT', '/retail/wallet', {
    address: '0123456789abcdef'.repeat(2),
    ownerName: 'محل التجربة',
    isActive: true,
  });
  const store = (await api<{ id: string; code: string }[]>(rq, 'GET', '/locations')).find(
    (l) => l.code === 'STORE',
  )!;
  const [small, large] = await productWithSizes(rq, `MIX-${n}`, `ثوب ${n}`, ['54', '56']);
  const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
    kind: 'OPENING',
    locationId: store.id,
  });
  for (const v of [small!, large!]) {
    await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
      barcode: v.barcode,
      scanId: crypto.randomUUID(),
    });
    await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${v.id}`, {
      quantity: 9,
      unitCost: { amount: '1000', currency: 'USD' },
    });
  }
  await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  // 20 $ = 2,900 ل.س, and 30 $ = 4,400.
  await api(rq, 'POST', '/variants/prices', { variantIds: [small!.id], retailUsd: '2000' });
  await api(rq, 'POST', '/variants/prices', { variantIds: [large!.id], retailUsd: '3000' });

  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  const scanner = page.getByLabel('الباركود');
  await expect(start.or(scanner)).toBeVisible();
  if (await start.isVisible()) await start.click();
  await expect(scanner).toBeFocused();
  const scan = async (v: { barcode: string }) => {
    await page.keyboard.type(v.barcode, { delay: 5 });
    await page.keyboard.press('Enter');
  };
  interface Sold {
    id: string;
    total: string;
    totalBase: string;
    change: string;
    payments: { method: string; currency: string; amount: string }[];
  }
  const last = async (v: { barcode: string }) =>
    (await api<Sold[]>(rq, 'GET', `/retail/sales?barcode=${v.barcode}&locationId=${store.id}`))[0]!;
  const paidOf = (sale: Sold) =>
    Object.fromEntries(sale.payments.map((p) => [`${p.method} ${p.currency}`, p.amount]));
  const done = page.getByRole('dialog', { name: 'تم البيع' });
  const nextCustomer = async () => {
    await done.getByRole('button', { name: 'زبون جديد' }).click();
    await expect(scanner).toBeFocused();
  };
  const mixed = page.getByRole('dialog', { name: 'دفع بأكتر من طريقة' });
  const status = mixed.getByRole('status');
  const way = (name: string) => mixed.getByRole('button', { name, exact: false }).first();
  const arrived = mixed.getByRole('button', { name: /وصل المبلغ|اضغط مرة أخرى/ });
  const paid = mixed.getByRole('button', { name: /تم الدفع/ });

  // ── 50 $: 10 $ in hand, 1,000 ل.س by wallet, and the rest in pounds ──────────────────────────
  await scan(small!);
  await scan(large!);
  await expect(page.getByText('المطلوب · 2 قطعة')).toBeVisible();
  await page.getByRole('button', { name: '🔀 أكتر من طريقة' }).click();
  await expect(paid).toBeDisabled();
  await page.keyboard.type('10');
  await expect(status).toContainText('5,800 ل.س');
  await expect(status).toContainText('40 $');
  await way('📱 شام كاش ليرة').click();
  await page.keyboard.type('1000');
  await expect(status).toContainText('4,800 ل.س');
  await expect(mixed.getByRole('img', { name: 'رمز شام كاش' })).toBeVisible();
  await mixed.getByRole('button', { name: 'الباقي 💵 كاش ليرة' }).click();
  await expect(status).toContainText('المبلغ كامل');
  await page.screenshot({ path: '/tmp/mix-three.png' });
  await arrived.click();
  await arrived.click();
  await expect(done).toBeVisible();
  await page.screenshot({ path: '/tmp/mix-done.png' });
  const three = await last(small!);
  expect(three.change).toBe('0');
  expect(paidOf(three)).toEqual({
    'CASH USD': '1000',
    'SHAM_CASH SYP': '100000',
    'CASH SYP': '480000',
  });
  await nextCustomer();

  // ── 20 $ paid with 50 $: pounds go back, or dollars, as the cashier says ─────────────────────
  for (const [choice, change, usdIn] of [
    ['4,320 ل.س', '432000', '5000'],
    ['30 $', '0', '2000'],
  ] as const) {
    await scan(small!);
    await page.getByRole('button', { name: '🔀 أكتر من طريقة' }).click();
    await page.keyboard.type('50');
    await expect(status).toContainText('كيف رجّعتله الباقي؟');
    await expect(paid).toBeDisabled();
    await status.getByRole('button', { name: choice, exact: true }).click();
    await page.screenshot({ path: '/tmp/mix-change.png' });
    await paid.click();
    await expect(done).toBeVisible();
    const sale = await last(small!);
    expect([sale.change, paidOf(sale)]).toEqual([change, { 'CASH USD': usdIn }]);
    await nextCustomer();
  }

  // ── 40 $ sent by wallet for 30 $: 10 $ go back from the drawer ───────────────────────────────
  await scan(large!);
  await page.getByRole('button', { name: '🔀 أكتر من طريقة' }).click();
  await way('📱 شام كاش دولار').click();
  await page.keyboard.type('45');
  // A key too many is taken back.
  await page.keyboard.press('Backspace');
  await page.keyboard.type('0');
  await status.getByRole('button', { name: '10 $', exact: true }).click();
  await arrived.click();
  await arrived.click();
  await expect(done.getByText('رجّعله 10 $')).toBeVisible();
  const over = await last(large!);
  expect(paidOf(over)).toEqual({ 'SHAM_CASH USD': '4000', 'CASH USD': '-1000' });
  await nextCustomer();

  // ── Begun in dollars, finished in another way; and a piece scanned meanwhile is not money ────
  await scan(large!);
  await page.getByRole('button', { name: '💵 دولار' }).click();
  const dollars = page.getByRole('dialog', { name: 'الدفع بالدولار' });
  await dollars.getByRole('button', { name: 'مبلغ تاني' }).click();
  await page.keyboard.type('10');
  await dollars.getByRole('button', { name: 'بيكمّل بطريقة تانية' }).click();
  await expect(way('💵 كاش دولار')).toContainText('10 $');
  await mixed.getByRole('button', { name: 'الباقي 📱 شام كاش دولار' }).click();
  await expect(way('📱 شام كاش دولار')).toContainText('20 $');
  await scan(small!);
  await expect(mixed).toBeHidden();
  await expect(page.getByText('المطلوب · 2 قطعة')).toBeVisible();
  await page.getByRole('button', { name: '✓ دفع المبلغ كامل' }).click();
  await nextCustomer();

  // ── An exchange from 20 $ to 30 $: the 10 $ between them, in dollars ─────────────────────────
  await page.goto(`/pos/return?saleId=${(await last(small!)).id}`);
  const more = page.getByRole('button', { name: new RegExp(`^أكتر: ثوب ${n} · 54`) });
  await more.click();
  await page.getByRole('button', { name: 'القياس', exact: true }).click();
  await page
    .getByRole('button', { name: /استبدال/ })
    .first()
    .click();
  await page.getByLabel('باركود القطعة الجديدة').fill(large!.barcode);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /بيدفع الفرق بطريقة تانية/ }).click();
  await expect(mixed).toContainText('10 $');
  await page.keyboard.type('10');
  await expect(status).toContainText('المبلغ كامل');
  await page.screenshot({ path: '/tmp/mix-exchange.png' });
  await paid.click();
  await expect(page.getByText('إيصال استبدال')).toBeVisible();
  await expect(page.getByText('دفع كاش دولار')).toBeVisible();
  await page.screenshot({ path: '/tmp/mix-exchange-paper.png', fullPage: true });
});
