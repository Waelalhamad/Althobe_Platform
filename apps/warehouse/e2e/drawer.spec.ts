import { expect, type Page } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// ADR-034, what went wrong on 2026-12-25: a shift closed on 0, the next opened on 0, and no way to put
// either right; then a piece the system does not have, a receipt at 1 $, and the labels of a whole
// category. Runs against the TEST database.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

interface ShiftJson {
  id: string;
  cash: { currency: string; opening: string; expected: string; counted: string | null }[];
}
const syp = (s: ShiftJson) => s.cash.find((c) => c.currency === 'SYP')!;

async function login(page: Page) {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();
}

/** A category with sizes 56 and 58; three of 56 at the store, bought at 5.00 $, sold at 1,000 ل.س. */
async function stocked(page: Page, n: string) {
  const rq = page.request;
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '100' });
  await api(rq, 'PUT', '/rates/shop', { rate: '100', buyRate: null });
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const [a, b] = await productWithSizes(rq, `DRW-${n}`, `ثوب ${n}`, ['56', '58']);
  for (const kind of ['OPENING', 'TRANSFER'] as const) {
    const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
      kind,
      locationId: wh1.id,
      ...(kind === 'TRANSFER' ? { toLocationId: store.id } : {}),
    });
    await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
      barcode: a!.barcode,
      scanId: crypto.randomUUID(),
    });
    await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${a!.id}`, {
      quantity: 3,
      ...(kind === 'OPENING' ? { unitCost: { amount: '500', currency: 'USD' } } : {}),
    });
    await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  }
  await api(rq, 'POST', '/variants/prices', { variantIds: [a!.id], retailSyp: '100000' });
  return { rq, store, piece: a!, other: b! };
}

test('a count typed as 0, and the opening after it, are asked about and put right', async ({
  page,
}) => {
  await login(page);
  const { rq, store, piece } = await stocked(page, Date.now().toString(36).toUpperCase());

  // A clean start: whatever shift is open closes on what it should hold; a new one sells a piece.
  const running = await api<ShiftJson | null>(
    rq,
    'GET',
    `/retail/shifts/current?locationId=${store.id}`,
  );
  const amounts = (s: ShiftJson) =>
    Object.fromEntries(s.cash.map((c) => [c.currency, c.expected.replace('-', '')]));
  if (running)
    await api(rq, 'POST', `/retail/shifts/${running.id}/close`, {
      counted: amounts(running),
      note: 'بداية الفحص',
    });
  const first = await api<ShiftJson>(rq, 'POST', '/retail/shifts', {
    locationId: store.id,
    opening: { SYP: '0' },
    note: 'بداية الفحص',
  });
  const sold = await rq.fetch('/api/v1/retail/sales', {
    method: 'POST',
    headers: { 'idempotency-key': crypto.randomUUID() },
    data: {
      shiftId: first.id,
      lines: [{ variantId: piece.id, quantity: 1 }],
      payments: [{ currency: 'SYP', amount: '100000' }],
    },
  });
  expect(sold.ok(), await sold.text()).toBe(true);

  // ── Closing on 0 asks plainly, and needs a reason ───────────────────────────────────────────
  await page.goto(`/pos/shifts/${first.id}`);
  await page.getByLabel('المعدود — ليرة سورية').fill('0');
  await expect(page.getByText('المتوقع 1,000 ل.س وإنت كاتب 0. أكيد الدرج فاضي؟')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/close-on-zero.png', fullPage: true });
  await page.getByLabel('سبب الفرق').fill('تجربة: انكتب صفر');
  const close = page.getByRole('button', { name: /^إغلاق الوردية$|اضغط مرة أخرى/ });
  await close.click();
  await close.click();
  await expect(page.getByText(/أُغلقت .* بواسطة/)).toBeVisible();

  // ── Opening with other money than the last count asks why ───────────────────────────────────
  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  await expect(start).toBeEnabled(); // the last count, untouched
  await page.getByLabel('ليرة سورية (ل.س)').fill('250');
  await expect(page.getByText('المبلغ غير آخر معدود:')).toBeVisible();
  await expect(start).toBeDisabled();
  await page.screenshot({ path: 'e2e/screenshots/open-changed.png', fullPage: true });
  await page.getByLabel('سبب تغيير المبلغ').fill('فكة من البيت');
  await start.click();
  await expect(page.getByLabel('الباركود')).toBeVisible();

  // ── «تصحيح المعدود» on the closed shift ─────────────────────────────────────────────────────
  await page.goto(`/pos/shifts/${first.id}`);
  await page.getByRole('button', { name: 'تصحيح المعدود' }).click();
  await page.getByLabel('ليرة سورية (ل.س)').fill('1000');
  const save = page.getByRole('button', { name: /^احفظ التصحيح$|اضغط مرة أخرى/ });
  await expect(save).toBeDisabled(); // no reason yet
  await page.getByLabel('السبب (إجباري)').fill('المصاري كانت بالدرج');
  await page.screenshot({ path: 'e2e/screenshots/correct-count.png', fullPage: true });
  await save.click();
  await save.click();
  await expect(page.getByRole('heading', { name: 'التصحيحات' })).toBeVisible();
  await expect(page.getByText('المصاري كانت بالدرج')).toBeVisible();
  await expect(page.getByRole('link', { name: 'قيد التصحيح ←' })).toBeVisible();
  expect(syp(await api<ShiftJson>(rq, 'GET', `/retail/shifts/${first.id}`)).counted).toBe('100000');

  // ── It points at the open shift, whose opening is put right the same way ────────────────────
  await page.getByRole('link', { name: 'عدّل مبلغها الافتتاحي' }).click();
  await page.getByRole('button', { name: 'تعديل المبلغ الافتتاحي' }).click();
  await page.getByLabel('ليرة سورية (ل.س)').fill('1000');
  await page.getByLabel('السبب (إجباري)').fill('ضلت من الوردية القديمة');
  await save.click();
  await save.click();
  await expect(page.getByText('ضلت من الوردية القديمة')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/corrected.png', fullPage: true });
  const open = await api<ShiftJson>(rq, 'GET', `/retail/shifts/current?locationId=${store.id}`);
  expect(syp(open)).toMatchObject({ opening: '100000', expected: '100000' });
});

test('a piece the system does not have goes to the stock team, and the answer comes back', async ({
  page,
}) => {
  await login(page);
  const n = Date.now().toString(36).toUpperCase();
  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  const scan = page.getByLabel('الباركود');
  await expect(start.or(scan)).toBeVisible();
  if (await start.isVisible()) await start.click();
  await expect(scan).toBeFocused();
  await page.keyboard.type(`77${n}`, { delay: 5 });
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'خبّر المخزون عنها' }).click();
  await page.getByLabel('شو القطعة؟').fill(`ثوب سماوي ${n}`);
  await page.screenshot({ path: 'e2e/screenshots/missing-ask.png' });
  await page.getByRole('button', { name: 'ابعت للمخزون' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(scan).toBeFocused();

  await page.goto('/stock');
  await expect(page.getByText(`ثوب سماوي ${n}`)).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/missing-stock.png' });
  await page.getByLabel(`الجواب عن ثوب سماوي ${n}`).fill(`دخلت ${n}`);
  await page
    .locator('div.rounded-xl', { hasText: `ثوب سماوي ${n}` })
    .getByRole('button', { name: 'جاوب الكاشير' })
    .click();
  await expect(page.getByText(`ثوب سماوي ${n}`)).toBeHidden();

  await page.goto('/pos');
  const answer = page.getByText(`جواب المخزون عن «ثوب سماوي ${n}»:`);
  await expect(answer).toBeVisible();
  await expect(page.getByText(`دخلت ${n}`)).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/missing-answer.png' });
  await page
    .locator('div.bg-ok-soft', { hasText: `ثوب سماوي ${n}` })
    .getByRole('button', { name: 'قرأتها' })
    .click();
  await expect(answer).toBeHidden();
});

test('a receipt far below what the goods cost here is asked about', async ({ page }) => {
  await login(page);
  const n = Date.now().toString(36).toUpperCase();
  const { rq, store, other } = await stocked(page, n);
  // The size 58 was never here; 56 of the same product costs 5.00 $.
  const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
    kind: 'RECEIVE',
    locationId: store.id,
  });
  await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
    barcode: other.barcode,
    scanId: crypto.randomUUID(),
  });
  const cost = async (amount: string) =>
    api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${other.id}`, {
      unitCost: { amount, currency: 'USD' },
    });
  await cost('100');
  await page.goto(`/sessions/${s.id}`);
  await expect(page.getByText('في كلفة شكلها غلط')).toBeVisible();
  await expect(page.getByText(/ونفس الموديل هون بحوالي/)).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/cost-warning.png', fullPage: true });
  await cost('500');
  await page.reload();
  await expect(page.getByText('من وين إجت هالبضاعة؟')).toBeVisible();
  await expect(page.getByText('في كلفة شكلها غلط')).toBeHidden();
});

test('labels of what the store holds open fast, and are drawn only to print', async ({ page }) => {
  await login(page);
  const n = Date.now().toString(36).toUpperCase();
  await stocked(page, n);
  await page.goto('/labels');
  await page
    .getByRole('button', { name: /^الموجود ب/ })
    .last()
    .click();
  await page.getByRole('button', { name: new RegExp(`^ثوب ${n}`) }).click();
  await expect(page.getByRole('button', { name: 'اطبع 3 ملصق' })).toBeEnabled();
  const sheets = page.locator('div.hidden[dir=ltr] > div');
  await expect(sheets).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await expect(sheets).toHaveCount(3);
  await expect(sheets.first().locator('svg')).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(sheets).toHaveCount(0);
});
