import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// ADR-038: a customer kept in dollars takes a piece on account, pays part of it in dollars, swaps it
// and brings it back: their debt follows the dollar prices. TEST database, owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('sell on an account in dollars, swap, and bring back', async ({ page }) => {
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
  const [a, b] = await productWithSizes(rq, `ACC-${n}`, `ثوب ${n}`, ['54', '56']);
  for (const kind of ['OPENING', 'TRANSFER'] as const) {
    const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
      kind,
      locationId: wh1.id,
      ...(kind === 'TRANSFER' ? { toLocationId: store.id } : {}),
    });
    for (const v of [a!, b!]) {
      await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
        barcode: v.barcode,
        scanId: crypto.randomUUID(),
      });
      await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${v.id}`, {
        quantity: 3,
        ...(kind === 'OPENING' ? { unitCost: { amount: '1000', currency: 'USD' } } : {}),
      });
    }
    await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  }
  await api(rq, 'POST', '/variants/prices', { variantIds: [a!.id], retailUsd: '2000' });
  await api(rq, 'POST', '/variants/prices', { variantIds: [b!.id], retailUsd: '3000' });
  const name = `أبو ${n}`;
  const party = await api<{ id: string }>(rq, 'POST', '/parties', {
    kind: 'CUSTOMER',
    nameAr: name,
    currency: 'USD',
  });
  const owed = async () =>
    (await api<{ balance: string }>(rq, 'GET', `/parties/${party.id}`)).balance;

  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  const scanner = page.getByLabel('الباركود');
  await expect(start.or(scanner)).toBeVisible();
  if (await start.isVisible()) await start.click();
  await expect(scanner).toBeFocused();
  const credit = page.getByRole('dialog', { name: 'بيع بالدين' });
  const save = credit.getByRole('button', { name: /سجّل البيعة|اضغط مرة أخرى/ });
  const openCredit = async () => {
    await expect(scanner).toBeFocused();
    await page.keyboard.type(a!.barcode, { delay: 5 });
    await page.keyboard.press('Enter');
    await expect(page.getByText('2,900 ل.س').first()).toBeVisible();
    await page.getByRole('button', { name: /المزيد/ }).click();
    await page.getByRole('button', { name: /بيع بالدين/ }).click();
    // Found however the name is written.
    await credit.getByPlaceholder('اسم الزبون…').fill(`ابو ${n}`);
    await credit.getByRole('button', { name }).click();
  };

  // ── 20 $, of which 5 $ are paid now: 15 $ are owed ───────────────────────────────────────────
  await openCredit();
  await expect(credit.getByText(/بينكتب على حسابه/)).toContainText('20 $');
  await credit.getByRole('button', { name: '💵 كاش دولار' }).click();
  const cash = credit.getByLabel('دفع هلق كاش ($)');
  await cash.fill(a!.barcode);
  await expect(save).toBeDisabled();
  await cash.fill('20');
  await expect(save).toBeDisabled();
  await cash.fill('5');
  await expect(credit.getByText(/بينكتب على حسابه/)).toContainText('15 $');
  await page.screenshot({ path: '/tmp/usd-credit.png' });
  await save.click();
  await save.click();
  const doneBox = page.getByRole('dialog', { name: 'تم البيع' });
  await expect(doneBox.getByText(`على حساب ${name}: 15 $`)).toBeVisible();
  expect(await owed()).toBe('1500');
  await doneBox.getByRole('button', { name: 'زبون جديد' }).click();

  // ── Another, owed whole; then swapped for one of 30 $ on the account ─────────────────────────
  await openCredit();
  await save.click();
  await save.click();
  await expect(doneBox.getByText(`على حساب ${name}: 20 $`)).toBeVisible();
  expect(await owed()).toBe('3500');
  const sales = async (barcode: string) =>
    api<{ id: string }[]>(rq, 'GET', `/retail/sales?barcode=${barcode}&locationId=${store.id}`);
  await page.goto(`/pos/return?saleId=${(await sales(a!.barcode))[0]!.id}`);
  await page.getByRole('button', { name: 'القياس' }).click();
  await page.getByRole('button', { name: /🔁 استبدال/ }).click();
  await page.getByPlaceholder(/امسح/).fill(b!.barcode);
  await page.keyboard.press('Enter');
  await expect(page.getByText(/بينزل 20 \$ ثمن الراجع، وبينكتب 30 \$ ثمن الجديد/)).toBeVisible();
  await page.screenshot({ path: '/tmp/usd-swap.png', fullPage: true });
  const swap = page.getByRole('button', { name: /تأكيد الاستبدال|اضغط مرة أخرى/ });
  await swap.click();
  await swap.click();
  await expect(page).toHaveURL(/\/pos\/receipts\//);
  await expect(page.getByText('30 $').first()).toBeVisible();
  await page.screenshot({ path: '/tmp/usd-receipt.png', fullPage: true });
  expect(await owed()).toBe('4500');

  // ── And brought back: 30 $ come off ──────────────────────────────────────────────────────────
  await page.goto(`/pos/return?saleId=${(await sales(b!.barcode))[0]!.id}`);
  await page.getByRole('button', { name: 'القياس' }).click();
  await page.getByRole('button', { name: /💵 إرجاع/ }).click();
  await expect(page.getByText(`بينقص 30 $ من حساب ${name}`)).toBeVisible();
  const giveBack = page.getByRole('button', { name: /تأكيد الإرجاع|اضغط مرة أخرى/ });
  await giveBack.click();
  await giveBack.click();
  await expect(page).toHaveURL(/\/pos\/receipts\//);
  expect(await owed()).toBe('1500');

  // ── 10 % on the whole bill (ADR-037): 20 $ and 30 $ are owed as 22 $ and 33 $ ────────────────
  await page.goto('/pos');
  await expect(scanner).toBeFocused();
  for (const v of [a!, b!]) {
    await page.keyboard.type(v.barcode, { delay: 5 });
    await page.keyboard.press('Enter');
  }
  await expect(page.getByText('المطلوب · 2 قطعة')).toBeVisible();
  await page.getByRole('button', { name: /المزيد/ }).click();
  await page.getByRole('button', { name: /بيع بسعر أعلى/ }).click();
  const raise = page.getByRole('dialog', { name: 'بيع بسعر أعلى' });
  await raise.getByRole('button', { name: /نسبة على كل الفاتورة/ }).click();
  await raise.getByRole('button', { name: '+10%' }).click();
  await expect(raise.getByText('الفاتورة صارت 8,000 ل.س')).toBeVisible();
  await expect(raise.getByText('زيادة 700 ل.س')).toBeVisible();
  await page.screenshot({ path: '/tmp/percent-all.png' });
  await raise.getByRole('button', { name: '✓ زيد كل الفاتورة' }).click();
  await expect(page.getByText(/⬆ سعرها/)).toHaveCount(2);
  const credited = page.getByRole('button', { name: /بيع بالدين/ });
  if (!(await credited.isVisible())) await page.getByRole('button', { name: /المزيد/ }).click();
  await credited.click();
  await credit.getByPlaceholder('اسم الزبون…').fill(name);
  await credit.getByRole('button', { name }).click();
  await save.click();
  await save.click();
  await expect(doneBox.getByText(`على حساب ${name}: 55 $`)).toBeVisible();
  expect(await owed()).toBe('7000');
});
