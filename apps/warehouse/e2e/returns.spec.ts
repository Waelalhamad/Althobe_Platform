import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// ADR-032: a piece swapped for a dearer one in one step, a wrong code put right without a loss, and
// a drawer that cannot be closed on an empty count. Runs against the TEST database.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('exchange at the till, recode a piece, and close the drawer with a count', async ({
  page,
}) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  const n = Date.now().toString(36).toUpperCase();
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  // ── Setup: a thobe at 1,000 ل.س and a vest at 1,500 ل.س, three of each at the store ─────────
  const rq = page.request;
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '100' });
  await api(rq, 'PUT', '/rates/shop', { rate: '100', buyRate: null });
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const [thobe] = await productWithSizes(rq, `RTA-${n}`, `ثوب ${n}`, ['56']);
  const [vest] = await productWithSizes(rq, `RTB-${n}`, `يلك ${n}`, ['L']);
  for (const kind of ['OPENING', 'TRANSFER'] as const) {
    const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
      kind,
      locationId: wh1.id,
      ...(kind === 'TRANSFER' ? { toLocationId: store.id } : {}),
    });
    for (const p of [thobe!, vest!]) {
      await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
        barcode: p.barcode,
        scanId: crypto.randomUUID(),
      });
      await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${p.id}`, {
        quantity: 3,
        ...(kind === 'OPENING' ? { unitCost: { amount: '500', currency: 'USD' } } : {}),
      });
    }
    await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  }
  await api(rq, 'POST', '/variants/prices', { variantIds: [thobe!.id], retailSyp: '100000' });
  await api(rq, 'POST', '/variants/prices', { variantIds: [vest!.id], retailSyp: '150000' });

  // ── Sell the thobe ──────────────────────────────────────────────────────────────────────────
  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  await expect(start.or(page.getByLabel('الباركود'))).toBeVisible();
  if (await start.isVisible()) await start.click();
  await expect(page.getByLabel('الباركود')).toBeFocused();
  await page.keyboard.type(thobe!.barcode, { delay: 5 });
  await page.keyboard.press('Enter');
  await expect(page.getByText('1,000 ل.س').first()).toBeVisible();
  await page.keyboard.press('F4');
  await expect(page.getByText(/تم البيع — فاتورة/)).toBeVisible();
  await page.getByRole('button', { name: /زبون جديد/ }).click();

  // ── It comes back without its paper: scan the piece, take the vest, pay the difference ──────
  await page.getByRole('link', { name: /الفواتير والإرجاع/ }).click();
  await page.getByLabel('رقم الفاتورة أو باركود القطعة').fill(thobe!.barcode);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '↩ الزبون رجّع قطعة' }).first().click();
  await expect(page.getByText('شو رجع؟')).toBeVisible();
  await page.getByRole('button', { name: 'القياس', exact: true }).click();
  await page.getByRole('button', { name: /استبدال/ }).click();
  await page.getByLabel('باركود القطعة الجديدة').fill(vest!.barcode);
  await page.keyboard.press('Enter');
  await expect(page.getByText('الزبون بيدفع 500 ل.س')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/exchange.png', fullPage: true });
  const confirm = page.getByRole('button', { name: /تأكيد الاستبدال|اضغط مرة أخرى/ });
  await confirm.click();
  await confirm.click();
  await expect(page.getByText('إيصال استبدال')).toBeVisible();
  await expect(page.getByText('دفع الزبون')).toBeVisible();
  await page
    .locator('div.w-\\[72mm\\]')
    .first()
    .screenshot({ path: 'e2e/screenshots/exchange-paper.png' });
  const quantityAt = async (id: string) =>
    (
      await api<{ variant: { id: string }; balance: { quantity: number } }[]>(
        rq,
        'GET',
        `/inventory/balances?locationId=${store.id}`,
      )
    ).find((r) => r.variant.id === id)?.balance.quantity;
  expect([await quantityAt(thobe!.id), await quantityAt(vest!.id)]).toEqual([3, 2]);

  // ── A bag marked thobe holding a vest: one code to the other, at the store ──────────────────
  await page.goto(`/recode?locationId=${store.id}`);
  await page.getByLabel('الكود الغلط').fill(thobe!.barcode);
  await page.keyboard.press('Enter');
  await expect(page.getByText('الموجود هون: 3')).toBeVisible();
  await page.getByLabel('الكود الصح').fill(`يلك ${n}`);
  await page.keyboard.press('Enter');
  await expect(page.getByText('الموجود هون: 2')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/recode.png', fullPage: true });
  await page.getByRole('button', { name: 'بدّل الكود' }).click();
  await expect(page.getByText('الصق عليها الملصق الصح')).toBeVisible();
  expect([await quantityAt(thobe!.id), await quantityAt(vest!.id)]).toEqual([2, 3]);

  // ── The drawer: nothing typed cannot close it, zero asks why, the right count matches ───────
  const shift = await api<{ id: string; cash: { currency: string; expected: string }[] }>(
    rq,
    'GET',
    `/retail/shifts/current?locationId=${store.id}`,
  );
  const expected = Number(shift.cash.find((c) => c.currency === 'SYP')!.expected) / 100;
  await page.goto(`/pos/shifts/${shift.id}`);
  const closeButton = page.getByRole('button', { name: /^إغلاق الوردية$|اضغط مرة أخرى/ });
  await expect(closeButton).toBeDisabled();
  const counted = page.getByLabel('المعدود — ليرة سورية');
  await counted.fill('0');
  await expect(page.getByText(/المتوقع .* وإنت كاتب 0\. أكيد الدرج فاضي؟/)).toBeVisible();
  await expect(closeButton).toBeDisabled();
  await counted.fill(String(expected + 5_000));
  await expect(page.getByText('الفرق كبير')).toBeVisible();
  await expect(closeButton).toBeDisabled();
  await page.screenshot({ path: 'e2e/screenshots/close-shift.png', fullPage: true });
  await counted.fill(String(expected));
  // Dollars from another sale of the same shift are counted too.
  const dollars = shift.cash.find((c) => c.currency === 'USD')!.expected;
  if (dollars !== '0') await page.getByLabel('المعدود — دولار').fill(String(Number(dollars) / 100));
  await expect(page.getByText('✓ مطابق').first()).toBeVisible();
  await closeButton.click();
  await closeButton.click();
  await expect(page.getByText(/أُغلقت .* بواسطة/)).toBeVisible();
});
