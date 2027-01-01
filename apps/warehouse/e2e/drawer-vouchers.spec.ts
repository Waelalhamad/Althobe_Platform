import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// ADR-045: vouchers written while the shift is open are in what the drawer should hold, money is taken
// out of the Sham Cash wallet with a button, and the count typed as it is matches. TEST database.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

interface ShiftJson {
  id: string;
  cash: { currency: string; expected: string }[];
  walletLeft: { currency: string; left: string }[];
}

test('vouchers and a wallet withdrawal are counted, and the drawer closes on its count', async ({
  page,
}) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  const rq = page.request;
  const once = async <T>(url: string, data: object) => {
    const res = await rq.fetch(`/api/v1${url}`, {
      method: 'POST',
      headers: { 'idempotency-key': crypto.randomUUID() },
      data,
    });
    expect(res.ok(), await res.text()).toBe(true);
    return ((await res.json()) as { data: T }).data;
  };
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '144' });
  await api(rq, 'PUT', '/rates/shop', { rate: '144', buyRate: null });
  await api(rq, 'PUT', '/retail/wallet', {
    address: '0123456789abcdef'.repeat(2),
    ownerName: 'محل التجربة',
    isActive: true,
  });
  const store = (await api<{ id: string; code: string }[]>(rq, 'GET', '/locations')).find(
    (l) => l.code === 'STORE',
  )!;
  const n = Date.now().toString(36).toUpperCase();
  const [piece] = await productWithSizes(rq, `VCH-${n}`, `ثوب ${n}`, ['56']);
  const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
    kind: 'OPENING',
    locationId: store.id,
  });
  await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
    barcode: piece!.barcode,
    scanId: crypto.randomUUID(),
  });
  await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${piece!.id}`, {
    quantity: 5,
    unitCost: { amount: '1000', currency: 'USD' },
  });
  await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  await api(rq, 'POST', '/variants/prices', { variantIds: [piece!.id], retailUsd: '2000' });

  // A clean start: a new shift with 10,000 ل.س in the drawer.
  const running = await api<ShiftJson | null>(
    rq,
    'GET',
    `/retail/shifts/current?locationId=${store.id}`,
  );
  if (running)
    await api(rq, 'POST', `/retail/shifts/${running.id}/close`, {
      counted: Object.fromEntries(
        running.cash.map((c) => [c.currency, c.expected.replace('-', '')]),
      ),
      note: 'بداية الفحص',
    });
  const shift = await api<ShiftJson>(rq, 'POST', '/retail/shifts', {
    locationId: store.id,
    opening: { SYP: '1000000' },
    note: 'بداية الفحص',
  });
  const walletBefore = BigInt(shift.walletLeft.find((v) => v.currency === 'SYP')!.left);
  for (const method of ['CASH', 'SHAM_CASH'])
    await once('/retail/sales', {
      shiftId: shift.id,
      lines: [{ variantId: piece!.id, quantity: 1 }],
      payments: [{ method, currency: 'SYP', amount: '290000' }],
    });

  // 7,200 ل.س out for 50 $.
  const accounts = await api<{ id: string; code: string }[]>(rq, 'GET', '/accounting/accounts');
  const of = (code: string) => accounts.find((a) => a.code === code)!.id;
  await once('/accounting/entries', {
    kind: 'EXCHANGE',
    fromBoxId: of('110101'),
    fromAmount: '720000',
    toBoxId: of('110102'),
    toAmount: '5000',
  });

  await page.goto(`/pos/shifts/${shift.id}`);
  await expect(page.getByText('طلع 7,200 ل.س').first()).toBeVisible();
  await expect(page.getByText('دخل 50 $').first()).toBeVisible();

  // ── 2,000 ل.س out of the wallet, 5 of them its fee ──────────────────────────────────────────
  await page.getByRole('button', { name: /سحبت للدرج/ }).click();
  const sheet = page.getByRole('dialog', { name: 'سحبت من شام كاش للدرج' });
  const save = sheet.getByRole('button', { name: /سجّل السحب|اضغط مرة أخرى/ });
  await sheet.getByLabel(/كم حطيت بالدرج/).fill('99999999');
  await expect(sheet.getByText(/أكتر من يلي بالمحفظة/)).toBeVisible();
  await expect(save).toBeDisabled();
  await sheet.getByLabel(/كم حطيت بالدرج/).fill('1995');
  await sheet.getByLabel(/عمولة السحب/).fill('5');
  await page.screenshot({ path: '/tmp/withdraw.png' });
  await save.click();
  await save.click();
  await expect(sheet).toBeHidden();
  await page.getByText(/السندات والتصريفات يلي انحسبت بالدرج \(2\)/).click();
  await expect(page.getByText('سحب من شام كاش للدرج')).toBeVisible();
  // 10,000 + 2,900 − 7,200 + 1,995.
  await expect(page.getByText('المفروض: 7,695 ل.س')).toBeVisible();
  await page.screenshot({ path: '/tmp/shift-moves.png', fullPage: true });
  const now = await api<ShiftJson>(rq, 'GET', `/retail/shifts/${shift.id}`);
  expect(BigInt(now.walletLeft.find((v) => v.currency === 'SYP')!.left) - walletBefore).toBe(
    90_000n,
  );

  // ── 695 ل.س out of the drawer for coffee, from the till, with why (ADR-047) ──────────────────
  await page.goto('/pos');
  await page.getByRole('button', { name: /المزيد/ }).click();
  await page.getByRole('button', { name: /مصروف من الدرج/ }).click();
  const expense = page.getByRole('dialog', { name: '💸 مصروف من الدرج' });
  const spend = expense.getByRole('button', { name: /سجّل المصروف|اضغط مرة أخرى/ });
  await expense.getByLabel(/كم طلع من الدرج/).fill('7696');
  await expect(expense.getByText(/المفروض بالدرج 7,695 ل.س بس/)).toBeVisible();
  await expense.getByLabel(/كم طلع من الدرج/).fill('695');
  await expense.getByRole('button', { name: /ضيافة/ }).click();
  await expect(spend).toBeDisabled(); // not without a reason
  await expense.getByLabel('السبب (إجباري)').fill('قهوة للزباين');
  await expect(expense.getByText('المفروض يضل بالدرج: 7,000 ل.س')).toBeVisible();
  await page.screenshot({ path: '/tmp/expense.png' });
  await spend.click();
  await spend.click();
  await expect(expense).toBeHidden();
  await expect(page.getByLabel('الباركود')).toBeFocused();
  await page.goto(`/pos/shifts/${shift.id}`);
  await page.getByText(/السندات والتصريفات يلي انحسبت بالدرج \(3\)/).click();
  await expect(page.getByText('مصروف من الدرج (الضيافة والنظافة) — قهوة للزباين')).toBeVisible();

  // ── The count as it is: it matches, and no reason is asked for ───────────────────────────────
  await page.getByLabel('المعدود — ليرة سورية').fill('7000');
  await page.getByLabel('المعدود — دولار').fill('50');
  await expect(page.getByText('✓ مطابق')).toHaveCount(2);
  const close = page.getByRole('button', { name: /^إغلاق الوردية$|اضغط مرة أخرى/ });
  await close.click();
  await close.click();
  await expect(page.getByText(/أُغلقت .* بواسطة/)).toBeVisible();

  // ── A voucher after closing: the next opening already has it ─────────────────────────────────
  await once('/accounting/entries', {
    kind: 'PAYMENT',
    boxId: of('110101'),
    counterAccountId: of('5203'),
    amount: '50000',
    memo: 'كهرباء',
  });
  await page.goto('/pos');
  await expect(page.getByText(/آخر معدود 7,000 ل.س، طلع 500 ل.س/)).toBeVisible();
  await expect(page.getByLabel('ليرة سورية (ل.س)')).toHaveValue('6500');
  await page.screenshot({ path: '/tmp/open-moved.png' });
  await page.getByRole('button', { name: 'ابدأ البيع' }).click();
  await expect(page.getByLabel('الباركود')).toBeVisible();
});
