import { expect, test } from '@playwright/test';
import { keyIntoAmount, notesFor, tendersFor } from '../src/change';
import { api, productWithSizes } from './setup';

// The till in three steps (ADR-014): scan → pay → done, and the screen is empty for the next
// customer. Runs against the TEST database with an owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('scan, sell partly on credit, and the till is ready again', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  const code = `POS-${Date.now().toString(36).toUpperCase()}`;
  // Headless Chrome has no printer: count the prints instead.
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

  // ── Setup through the API: 3 pieces at the store at 1,220.00 ل.س, 122 ل.س to the dollar ──
  const rq = page.request;
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '122' });
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const [piece] = await productWithSizes(rq, code, 'ثوب اختبار الصندوق', ['54']);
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
  const customer = `زبون ${piece!.barcode}`;
  await api(rq, 'POST', '/parties', { kind: 'CUSTOMER', nameAr: customer, currency: 'SYP' });
  await api(rq, 'POST', '/parties', {
    kind: 'CUSTOMER',
    nameAr: `${customer} دولار`,
    currency: 'USD',
  });
  await move('OPENING', 6);
  await move('TRANSFER', 6);
  await api(rq, 'POST', '/variants/prices', { variantIds: [piece!.id], retailSyp: '122000' });

  // ── The shift opens from the last count, in one tap ─────────────────────────────────────────
  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  // A closed shift shows «ابدأ البيع»; an open one the scanner. isVisible() does not wait.
  await expect(start.or(page.getByLabel('الباركود'))).toBeVisible({ timeout: 30_000 });
  if (await start.isVisible()) await start.click();
  await expect(page.getByLabel('الباركود')).toBeFocused({ timeout: 30_000 });

  // ── Scan twice: one line of 2, the total in large figures ───────────────────────────────────
  for (let i = 0; i < 2; i++) {
    await page.keyboard.type(piece!.barcode, { delay: 5 });
    await page.keyboard.press('Enter');
    await expect(page.getByText('1,220 ل.س').or(page.getByText('2,440 ل.س')).first()).toBeVisible({
      timeout: 60_000,
    });
  }
  await expect(page.getByText('2,440 ل.س').first()).toBeVisible({ timeout: 60_000 });

  // ── The calculator (ADR-027): 10 $ at 122 is 1,220 ل.س ──────────────────────────────────────
  await page.getByRole('button', { name: /حاسبة/ }).click();
  await page.getByLabel('دولار ($)').fill('10');
  await expect(page.getByLabel('ليرة سورية (ل.س)')).toHaveValue(/^1,?220$/);
  await page.keyboard.press('Escape');

  // ── An extra Enter from the scanner pays nothing: the next scan is still a piece (2026-12-27) ─
  await page.getByLabel('الباركود').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type(piece!.barcode, { delay: 5 });
  await page.keyboard.press('Enter');
  await expect(page.getByText('3,660 ل.س').first()).toBeVisible();
  await expect(page.getByText(/تم البيع/)).toBeHidden();
  await expect(page.getByText('أعطاني مبلغ تاني')).toHaveCount(0);

  // ── On credit: a barcode in the cash box is refused, the rest goes on the account ───────────
  await page.getByRole('button', { name: /المزيد/ }).click();
  await page.getByRole('button', { name: /بيع بالدين/ }).click();
  const credit = page.getByRole('dialog', { name: 'بيع بالدين' });
  // One kept in dollars is shown with why he cannot be picked, not «ما في زبون بهالاسم».
  await credit.getByPlaceholder('اسم الزبون…').fill(`${customer} دولار`);
  await expect(credit.getByText(/حسابه بعملة «دولار»/)).toBeVisible();
  await expect(credit.getByRole('link', { name: /افتح حسابه/ })).toBeVisible();
  await expect(credit.getByText(/ما في زبون بهالاسم/)).toBeHidden();
  await page.screenshot({ path: '/tmp/usd-customer.png' });
  await credit.getByPlaceholder('اسم الزبون…').fill(customer);
  await credit.getByRole('button', { name: customer }).click();
  const cash = credit.getByLabel('دفع هلق كاش (ل.س)');
  const save = credit.getByRole('button', { name: /سجّل البيعة|اضغط مرة أخرى/ });
  await cash.fill(piece!.barcode);
  await page.keyboard.press('Enter');
  await expect(credit.getByText(/لازم يكون أقل من الفاتورة/)).toBeVisible();
  await expect(save).toBeDisabled();
  await cash.fill('660');
  await expect(credit.getByText('3,000 ل.س')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/credit.png' });
  await save.click();
  await save.click();

  // ── Done: the message, one print, and the till empty again ──────────────────────────────────
  await expect(page.getByText(/تم البيع — فاتورة/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(`على حساب ${customer}: 3,000 ل.س`)).toBeVisible();
  // The receipt prints 300 ms after the message.
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { prints: number }).prints))
    .toBe(1);
  await page.getByRole('button', { name: /زبون جديد/ }).click();
  await expect(page.getByText('امسح أول قطعة')).toBeVisible();
  await page.getByRole('button', { name: /المزيد/ }).click();
  await expect(page.getByRole('link', { name: 'آخر فاتورة' })).toBeVisible();

  // ── What to give back, after the sale (ADR-035) ─────────────────────────────────────────────
  const scanner = page.getByLabel('الباركود');
  const scan = async () => {
    await page.keyboard.type(piece!.barcode, { delay: 5 });
    await page.keyboard.press('Enter');
  };
  const doneBox = page.getByRole('dialog', { name: 'تم البيع' });
  const pay = page.getByRole('button', { name: '✓ دفع المبلغ كامل' });
  await scanner.focus();
  await scan();
  await expect(pay).toBeEnabled();
  await pay.click();
  await expect(doneBox.getByText('أعطاك أكتر؟')).toBeVisible();
  await doneBox.getByRole('button', { name: '1,500 ل.س' }).click();
  await expect(doneBox.getByRole('status')).toContainText('رجّعله');
  await expect(doneBox.getByRole('status')).toContainText('280 ل.س');
  await page.screenshot({ path: 'e2e/screenshots/change.png' });
  // An amount on the keyboard, and a stray Enter, stay an amount.
  await doneBox.getByRole('button', { name: 'مبلغ تاني' }).click();
  await page.keyboard.type('2000');
  await page.keyboard.press('Enter');
  await expect(doneBox.getByRole('status')).toContainText('780 ل.س');
  await expect(doneBox.getByRole('status')).toContainText('500 + 200 + 50 + 3 × 10');
  await page.setViewportSize({ width: 1366, height: 650 });
  await expect(doneBox.getByRole('status')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: 'e2e/screenshots/change-typed.png' });

  // The same mistake as on 2026-12-27: a piece scanned while the amount is open. It is the next
  // customer's piece, whole, and nothing was paid with it.
  await doneBox.getByRole('button', { name: 'مبلغ تاني' }).click();
  await scan();
  await expect(doneBox).toBeHidden();
  await expect(page.getByText('المطلوب · 1 قطعة')).toBeVisible();
  await expect(page.getByText('1,220 ل.س').first()).toBeVisible();
  const [last] = await api<{ total: string; change: string; payments: { amount: string }[] }[]>(
    rq,
    'GET',
    `/retail/sales?barcode=${piece!.barcode}&locationId=${store.id}`,
  );
  expect(last).toMatchObject({ total: '122000', change: '0', payments: [{ amount: '122000' }] });
});

test('change in the notes there are', () => {
  const lira = (n: number) => BigInt(n) * 100n;
  const offered = (n: number) => tendersFor(lira(n)).map((v) => Number(v) / 100);
  expect(offered(4_700)).toEqual([5_000]);
  expect(offered(5_700)).toEqual([6_000, 10_000]);
  expect(offered(16_900)).toEqual([17_000, 20_000]);
  expect(offered(5_000)).toEqual([5_500, 6_000, 10_000]);
  expect(notesFor(lira(300))).toEqual([
    { note: 200, count: 1 },
    { note: 100, count: 1 },
  ]);
  expect(notesFor(lira(1_400))!.map((n) => `${n.count}×${n.note}`)).toEqual(['2×500', '2×200']);
  expect(notesFor(lira(65))!.map((n) => `${n.count}×${n.note}`)).toEqual(['1×25', '4×10']);
  for (const none of [3, 5, 15]) expect(notesFor(lira(none))).toBeNull();
});

test('a scan never becomes an amount', () => {
  const press = (keys: string) => {
    let typed = '';
    for (const [i, key] of [...keys].entries()) {
      const next = keyIntoAmount(typed, key);
      if ('scan' in next) return { scan: next.scan + keys.slice(i + 1) };
      typed = next.typed;
    }
    return { typed };
  };
  expect(press('17000')).toEqual({ typed: '17000' });
  for (const code of ['2000000024837', '12345678', 'KSH-0042'])
    expect(press(code)).toEqual({ scan: code });
});
