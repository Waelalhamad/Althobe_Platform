import { expect, test } from '@playwright/test';
import { api, productWithSizes } from './setup';

// ADR-026: the internet goes down in the middle of the day. The till opens again with no
// internet, sells from what it kept, prints a receipt with a temporary number, and sends the sale
// by itself when the internet is back: one receipt on the server, the pieces gone from the store.
// Runs against the TEST database with an owner login, on the BUILT app (the page is kept by the
// service worker, which only the production build registers): E2E_BASE_URL is the API's address.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('sells without internet and sends the sale when it is back', async ({ page, context }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  const code = `OFF-${Date.now().toString(36).toUpperCase()}`;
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

  // ── 3 pieces at the store at 1,220.00 ل.س, 122 ل.س to the dollar ───────────────────────────
  const rq = page.request;
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '122' });
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const [piece] = await productWithSizes(rq, code, 'ثوب اختبار بلا نت', ['54']);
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
      ...(kind === 'OPENING' ? { unitCost: { amount: '500', currency: 'USD' } } : {}),
    });
    await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  }
  await api(rq, 'POST', '/variants/prices', { variantIds: [piece!.id], retailSyp: '122000' });

  // ── Online: the shift opens; the page and the store's pieces are kept on this computer ──────
  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  await expect(start.or(page.getByLabel('الباركود'))).toBeVisible({ timeout: 30_000 });
  if (await start.isVisible()) await start.click();
  await expect(page.getByLabel('الباركود')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(async () => navigator.serviceWorker.ready);
  const kept = page.waitForResponse((r) => r.url().includes('/retail/offline-pack') && r.ok());
  await page.reload();
  await kept;
  await expect(page.getByLabel('الباركود')).toBeVisible({ timeout: 30_000 });

  // ── The internet goes down, and the till is opened again ────────────────────────────────────
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText(/ما في نت/)).toBeVisible({ timeout: 30_000 });
  const scanner = page.getByLabel('الباركود');
  await expect(scanner).toBeVisible();

  // ── Scan twice, pay 2,500 ل.س: kept, printed with a temporary number ────────────────────────
  for (let i = 0; i < 2; i++) {
    await scanner.focus();
    await page.keyboard.type(piece!.barcode, { delay: 5 });
    await page.keyboard.press('Enter');
  }
  await expect(page.getByText('2,440 ل.س').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /^2,500 ل\.س$/ }).click();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/تم البيع — فاتورة م-\d+/)).toBeVisible();
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { prints: number }).prints))
    .toBe(1);
  await page.getByRole('button', { name: /زبون جديد/ }).click();
  await expect(page.getByText('1 بيعة ناطرة تنبعت')).toBeVisible();

  // ── Only 1 piece is left on this computer's copy: a 4th scan is too many ────────────────────
  for (let i = 0; i < 2; i++) {
    await scanner.focus();
    await page.keyboard.type(piece!.barcode, { delay: 5 });
    await page.keyboard.press('Enter');
  }
  await expect(page.getByText('بالمتجر 1 بس')).toBeVisible();
  await page.getByRole('button', { name: /المزيد/ }).click();
  await page.getByRole('button', { name: 'إلغاء الفاتورة' }).click();

  // ── The internet is back: the sale goes by itself ───────────────────────────────────────────
  await context.setOffline(false);
  await expect(page.getByText(/بيعة ناطرة تنبعت/)).toBeHidden({ timeout: 60_000 });
  await expect(page.getByText(/ما في نت/)).toBeHidden();

  const shift = await api<{ id: string } | null>(
    rq,
    'GET',
    `/retail/shifts/current?locationId=${store.id}`,
  );
  const sales = await api<{ total: string; lines: { variant: { id: string } }[] }[]>(
    rq,
    'GET',
    `/retail/sales?shiftId=${shift!.id}`,
  );
  expect(sales.filter((s) => s.lines.some((l) => l.variant.id === piece!.id))).toHaveLength(1);
  const left = await api<{ available: number }>(
    rq,
    'GET',
    `/retail/lookup?barcode=${piece!.barcode}&locationId=${store.id}`,
  );
  expect(left.available).toBe(1);
});
