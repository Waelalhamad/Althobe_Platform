import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// Membership at the till (ADR-021): the card is scanned like a piece, the sale earns points,
// and the next sale spends them. Runs against the TEST database with an owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('scan a member card, earn points, then spend them on the next bill', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  const code = `MBR-${Date.now().toString(36).toUpperCase()}`;
  await page.addInitScript(() => {
    window.print = () => undefined;
  });

  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  // ── Setup: 3 pieces at the store at 1,220.00 ل.س (10 $), points at 1 per $ and 5 ¢ each ────
  const rq = page.request;
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '122' });
  await api(rq, 'PUT', '/rates/shop', { rate: '122', buyRate: null });
  await api(rq, 'PUT', '/loyalty/settings', {
    enabled: true,
    pointsPerUsd: 1,
    pointValueCents: 5,
    minRedeem: 20,
  });
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const [piece] = await productWithSizes(rq, code, 'ثوب اختبار العضوية', ['54']);
  const move = async (kind: 'OPENING' | 'TRANSFER', quantity: number) => {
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
      quantity,
      ...(kind === 'OPENING' ? { unitCost: { amount: '500', currency: 'USD' } } : {}),
    });
    await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  };
  await move('OPENING', 3);
  await move('TRANSFER', 3);
  await api(rq, 'POST', '/variants/prices', { variantIds: [piece!.id], retailSyp: '122000' });
  const phone = `09${Date.now().toString().slice(-8)}`;
  const member = await api<{ code: string }>(rq, 'POST', '/members', {
    nameAr: 'زبون العضوية',
    phone,
  });

  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  // A closed shift shows «ابدأ البيع»; an open one the scanner. isVisible() does not wait.
  await expect(start.or(page.getByLabel('الباركود'))).toBeVisible({ timeout: 30_000 });
  if (await start.isVisible()) await start.click();
  const scanner = page.getByLabel('الباركود');
  await expect(scanner).toBeFocused({ timeout: 30_000 });

  const scan = async (text: string) => {
    await scanner.fill(text);
    await scanner.press('Enter');
  };

  // ── First bill: 2 pieces and the card → 20 points ───────────────────────────────────────────
  await scan(piece!.barcode);
  await scan(piece!.barcode);
  await expect(page.getByText('2,440 ل.س').first()).toBeVisible({ timeout: 60_000 });
  await scan(member.code);
  await expect(page.getByText('زبون العضوية')).toBeVisible({ timeout: 60_000 });
  await page
    .getByRole('button', { name: /دفع المبلغ كامل/ })
    .first()
    .click();
  await expect(page.getByText(/تم البيع — فاتورة/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/\+20 نقطة/)).toBeVisible();
  await page.getByRole('button', { name: /زبون جديد/ }).click();

  // ── Second bill: the card again, 20 points spent: 1,220.00 − 122.00 = 1,098.00 to pay ───────
  await scan(piece!.barcode);
  await scan(member.code);
  await page.getByRole('button', { name: /اصرف 20 نقطة/ }).click();
  await expect(page.getByRole('button', { name: /بيصرف 20 نقطة/ })).toBeVisible();
  await scanner.press('Enter');
  await expect(page.getByText('1,098 ل.س').first()).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press('F4');
  await expect(page.getByText(/تم البيع — فاتورة/)).toBeVisible({ timeout: 60_000 });
  // 9 $ paid → 9 points; balance 20 − 20 + 9.
  await expect(page.getByText(/\+9 نقطة · رصيده 9 نقطة/)).toBeVisible();
});
