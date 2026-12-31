import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// ADR-030: a receipt written on the wrong supplier is moved to the right one; then its cost is put
// right, and the supplier's debt follows it. Runs against the TEST database with an owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('a receipt goes to its supplier, and the debt follows the right cost', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  const run = Date.now().toString(36).toUpperCase();
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  const rq = page.request;
  const post = async <T>(url: string, data: object) => {
    const r = await rq.post(`/api/v1${url}`, {
      data,
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expect(r.ok(), `${url} → ${await r.text()}`).toBe(true);
    return ((await r.json()) as { data: T }).data;
  };
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const [piece] = await productWithSizes(rq, `YLK-${run}`, `يلك ${run}`, ['54']);
  const supplier = async (nameAr: string) =>
    post<{ id: string }>('/parties', { kind: 'SUPPLIER', nameAr, currency: 'USD' });
  const wrong = await supplier(`بركات ${run}`);
  const right = await supplier(`سعيد ${run}`);
  const s = await post<{ id: string }>('/scan-sessions', { kind: 'RECEIVE', locationId: wh1.id });
  await post(`/scan-sessions/${s.id}/scans`, {
    barcode: piece!.barcode,
    scanId: crypto.randomUUID(),
  });
  await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${piece!.id}`, {
    quantity: 107,
    unitCost: { amount: '100', currency: 'USD' },
  });
  await post(`/parties/receipts/${s.id}`, { source: 'SUPPLIER', partyId: wrong.id });

  // ── Moved from the page of the supplier it is on (a confirm button is pressed twice) ─────────
  await page.goto(`/finance/parties/${wrong.id}`);
  await page.getByRole('button', { name: /نقل لمورد تاني/ }).click();
  await page.getByRole('checkbox').check();
  await page.getByLabel('انقلهن إلى').selectOption({ label: `سعيد ${run}` });
  await page.getByLabel('السبب').fill('كل اليلكات من سعيد');
  const move = page.getByRole('button', { name: /انقل 1 استلام/ });
  await move.click();
  await page.locator('button', { hasText: /انقل 1 استلام|تأكيد|أكيد|متأكد/ }).click();
  await expect(page.getByText('لا شيء')).toBeVisible();
  await page.getByRole('button', { name: /حركات المحاسبة/ }).click();
  await expect(page.getByText('نقل استلام')).toBeVisible();

  // ── The cost is put right: the right supplier's page says so, and one press follows it ───────
  await post('/inventory/costs', {
    batchId: crypto.randomUUID(),
    reason: 'الكلفة الصحيحة',
    locationIds: [wh1.id],
    items: [{ variantId: piece!.id, unitCost: '700' }],
  });
  await page.goto(`/finance/parties/${right.id}`);
  await expect(page.getByText('الدين مو على الكلفة الصحيحة')).toBeVisible();
  await page.getByRole('button', { name: 'عدّل الدين حسب الكلفة' }).click();
  await page.locator('button', { hasText: /عدّل الدين حسب|تأكيد|أكيد|متأكد/ }).click();
  await expect(page.getByText('الدين مو على الكلفة الصحيحة')).toBeHidden();
  await expect(page.getByText('749 $').first()).toBeVisible();
  await page.getByRole('button', { name: /حركات المحاسبة/ }).click();
  await expect(page.getByText('تعديل حسب الكلفة')).toBeVisible();
});
