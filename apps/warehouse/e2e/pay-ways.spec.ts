import { expect } from '@playwright/test';
import {
  dollarsDue,
  dollarTenders,
  leftInDollars,
  withPercent,
  poundsOwed,
  shopPounds,
} from '../src/dollars';
import { api, productWithSizes, test } from './setup';

// ADR-036: a bill paid in dollars at its dollar price, and one sent to the shop's Sham Cash wallet,
// seen on the shift apart from the drawer, and given back the way it was paid. TEST database.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';
const ADDRESS = '0123456789abcdef'.repeat(2);

test('the till counts dollars as the server does', () => {
  const lira = (n: number) => BigInt(n) * 100n;
  const usd = (n: number) => BigInt(Math.round(n * 100));
  const cart = [
    { priceUsd: '2000', price: '290000', quantity: 1 },
    { priceUsd: '3000', price: '440000', quantity: 1 },
  ];
  expect(dollarsDue(cart, lira(7_300), '144')).toBe(usd(50));
  expect(dollarsDue(cart, lira(7_156), '144')).toBe(usd(49)); // 144 ل.س off
  expect(dollarsDue([{ priceUsd: null, price: '144000', quantity: 2 }], lira(2_880), '144')).toBe(
    usd(20),
  );
  // The same cases as pos-money.unit.test.ts.
  const owed = (paid: number) => poundsOwed(lira(7_300), usd(50), usd(paid), '144');
  expect([owed(50), owed(0), owed(20), owed(49), owed(100)]).toEqual(
    [0, 7_300, 4_400, 200, -7_200].map(lira),
  );
  expect(poundsOwed(lira(7_300), usd(49.3), usd(50), '144')).toBe(-lira(100));
  expect([20, 25, 200 / 1.44].map((n) => shopPounds(usd(n), '144'))).toEqual(
    [2_900, 3_600, 20_100].map(lira),
  );
  // ADR-038, the same cases as pos-money.unit.test.ts.
  const left = (pounds: number, dollars: number) =>
    leftInDollars(lira(7_300), usd(50), lira(pounds), usd(dollars));
  expect([left(0, 0), left(0, 20), left(3_650, 0), left(3_650, 25)]).toEqual(
    [50, 30, 25, 0].map(usd),
  );
  // ADR-037: a percentage on top, up to a cent, or to 100 ل.س.
  expect(withPercent({ price: '290000', priceUsd: '2000' }, 10)).toEqual({
    currency: 'USD',
    amount: '2200',
  });
  expect(withPercent({ price: '290000', priceUsd: '2555' }, 7).amount).toBe('2734');
  expect(withPercent({ price: '290000', priceUsd: null }, 10)).toEqual({
    currency: 'SYP',
    amount: '320000',
  });
  expect(dollarTenders(usd(47))).toEqual([usd(50), usd(100)]);
  expect(dollarTenders(usd(20))).toEqual([usd(30), usd(50), usd(100)]);
});

test('pay in dollars, then by Sham Cash, and give each back its own way', async ({ page }) => {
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
  await api(rq, 'PUT', '/rates/shop', { rate: '144', buyRate: null });
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const [piece] = await productWithSizes(rq, `PAY-${n}`, `ثوب ${n}`, ['56']);
  for (const kind of ['OPENING', 'TRANSFER'] as const) {
    const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
      kind,
      locationId: wh1.id,
      ...(kind === 'TRANSFER' ? { toLocationId: store.id } : {}),
    });
    await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
      barcode: piece!.barcode,
      scanId: crypto.randomUUID(),
    });
    await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${piece!.id}`, {
      quantity: 9,
      ...(kind === 'OPENING' ? { unitCost: { amount: '1000', currency: 'USD' } } : {}),
    });
    await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  }
  // 20 $: 2,880 ل.س, charged as 2,900.
  await api(rq, 'POST', '/variants/prices', { variantIds: [piece!.id], retailUsd: '2000' });

  // ── The owner sets the wallet: the QR code shows before it is saved ─────────────────────────
  await page.goto('/settings/sham-cash');
  await page.getByLabel('عنوان المحفظة').fill(ADDRESS);
  await page.getByLabel('اسم صاحب الحساب').fill('محل التجربة');
  await expect(page.getByRole('img', { name: 'رمز شام كاش' })).toBeVisible();
  await page.getByRole('checkbox').check();
  const save = page.getByRole('button', { name: /^حفظ$|اضغط مرة أخرى/ });
  await save.click();
  await save.click();
  await expect(page.getByText('انحفظ، والكاشير بيستعمله من هلق')).toBeVisible();

  // ── The till ────────────────────────────────────────────────────────────────────────────────
  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  const scanner = page.getByLabel('الباركود');
  await expect(start.or(scanner)).toBeVisible();
  if (await start.isVisible()) await start.click();
  await expect(scanner).toBeFocused();
  const scan = async () => {
    await page.keyboard.type(piece!.barcode, { delay: 5 });
    await page.keyboard.press('Enter');
  };
  const last = async () =>
    (
      await api<
        {
          id: string;
          total: string;
          totalBase: string;
          change: string;
          shiftId: string;
          payments: { method: string; currency: string; amount: string }[];
        }[]
      >(rq, 'GET', `/retail/sales?barcode=${piece!.barcode}&locationId=${store.id}`)
    )[0]!;
  const doneBox = page.getByRole('dialog', { name: 'تم البيع' });
  const nextCustomer = async () => {
    await doneBox.getByRole('button', { name: 'زبون جديد' }).click();
    await expect(scanner).toBeFocused();
  };

  // ── In dollars. A piece scanned while the payment is open goes on the bill, not in the money ─
  await scan();
  await page.getByRole('button', { name: '💵 دولار' }).click();
  const dollars = page.getByRole('dialog', { name: 'الدفع بالدولار' });
  await expect(dollars.getByText('✓ المبلغ كامل، ما في باقي')).toBeVisible();
  await dollars.getByRole('button', { name: 'مبلغ تاني' }).click();
  await scan();
  await expect(dollars).toBeHidden();
  await expect(page.getByText('المطلوب · 2 قطعة')).toBeVisible();

  // 40 $; the customer has 30, and the rest is in pounds.
  await page.getByRole('button', { name: '💵 دولار' }).click();
  await dollars.getByRole('button', { name: 'مبلغ تاني' }).click();
  await page.keyboard.type('30');
  await expect(dollars.getByRole('status')).toContainText('وبيكمّل بالليرة');
  await expect(dollars.getByRole('status')).toContainText('1,480 ل.س');
  // A 100 $ note: the till asks how the rest was given back.
  await dollars.getByRole('button', { name: '100 $', exact: true }).click();
  const confirm = dollars.getByRole('button', { name: /تم الدفع/ });
  await expect(confirm).toBeDisabled();
  await dollars.getByRole('button', { name: '60 $', exact: true }).click();
  await page.screenshot({ path: 'e2e/screenshots/pay-dollars.png' });
  await confirm.click();
  await expect(doneBox.getByText('دفع: 40 $')).toBeVisible();
  const inDollars = await last();
  expect(inDollars).toMatchObject({
    total: '580000',
    totalBase: '4000',
    change: '0',
    payments: [{ method: 'CASH', currency: 'USD', amount: '4000' }],
  });
  await nextCustomer();

  // ── Sham Cash: part of it sent, the rest in cash ────────────────────────────────────────────
  await scan();
  await page.getByRole('button', { name: '📱 شام كاش' }).click();
  const sham = page.getByRole('dialog', { name: 'الدفع بشام كاش' });
  await expect(sham.getByText('محل التجربة')).toBeVisible();
  await expect(sham.getByRole('status')).toContainText('2,900 ل.س');
  await page.screenshot({ path: 'e2e/screenshots/pay-sham-cash.png' });
  await sham.getByRole('button', { name: 'بيحوّل قسم، والباقي كاش' }).click();
  await page.keyboard.type('9000');
  const arrived = sham.getByRole('button', { name: /وصل المبلغ|اضغط مرة أخرى/ });
  await expect(arrived).toBeDisabled(); // more than the bill
  await sham.getByRole('button', { name: 'بيحوّل المبلغ كامل' }).click();
  await arrived.click();
  await arrived.click();
  await expect(doneBox.getByText('شام كاش: 2,900 ل.س')).toBeVisible();
  await expect(doneBox.getByText('أعطاك أكتر؟')).toBeHidden(); // no notes changed hands
  const sent = await last();
  expect(sent.payments).toMatchObject([{ method: 'SHAM_CASH', currency: 'SYP', amount: '290000' }]);
  await nextCustomer();

  // ── Sold for more than its price: for this bill only, and never for less (ADR-037) ───────────
  await scan();
  await page.getByRole('button', { name: /المزيد/ }).click();
  await page.getByRole('button', { name: /بيع بسعر أعلى/ }).click();
  const raise = page.getByRole('dialog', { name: 'بيع بسعر أعلى' });
  const put = raise.getByRole('button', { name: '✓ حط هالسعر' });
  await page.keyboard.type('2000');
  await expect(raise.getByText(/أقل من سعرها/)).toBeVisible();
  await expect(put).toBeDisabled();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  // 10 % on 20 $ is 22 $: 3,168 ل.س, charged as 3,200.
  await raise.getByRole('button', { name: '٪ نسبة' }).click();
  await raise.getByRole('button', { name: '+10%' }).click();
  await expect(raise.getByText(/سعرها صار 3,200 ل.س \(22 \$\)/)).toBeVisible();
  await expect(raise.getByText('زيادة 300 ل.س')).toBeVisible();
  await page.screenshot({ path: '/tmp/percent.png' });
  await raise.getByRole('button', { name: 'بالليرة' }).click();
  await page.keyboard.type('3500');
  await expect(raise.getByText('زيادة 600 ل.س')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/raise-price.png' });
  await put.click();
  await expect(page.getByText('⬆ سعرها 2,900 ل.س')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/raised.png' });
  await page.getByRole('button', { name: '✓ دفع المبلغ كامل' }).click();
  await expect(doneBox.getByText('3,500 ل.س').first()).toBeVisible();
  expect(await last()).toMatchObject({
    total: '350000',
    lines: [{ unitPrice: '350000', listPrice: '290000' }],
  });
  await nextCustomer();
  await scan();
  await expect(page.getByText('2,900 ل.س').first()).toBeVisible(); // the price did not move
  await page.getByRole('button', { name: 'احذف' }).click();

  // ── Each goes back its own way ──────────────────────────────────────────────────────────────
  const refund = async (saleId: string, pick: () => Promise<void>, shows: string) => {
    await page.goto(`/pos/return?saleId=${saleId}`);
    await expect(page.getByText('شو رجع؟')).toBeVisible();
    await pick();
    await page.getByRole('button', { name: 'القياس', exact: true }).click();
    await page.getByRole('button', { name: /رجّع المصاري|إرجاع المصاري/ }).click();
    await expect(page.getByText(shows).first()).toBeVisible();
    await page.screenshot({ path: 'e2e/screenshots/refund-way.png', fullPage: true });
    const back = page.getByRole('button', { name: /تأكيد الإرجاع|اضغط مرة أخرى/ });
    await back.click();
    await back.click();
    await expect(page.getByText('إيصال مرتجع')).toBeVisible();
  };
  await refund(
    inDollars.id,
    async () => page.getByRole('button', { name: /^أكتر:/ }).click(),
    'رجّعله 20 $',
  );
  await expect(page.getByText('رجع كاش دولار')).toBeVisible();
  await refund(sent.id, async () => Promise.resolve(), 'رجّعله 2,900 ل.س');
  await expect(page.getByText('رجع شام كاش ليرة')).toBeVisible();

  // ── The shift: dollars in the drawer, the wallet beside it ──────────────────────────────────
  await page.goto(`/pos/shifts/${sent.shiftId}`);
  await expect(page.getByRole('heading', { name: '📱 شام كاش' })).toBeVisible();
  await expect(page.getByText('مبيعات هالوردية')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/shift-ways.png', fullPage: true });
  const shift = await api<{
    cash: { currency: string; takings: string; refunds: string }[];
    wallet: { currency: string; net: string; count: number }[];
  }>(rq, 'GET', `/retail/shifts/${sent.shiftId}`);
  const usd = shift.cash.find((c) => c.currency === 'USD')!;
  expect(BigInt(usd.takings) - BigInt(usd.refunds)).toBeGreaterThanOrEqual(2_000n);
  expect(shift.wallet.find((v) => v.currency === 'SYP')).toBeDefined();
});
