import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// A newer release says so in a corner: only when there is one, never over a bill, and it reloads
// only when asked. Runs against the TEST database.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('offers a new release without getting in the way', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  let newer = false;
  await page.route('**/api/v1/mode', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: { release: string } };
    expect(body.data.release).toMatch(/^\/assets\/.+\.js$/);
    if (newer) body.data.release = '/assets/index-newer.js';
    await route.fulfill({ response, json: body });
  });
  await page.clock.install();
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  const rq = page.request;
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '100' });
  await api(rq, 'PUT', '/rates/shop', { rate: '100', buyRate: null });
  const code = `UPD-${Date.now().toString(36).toUpperCase()}`;
  const [piece] = await productWithSizes(rq, code, `ثوب ${code}`, ['56']);
  await api(rq, 'POST', '/variants/prices', { variantIds: [piece!.id], retailSyp: '100000' });

  const notice = page.getByText('في تحديث جديد للسيستم');
  const minutes = async (n: number) => {
    await page.clock.runFor(n * 60_000);
  };
  // The release running is the one served: nothing to say.
  await minutes(6);
  await expect(notice).toBeHidden();

  newer = true;
  await minutes(6);
  await expect(notice).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/update.png' });

  // «بعدين»: gone for half an hour, then back.
  await page.getByRole('button', { name: 'بعدين' }).click();
  await expect(notice).toBeHidden();
  await minutes(20);
  await expect(notice).toBeHidden();
  await minutes(15);
  await expect(notice).toBeVisible();

  // Work goes on around it: the menu still answers, and the page was not reloaded.
  await page.getByRole('link', { name: 'المالية', exact: true }).click();
  await expect(page).toHaveURL(/\/finance/);
  await expect(notice).toBeVisible();

  // With a piece on the bill it steps aside, and comes back when the bill is gone.
  await page.getByRole('link', { name: 'المتجر', exact: true }).click();
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  await expect(start.or(page.getByLabel('الباركود'))).toBeVisible();
  if (await start.isVisible()) await start.click();
  await page.getByLabel('الباركود').fill(piece!.barcode);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'احذف' })).toBeVisible();
  await expect(notice).toBeHidden();
  await page.getByRole('button', { name: /المزيد/ }).click();
  await page.getByRole('button', { name: 'إلغاء الفاتورة' }).click();
  await expect(notice).toBeVisible();

  newer = false;
  await page.getByRole('button', { name: 'حدّث هلأ' }).click();
  await expect(page).toHaveURL(/\/pos/);
  await expect(notice).toBeHidden();
});
