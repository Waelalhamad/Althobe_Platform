import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// ADR-042: a customer who owes in dollars pays part of a bill, and later their debt, by Sham Cash,
// from the till: into the wallet, never the drawer. TEST database, owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('part of a bill, then the debt, by Sham Cash', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  test.setTimeout(150_000);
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
  await api(rq, 'PUT', '/retail/wallet', { address: 'ab'.repeat(16), ownerName: 'محل التجربة' });
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const [piece] = await productWithSizes(rq, `DSC-${n}`, `ثوب ${n}`, ['54']);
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
      quantity: 3,
      ...(kind === 'OPENING' ? { unitCost: { amount: '1000', currency: 'USD' } } : {}),
    });
    await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  }
  await api(rq, 'POST', '/variants/prices', { variantIds: [piece!.id], retailUsd: '3000' });
  const name = `سامر ${n}`;
  const party = await api<{ id: string }>(rq, 'POST', '/parties', {
    kind: 'CUSTOMER',
    nameAr: name,
    currency: 'USD',
  });
  const owed = async () =>
    (await api<{ balance: string }>(rq, 'GET', `/parties/${party.id}`)).balance;

  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  const scanner = page.getByLabel('الباركود', { exact: true });
  await expect(start.or(scanner)).toBeVisible();
  if (await start.isVisible()) await start.click();
  await expect(scanner).toBeFocused();
  const drawer = async () =>
    (
      await api<{ cash: { currency: string; expected: string }[] }>(
        rq,
        'GET',
        `/retail/shifts/current?locationId=${store.id}`,
      )
    ).cash.map((c) => c.expected);
  const before = await drawer();

  // ── 30 $, of which 10 $ are sent to the wallet: 20 $ are owed ────────────────────────────────
  await page.keyboard.type(piece!.barcode, { delay: 5 });
  await page.keyboard.press('Enter');
  await expect(page.getByText('4,400 ل.س').first()).toBeVisible();
  await page.getByRole('button', { name: /المزيد/ }).click();
  await page.getByRole('button', { name: /بيع بالدين/ }).click();
  const credit = page.getByRole('dialog', { name: 'بيع بالدين' });
  await credit.getByPlaceholder('اسم الزبون…').fill(name);
  await credit.getByRole('button', { name }).click();
  await credit.getByRole('button', { name: '📱 شام كاش دولار' }).click();
  await expect(credit.getByRole('img', { name: 'رمز شام كاش' })).toBeVisible();
  await credit.getByLabel('دفع هلق شام كاش ($)').fill('10');
  await expect(credit.getByText(/بينكتب على حسابه/)).toContainText('20 $');
  await page.screenshot({ path: '/tmp/dsc-sale.png' });
  const save = credit.getByRole('button', { name: /سجّل البيعة|اضغط مرة أخرى/ });
  await save.click();
  await save.click();
  const doneBox = page.getByRole('dialog', { name: 'تم البيع' });
  await expect(doneBox.getByText('شام كاش: 10 $')).toBeVisible();
  await expect(doneBox.getByText(`على حساب ${name}: 20 $`)).toBeVisible();
  await doneBox.getByRole('button', { name: 'زبون جديد' }).click();
  expect(await owed()).toBe('2000');

  // ── Then 720 ل.س (5 $), and the rest in dollars ──────────────────────────────────────────────
  const collect = async (way: string, fill: () => Promise<void>, left: string | RegExp) => {
    await expect(scanner).toBeFocused();
    const open = page.getByRole('button', { name: /يسدد دينه بشام كاش/ });
    if (!(await open.isVisible())) await page.getByRole('button', { name: /المزيد/ }).click();
    await open.click();
    await page.getByPlaceholder('اسم الزبون…').fill(name);
    await page.getByRole('button', { name }).click();
    const sheet = page.getByRole('dialog', { name: /شام كاش/ });
    await sheet.getByRole('button', { name: way }).click();
    await fill();
    const sure = sheet.getByRole('button', { name: /وصل المبلغ|اضغط مرة أخرى/ });
    await sure.click();
    await sure.click();
    await expect(sheet.getByRole('status')).toContainText(left);
    await sheet.getByRole('button', { name: 'تمام' }).click();
  };
  const got = page.getByLabel('كم وصل على موبايل المحل؟');
  await collect(
    'حوّل ليرة',
    async () => {
      await got.fill('99999');
      await expect(page.getByText(/أكتر من يلي عليه/)).toBeVisible();
      await got.fill('720');
      await expect(page.getByText(/بينزل من حسابه 5 \$/)).toContainText('بيضل عليه 15 $');
      await page.screenshot({ path: '/tmp/dsc-collect.png' });
    },
    '15 $',
  );
  expect(await owed()).toBe('1500');
  await collect(
    'حوّل دولار',
    async () => page.getByRole('button', { name: /كل الدين: 15 \$/ }).click(),
    'سكّر كل حسابه',
  );
  expect(await owed()).toBe('0');
  expect(await drawer()).toEqual(before);

  // ── ADR-044: another 30 $: 5 $ in hand and half of it, 2,200 ل.س, by wallet: 10 $ are owed ────
  await page.keyboard.type(piece!.barcode, { delay: 5 });
  await page.keyboard.press('Enter');
  const onCredit = page.getByRole('button', { name: /بيع بالدين/ });
  await expect(page.getByText('4,400 ل.س').first()).toBeVisible();
  if (!(await onCredit.isVisible())) await page.getByRole('button', { name: /المزيد/ }).click();
  await onCredit.click();
  await credit.getByPlaceholder('اسم الزبون…').fill(name);
  await credit.getByRole('button', { name }).click();
  await credit.getByRole('button', { name: '💵 كاش دولار' }).click();
  await credit.getByLabel('دفع هلق كاش ($)').fill('5');
  await credit.getByRole('button', { name: '📱 شام كاش ليرة' }).click();
  await credit.getByLabel('دفع هلق شام كاش (ل.س)').fill('2200');
  await expect(credit.getByRole('button', { name: /💵 كاش دولار · 5/ })).toBeVisible();
  await expect(credit.getByText(/بينكتب على حسابه/)).toContainText('10 $');
  await save.click();
  await save.click();
  await expect(doneBox.getByText(`على حساب ${name}: 10 $`)).toBeVisible();
  expect(await owed()).toBe('1000');
});
