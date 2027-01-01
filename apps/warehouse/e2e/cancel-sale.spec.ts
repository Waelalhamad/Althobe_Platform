import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// ADR-041: from the last receipts: one made in training is cancelled, one with the wrong size is put
// right on the till, and one a customer brings back goes to the return. TEST database, owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('cancel a mistake, put another right, and keep returns apart', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  test.setTimeout(150_000);
  const n = Date.now().toString(36).toUpperCase();
  await page.addInitScript(() => {
    (window as unknown as { prints: number }).prints = 0;
    window.print = () => {
      (window as unknown as { prints: number }).prints += 1;
    };
  });
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  // ── One piece of each size at the store: 20 $ = 2,900 and 30 $ = 4,400 ل.س ───────────────────
  const rq = page.request;
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '144' });
  await api(rq, 'PUT', '/rates/shop', { rate: '144', buyRate: null });
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const [a, b] = await productWithSizes(rq, `CXL-${n}`, `ثوب ${n}`, ['54', '56']);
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
        quantity: 1,
        ...(kind === 'OPENING' ? { unitCost: { amount: '1000', currency: 'USD' } } : {}),
      });
    }
    await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  }
  await api(rq, 'POST', '/variants/prices', { variantIds: [a!.id], retailUsd: '2000' });
  await api(rq, 'POST', '/variants/prices', { variantIds: [b!.id], retailUsd: '3000' });

  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  const scanner = page.getByLabel('الباركود', { exact: true });
  await expect(start.or(scanner)).toBeVisible();
  if (await start.isVisible()) await start.click();
  await expect(scanner).toBeFocused();
  const shift = async () =>
    api<{
      id: string;
      salesCount: number;
      refundsCount: number;
      cancelledCount: number;
      cash: { currency: string; expected: string }[];
    }>(rq, 'GET', `/retail/shifts/current?locationId=${store.id}`);
  const pounds = async () =>
    BigInt((await shift()).cash.find((c) => c.currency === 'SYP')!.expected);
  const before = await shift();
  const drawer = await pounds();
  const doneBox = page.getByRole('dialog', { name: 'تم البيع' });
  const scan = async (barcode: string) => {
    await expect(scanner).toBeFocused();
    await page.keyboard.type(barcode, { delay: 5 });
    await page.keyboard.press('Enter');
  };
  const pay = page.getByRole('button', { name: '✓ دفع المبلغ كامل' });
  const sellIt = async () => {
    await scan(a!.barcode);
    await expect(page.getByText('2,900 ل.س').first()).toBeVisible();
    await pay.click();
    await doneBox.getByRole('button', { name: 'زبون جديد' }).click();
  };
  const receipts = async () => {
    await page.getByRole('link', { name: '🧾 الفواتير والإرجاع' }).click();
    await expect(page.getByRole('heading', { name: 'آخر الفواتير' })).toBeVisible();
  };

  // ── Made in training: cancelled, and nothing of it counts ────────────────────────────────────
  await sellIt();
  await receipts();
  await page.screenshot({ path: '/tmp/cx-list.png' });
  await page.getByRole('button', { name: '✕ إلغاء' }).first().click();
  const cancel = page.getByRole('dialog', { name: /إلغاء فاتورة/ });
  await expect(cancel.getByText('2,900 ل.س (كاش ليرة)')).toBeVisible();
  const sure = cancel.getByRole('button', { name: /الغِ الفاتورة|اضغط مرة أخرى/ });
  await expect(sure).toBeDisabled();
  await cancel.getByRole('button', { name: 'تدريب موظف' }).click();
  await page.screenshot({ path: '/tmp/cx-cancel.png' });
  await sure.click();
  await sure.click();
  await expect(cancel).toBeHidden();
  await expect(page.getByText('ملغاة', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/لغاها .*: تدريب موظف/).first()).toBeVisible();
  expect(await pounds()).toBe(drawer);
  expect(await shift()).toMatchObject({
    salesCount: before.salesCount,
    refundsCount: before.refundsCount,
    cancelledCount: before.cancelledCount + 1,
  });

  // ── The wrong size: the only piece is on the bill again, swapped for the right one ───────────
  await page.goto('/pos');
  await sellIt();
  await receipts();
  await page.getByRole('button', { name: '✏️ تعديل' }).first().click();
  const edit = page.getByRole('dialog', { name: /تعديل فاتورة/ });
  await edit.getByRole('button', { name: 'قطعة أو قياس غلط' }).click();
  await edit.getByRole('button', { name: /افتحها بالكاشير/ }).click();
  await expect(page.getByText(/عم تعدّل فاتورة/)).toBeVisible();
  await expect(page.getByText('كان دافع: 2,900 ل.س (كاش ليرة)')).toBeVisible();
  await expect(pay).toBeEnabled();
  await scan(b!.barcode);
  await page.getByRole('button', { name: 'احذف' }).first().click();
  await expect(page.getByText('خود منه 1,500 ل.س كمان')).toBeVisible();
  await page.screenshot({ path: '/tmp/cx-edit.png' });
  await page.evaluate(() => {
    (window as unknown as { prints: number }).prints = 0;
  });
  await pay.click();
  await expect(doneBox.getByText('4,400 ل.س').first()).toBeVisible();
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { prints: number }).prints))
    .toBe(1);
  await doneBox.getByRole('button', { name: 'زبون جديد' }).click();
  await expect(page.getByText(/عم تعدّل فاتورة/)).toBeHidden();
  expect(await pounds()).toBe(drawer + 440_000n);
  expect(await shift()).toMatchObject({
    salesCount: before.salesCount + 1,
    refundsCount: before.refundsCount,
    cancelledCount: before.cancelledCount + 2,
  });

  // ── What a customer brings back is a return, from the same list ──────────────────────────────
  await receipts();
  await expect(page.getByText(/الصحيحة فاتورة/).first()).toBeVisible();
  await page.getByRole('button', { name: '↩ الزبون رجّع قطعة' }).first().click();
  await expect(page.getByRole('heading', { name: 'إرجاع أو استبدال' })).toBeVisible();
  await expect(page.getByText('شو رجع؟')).toBeVisible();
  await page.goto(`/pos/shifts/${before.id}`);
  await expect(page.getByText(/ملغاة \(ما بتنحسب\)/)).toBeVisible();
  await page.screenshot({ path: '/tmp/cx-shift.png', fullPage: true });
});
