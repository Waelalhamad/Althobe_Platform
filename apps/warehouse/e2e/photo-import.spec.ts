import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { api, ensureOptionType } from './setup';

// ADR-033: a folder of photos named by product code. The test server has no photo storage, so what
// the page sends is caught here: the right product, the right order, and nothing twice.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';
/** A 1 × 1 PNG: the page reads the picture, not the name's ending. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test('a folder of photos goes to its products, and only once', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  const rq = page.request;
  const n = Date.now().toString(36).toUpperCase();
  const colour = await ensureOptionType(rq, 'اللون', ['كحلي']);
  const category = await api<{ id: string }>(rq, 'POST', '/categories', {
    code: `PHO-${n}`,
    nameAr: `ثوب صور ${n}`,
    groupIds: [colour.id],
  });
  await api(rq, 'POST', `/categories/${category.id}/products/generate`, {
    selections: [{ groupId: colour.id, valueIds: colour.valueIds('كحلي') }],
  });
  const product = (
    await api<{ id: string; code: string }[]>(rq, 'GET', `/products?categoryId=${category.id}`)
  )[0]!;

  const folder = join(mkdtempSync(join(tmpdir(), 'photos-')), 'ثوب');
  mkdirSync(folder);
  for (const name of [
    `${product.code}-zip.jpg`,
    `${product.code}-main-2.jpg`,
    `${product.code}-main.jpg`,
    `${product.code}-ref.jpg`,
    'NOT-A-CODE-main.jpg',
  ])
    writeFileSync(join(folder, name), PIXEL);

  const sent: { productId: string; sourceName: string }[] = [];
  await page.route('**/api/v1/mode', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: object };
    await route.fulfill({ response, json: { data: { ...body.data, photos: true } } });
  });
  await page.route('**/api/v1/products/photo-files', async (route) =>
    route.fulfill({ json: { data: sent } }),
  );
  await page.route('**/api/v1/photos/*', async (route) =>
    route.fulfill({ contentType: 'image/png', body: PIXEL }),
  );
  await page.route('**/api/v1/products/*/photos', async (route) => {
    const productId = /products\/([^/]+)\/photos/.exec(route.request().url())![1]!;
    const { sourceName } = route.request().postDataJSON() as { sourceName: string };
    sent.push({ productId, sourceName });
    await route.fulfill({
      json: { data: { id: crypto.randomUUID(), width: 1, height: 1, sortOrder: sent.length } },
    });
  });

  // The quick way: the first two of each product, the whole piece first.
  await page.goto('/photos');
  await page.getByLabel('مجلد الصور').setInputFiles(folder);
  await expect(page.getByText('2 صورة جاهزة لـ 1 منتج')).toBeVisible();
  await expect(page.getByText('1 صورة ref تركناها')).toBeVisible();
  await expect(page.getByText('1 كود مو موجود بالسيستم')).toBeVisible();
  await page.getByRole('button', { name: 'ارفع الصور' }).click();
  await expect(page.getByText('راجع الصورة الرئيسية')).toBeVisible();
  expect(sent).toEqual([
    { productId: product.id, sourceName: `${product.code}-main.jpg` },
    { productId: product.id, sourceName: `${product.code}-main-2.jpg` },
  ]);

  // The same folder again, all of it: only what is missing goes.
  await page.getByLabel('مجلد الصور').setInputFiles(folder);
  await page.getByText('ارفع كل الصور').click();
  await expect(page.getByText('1 صورة جاهزة لـ 1 منتج')).toBeVisible();
  await page.getByRole('button', { name: 'ارفع الصور' }).click();
  await expect.poll(() => sent.map((s) => s.sourceName)).toContain(`${product.code}-zip.jpg`);
  expect(sent).toHaveLength(3);
});
