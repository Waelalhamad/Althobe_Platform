import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// ADR-040: a supplier's statement: goods at their right cost, an old payment from the owner, one
// undone, the PDF both ways, and the balance agreed on. TEST database, owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('a statement to send, and the balance agreed on', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  test.setTimeout(150_000);
  const n = Date.now().toString(36).toUpperCase();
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
  const party = await post<{ id: string }>('/parties', {
    kind: 'SUPPLIER',
    nameAr: `سعيد ${n}`,
    phone: '0933123456',
    currency: 'USD',
  });
  const goods = [
    { name: 'فروة', cost: '1500', count: 12 },
    { name: 'يلك', cost: '700', count: 20 },
  ];
  for (const g of goods) {
    const pieces = await productWithSizes(rq, `${g.cost}-${n}`, g.name, ['54', '56']);
    const s = await post<{ id: string }>('/scan-sessions', { kind: 'RECEIVE', locationId: wh1.id });
    for (const v of pieces) {
      await post(`/scan-sessions/${s.id}/scans`, {
        barcode: v.barcode,
        scanId: crypto.randomUUID(),
      });
      await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${v.id}`, {
        quantity: g.count / 2,
        unitCost: { amount: '100', currency: 'USD' },
      });
    }
    await post(`/parties/receipts/${s.id}`, { source: 'SUPPLIER', partyId: party.id });
    await post('/inventory/costs', {
      batchId: crypto.randomUUID(),
      reason: 'الكلفة الصحيحة من حسام',
      locationIds: [wh1.id],
      items: pieces.map((v) => ({ variantId: v.id, unitCost: g.cost })),
    });
  }
  await post(`/parties/${party.id}/recost-bills`, { reason: 'الكلفة الصحيحة من حسام' });

  // ── 12 × 15 $ and 20 × 7 $: 320 $, two lines and no word of the stand-in cost ────────────────
  await page.goto(`/finance/parties/${party.id}`);
  const row = (text: string) => page.getByRole('row').filter({ hasText: text });
  await expect(row('بضاعة — فروة')).toContainText('180 $');
  await expect(row('بضاعة — يلك')).toContainText('140 $');
  await expect(page.getByText('حسام')).toHaveCount(0);

  // ── An old payment out of the owner's pocket, and one typed wrong and undone ─────────────────
  const old = new Date(Date.now() - 12 * 86_400_000).toISOString().slice(0, 10);
  await page.getByRole('button', { name: 'دفعة له' }).click();
  await page.getByRole('button', { name: 'دفعها المالك، برا الصناديق' }).click();
  await page.getByLabel('تاريخ الدفع').fill(old);
  const amount = page.getByLabel('المبلغ ($)');
  await amount.fill('120');
  await page.getByLabel('ملاحظة').fill('كاش');
  await page.getByRole('button', { name: 'تسجيل' }).click();
  await expect(row('دفعة — كاش')).toContainText('120 $');
  await expect(amount).toHaveValue('');
  await amount.fill('999');
  await page.getByLabel('ملاحظة').fill('غلط');
  await page.getByRole('button', { name: 'تسجيل' }).click();
  await expect(row('دفعة — غلط')).toBeVisible();
  await page.getByRole('button', { name: 'إلغاء', exact: true }).click();
  await page.getByRole('button', { name: /حركات المحاسبة/ }).click();
  await row('غلط').getByRole('button', { name: 'تراجع' }).click();
  await page.getByLabel('سبب التراجع').fill('المبلغ غلط');
  await page.getByRole('button', { name: 'الغِ الدفعة' }).click();
  await expect(page.getByText('دفعة — غلط')).toHaveCount(0);
  await page.getByRole('button', { name: /إخفاء حركات/ }).click();
  await page.screenshot({ path: '/tmp/st-page.png', fullPage: true });

  // ── The PDF, short and detailed ──────────────────────────────────────────────────────────────
  await page.getByRole('button', { name: '📄 كشف PDF للإرسال' }).click();
  const dialog = page.getByRole('dialog', { name: /كشف حساب/ });
  await expect(dialog.getByLabel('رقم الواتساب (اختياري)')).toHaveValue('0933123456');
  const download = async (to: string) => {
    await expect(dialog.getByAltText('شكل الملف')).toBeVisible();
    const got = page.waitForEvent('download');
    await dialog.getByRole('button', { name: '⬇ نزّل الملف' }).click();
    const file = await got;
    expect(file.suggestedFilename()).toContain(`كشف حساب سعيد ${n}`);
    await file.saveAs(to);
  };
  await download('/tmp/st-short.pdf');
  await dialog.getByRole('button', { name: 'مفصّل بالأسعار' }).click();
  await expect(dialog.getByAltText('شكل الملف')).toBeHidden();
  await download('/tmp/st-long.pdf');
  await dialog.getByRole('button', { name: 'إغلاق' }).click();

  // ── Agreed on 200 $: the next statement opens on it, with nothing before ─────────────────────
  const agree = page.getByRole('button', { name: /تمت المطابقة على 200 \$|اضغط مرة أخرى/ });
  await agree.click();
  await agree.click();
  await expect(page.getByText(/✓ آخر مطابقة/)).toContainText('200 $');
  await expect(page.getByText('ما في حركات بهالفترة.')).toBeVisible();
  await page.getByRole('button', { name: 'كل الحساب' }).click();
  await expect(row('بضاعة — فروة')).toBeVisible();
});
