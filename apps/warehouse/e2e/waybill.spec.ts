import { expect, test, type Page } from '@playwright/test';
import { api, productWithSizes } from './setup';

// بوليصة النقل: a transfer inside a branch and a shipment to the other branch each print a
// 100 × 150 mm label with its number, from → to, and every piece. Runs against the TEST database.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

interface Loc {
  id: string;
  code: string;
  kind: string;
  branch: string | null;
}

async function move(
  page: Page,
  kind: 'OPENING' | 'TRANSFER',
  from: string,
  to: string | null,
  pieces: { id: string; barcode: string }[],
  quantity: number,
) {
  const rq = page.request;
  const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
    kind,
    locationId: from,
    ...(to ? { toLocationId: to } : {}),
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
}

test('a transfer and a shipment each print their waybill', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  const locations = await api<Loc[]>(page.request, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const libya = locations.find((l) => l.kind === 'WAREHOUSE' && l.branch === 'LY')!;
  const code = `WB-${Date.now().toString(36).toUpperCase()}`;
  const pieces = await productWithSizes(page.request, code, 'ثوب اختبار البوليصة', [
    '52',
    '54',
    '56',
  ]);
  await move(page, 'OPENING', wh1.id, null, pieces, 10);

  // ── Inside the branch: a transfer, numbered by its id ───────────────────────────────────────
  const transfer = await move(page, 'TRANSFER', wh1.id, store.id, pieces, 2);
  await page.goto(`/sessions/${transfer}`);
  await page.getByRole('button', { name: /اطبع البوليصة/ }).click();
  await expect(page.getByText('بوليصة نقل داخلي')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/^TR-/).first()).toBeVisible();
  await expect(page.getByText('6 قطعة · 3 صنف')).toBeVisible();
  await page.getByLabel('عدد الكراتين').fill('2');
  await expect(page.getByText('2 كرتونة')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/waybill-transfer.png', fullPage: true });

  // ── To Libya: a shipment, numbered SH-n, the label as printed ───────────────────────────────
  const shipment = await move(page, 'TRANSFER', wh1.id, libya.id, pieces, 3);
  await page.goto(`/sessions/${shipment}/waybill`);
  await expect(page.getByText('بوليصة شحن دولي بين الفروع')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/^SH-\d+$/).first()).toBeVisible();
  await expect(page.getByText('9 قطعة · 3 صنف')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/waybill-shipment.png', fullPage: true });
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: 'e2e/screenshots/waybill-shipment.pdf', preferCSSPageSize: true });
});
