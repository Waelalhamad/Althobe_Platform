import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// The print agent (public/printers/): with the agent running in -DryRun on this machine, the
// system sends each kind of paper to its role and the agent saves the pages. Set E2E_PRINT_TOKEN
// to the agent's token; the pages land in the agent's dryrun/ folder.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';
const TOKEN = process.env.E2E_PRINT_TOKEN ?? '';

test('settings, test pages, a waybill and labels go to the agent', async ({ page }) => {
  test.skip(
    !PASSWORD || !TOKEN,
    'Needs an owner login and a dry-run print agent (E2E_PRINT_TOKEN)',
  );
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  // ── الطابعات: the token once, the four printers found, a test page each ────────────────────
  await page.goto('/settings/printers');
  await page.getByLabel('رمز الطابعات (لهالجهاز وهالمتصفح)').fill(TOKEN);
  await page.getByRole('button', { name: 'حفظ الرمز' }).click();
  await expect(page.getByText('جاهزة')).toHaveCount(4, { timeout: 30_000 });
  for (const printer of ['فواتير الكاشير', 'ملصقات الباركود', 'بوليصة الشحن', 'كرت العضوية']) {
    const card = page
      .locator('div')
      .filter({ hasText: printer })
      .filter({ has: page.getByRole('button') })
      .last();
    await card.getByRole('button', { name: 'اطبع تجربة' }).click();
    await expect(page.getByText(`انبعتت ورقة تجربة لطابعة ${printer}`)).toBeVisible({
      timeout: 60_000,
    });
  }

  // ── A waybill and its labels, from a real transfer ─────────────────────────────────────────
  const rq = page.request;
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const code = `PR-${Date.now().toString(36).toUpperCase()}`;
  const pieces = await productWithSizes(rq, code, 'ثوب اختبار الطابعات', ['52', '54']);
  const session = async (kind: 'OPENING' | 'TRANSFER', quantity: number) => {
    const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
      kind,
      locationId: wh1.id,
      ...(kind === 'TRANSFER' ? { toLocationId: store.id } : {}),
    });
    for (const p of pieces) {
      await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
        barcode: p.barcode,
        scanId: crypto.randomUUID(),
      });
      await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${p.id}`, {
        quantity,
        ...(kind === 'OPENING' ? { unitCost: { amount: '500', currency: 'USD' } } : {}),
      });
    }
    await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
    return s.id;
  };
  await session('OPENING', 5);
  const transfer = await session('TRANSFER', 2);

  await page.goto(`/sessions/${transfer}/waybill`);
  await page.getByRole('button', { name: /اطبع البوليصة/ }).click();
  await expect(page.getByText('انبعتت البوليصة للطابعة')).toBeVisible({ timeout: 60_000 });

  // ── Their barcode labels on the XP-365B: one image per label ────────────────────────────────
  const [first] = await api<{ product: { categoryId: string } }[]>(
    rq,
    'GET',
    `/variants?q=${pieces[0]!.barcode}`,
  );
  await page.goto(`/labels?categoryId=${first!.product.categoryId}`);
  await page.getByRole('button', { name: /^طباعة \d+ ملصق$/ }).click();
  await expect(page.getByText(/^انبعت \d+ ملصق للطابعة$/)).toBeVisible({ timeout: 60_000 });

  // ── A sale at the till: its receipt on the XP-T80Q, with no dialog ─────────────────────────
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '122' });
  await api(rq, 'PUT', '/rates/shop', { rate: '122', buyRate: null });
  await api(rq, 'POST', '/variants/prices', { variantIds: [pieces[0]!.id], retailSyp: '122000' });
  await page.addInitScript(() => {
    (window as unknown as { dialogs: number }).dialogs = 0;
    window.print = () => {
      (window as unknown as { dialogs: number }).dialogs += 1;
    };
  });
  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  const scanner = page.getByLabel('الباركود');
  await expect(start.or(scanner)).toBeVisible({ timeout: 30_000 });
  if (await start.isVisible()) await start.click();
  await scanner.fill(pieces[0]!.barcode);
  await scanner.press('Enter');
  await expect(page.getByText('1,220 ل.س').first()).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press('F4');
  await expect(page.getByText(/تم البيع — فاتورة/)).toBeVisible({ timeout: 60_000 });
  // Printed through the agent: the browser's dialog never opened.
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => (window as unknown as { dialogs: number }).dialogs)).toBe(0);
});
