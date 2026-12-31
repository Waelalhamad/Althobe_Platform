import { expect } from '@playwright/test';
import { test } from './setup';

// How the platform is used (ADR-031): pages opened, a refused scan and a search with no result
// reach the owner's page, and nothing that was typed does. Runs against the TEST database.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('what was used and where work got stuck shows on «استخدام المنصة»', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/usage/events')) sent.push(r.postData() ?? '');
  });

  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  // A member nobody knows, then a product that does not exist: a search, and a refused request.
  await page.goto('/members');
  await page.getByLabel('بحث').fill('سر ما بينكتب 0933');
  await expect(page.getByText('ما في عضو بهالبحث')).toBeVisible();
  await page.waitForTimeout(2_000);
  const refused = page.waitForResponse((r) => r.url().includes('/products/') && r.status() === 404);
  await page.goto('/products/00000000-0000-7000-8000-000000000000');
  await refused;

  // What a closed page had not sent goes with the next one.
  await page.goto('/settings');
  await page.getByRole('link', { name: /استخدام المنصة/ }).click();
  await expect(page.getByRole('heading', { name: 'استخدام المنصة' })).toBeVisible();
  await expect.poll(() => sent.join('')).toContain('/products/$productId');
  await page.reload();
  await expect(page.getByRole('cell', { name: 'الأعضاء', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: 'بحث ما طلّع نتيجة' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'صفحة منتج' }).first()).toBeVisible();

  // Pages left while loading are not outages.
  await expect(page.getByRole('cell', { name: 'تعذّر الاتصال بالخادم' })).toHaveCount(0);

  const all = sent.join('\n');
  expect(all).not.toContain('NETWORK');
  expect(all).not.toContain('سر');
  expect(all).not.toContain('0933');
  expect(all).not.toContain('00000000-0000-7000-8000-000000000000');
  await page.screenshot({ path: 'e2e/screenshots/usage.png', fullPage: true });
});
