import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// ADR-039: the invoice as a PDF to send. A small one owed in dollars from the till, and a long one
// whose pieces go over more than one page. TEST database, owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

/** The pages of a PDF, after checking that every object is where its table says. */
function pagesOf(path: string): number {
  const file = readFileSync(path).toString('latin1');
  expect(file.startsWith('%PDF-1.4')).toBe(true);
  const table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(file)![1]);
  expect(file.slice(table, table + 4)).toBe('xref');
  const offsets = [...file.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((at, i) => {
    expect(file.slice(at, at + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
  });
  return Number(/\/Count (\d+)/.exec(file)![1]);
}

test('an invoice to send: one page from the till, and as many as it needs', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  test.setTimeout(180_000);
  const n = Date.now().toString(36).toUpperCase();
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  const rq = page.request;
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '144' });
  await api(rq, 'PUT', '/rates/shop', { rate: '144', buyRate: null });
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const wh1 = locations.find((l) => l.code === 'WH1')!;
  const store = locations.find((l) => l.code === 'STORE')!;
  const sizes = Array.from({ length: 16 }, (_, i) => String(40 + i));
  const pieces = await productWithSizes(rq, `INV-${n}`, `ثوب ${n}`, sizes);
  for (const kind of ['OPENING', 'TRANSFER'] as const) {
    const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
      kind,
      locationId: wh1.id,
      ...(kind === 'TRANSFER' ? { toLocationId: store.id } : {}),
    });
    for (const v of pieces) {
      await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
        barcode: v.barcode,
        scanId: crypto.randomUUID(),
      });
      await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${v.id}`, {
        quantity: 3,
        ...(kind === 'OPENING' ? { unitCost: { amount: '1000', currency: 'USD' } } : {}),
      });
    }
    await api(rq, 'POST', `/scan-sessions/${s.id}/commit`);
  }
  await api(rq, 'POST', '/variants/prices', {
    variantIds: pieces.map((p) => p.id),
    retailUsd: '2000',
  });
  const party = await api<{ id: string }>(rq, 'POST', '/parties', {
    kind: 'CUSTOMER',
    nameAr: `عبدالقادر ${n}`,
    phone: '0933123456',
    currency: 'USD',
  });

  await page.goto('/pos');
  const start = page.getByRole('button', { name: 'ابدأ البيع' });
  const scanner = page.getByLabel('الباركود');
  await expect(start.or(scanner)).toBeVisible();
  if (await start.isVisible()) await start.click();
  await expect(scanner).toBeFocused();
  const shift = await api<{ id: string }>(
    rq,
    'GET',
    `/retail/shifts/current?locationId=${store.id}`,
  );
  const sell = async (data: object) => {
    const r = await rq.post('/api/v1/retail/sales', {
      data: { shiftId: shift.id, ...data },
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expect(r.ok(), await r.text()).toBe(true);
    return ((await r.json()) as { data: { id: string } }).data.id;
  };
  const dialog = page.getByRole('dialog', { name: 'فاتورة PDF للزبون' });
  const download = async (to: string) => {
    await expect(dialog.getByAltText('شكل الملف')).toBeVisible();
    const got = page.waitForEvent('download');
    await dialog.getByRole('button', { name: '⬇ نزّل الملف' }).click();
    const file = await got;
    expect(file.suggestedFilename()).toMatch(/^فاتورة الثوب العربي \d{4}-\d+\.pdf$/);
    await file.saveAs(to);
    return pagesOf(to);
  };

  // ── From the till, right after the sale ──────────────────────────────────────────────────────
  await page.keyboard.type(pieces[0]!.barcode, { delay: 5 });
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '✓ دفع المبلغ كامل' }).click();
  await page.getByRole('button', { name: '📄 PDF للزبون' }).click();
  await dialog.getByLabel('اسم الزبون (اختياري)').fill('محمد الأحمد');
  expect(await download('/tmp/inv-cash.pdf')).toBe(1);
  await page.screenshot({ path: '/tmp/inv-dialog.png' });

  // ── Owed in dollars: the customer's name and number are there already ───────────────────────
  const owed = await sell({
    lines: pieces.slice(0, 2).map((p) => ({ variantId: p.id, quantity: 1 })),
    payments: [{ currency: 'USD', amount: '1000' }],
    account: { partyId: party.id, currency: 'USD', amount: '3000' },
  });
  await page.goto(`/pos/receipts/${owed}?pdf=true`);
  await expect(dialog.getByLabel('اسم الزبون (اختياري)')).toHaveValue(`عبدالقادر ${n}`);
  await expect(dialog.getByLabel('رقم الواتساب (اختياري)')).toHaveValue('0933123456');
  expect(await download('/tmp/inv-owed.pdf')).toBe(1);
  await page.evaluate(() => {
    window.open = (url) => {
      (window as unknown as { opened: string }).opened = String(url);
      return null;
    };
  });
  await dialog.getByRole('button', { name: /افتح محادثته/ }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: string }).opened)).toContain(
    'https://wa.me/963933123456?text=',
  );

  // ── Every size at once ───────────────────────────────────────────────────────────────────────
  const long = await sell({
    lines: pieces.map((p) => ({ variantId: p.id, quantity: 1 })),
    payments: [{ currency: 'SYP', amount: String(290_000 * pieces.length) }],
  });
  await page.goto(`/pos/receipts/${long}?pdf=true`);
  expect(await download('/tmp/inv-long.pdf')).toBeGreaterThan(1);

  // ── Three pieces with the longest names, a discount and the shop's address: still one page ───
  await page.route(/retail\/sales\/[0-9a-f-]+$/, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as {
      data: { lines: { variant: object }[]; [key: string]: unknown };
    };
    const title = 'خليجية · ملكي · مدفون · فلت/كويتي · جوخ هندي خلايا · رصاصي كاشف · 56';
    body.data = {
      ...body.data,
      lines: body.data.lines.slice(0, 3).map((l) => ({
        ...l,
        unitPrice: '510000',
        variant: { ...l.variant, productName: 'ثوب قطعتان', title },
      })),
      subtotal: '1530000',
      discount: '30000',
      total: '1500000',
    };
    await route.fulfill({ json: body });
  });
  await page.route('**/store/info', async (route) =>
    route.fulfill({
      json: {
        data: {
          whatsapp: '963933123456',
          phone: '011 222 3333',
          address: 'دمشق، الحميدية، جانب الجامع الأموي',
        },
      },
    }),
  );
  await page.goto(`/pos/receipts/${long}?pdf=true`);
  await expect(dialog.getByAltText('شكل الملف')).toBeVisible();
  const before = await dialog.getByAltText('شكل الملف').getAttribute('src');
  await dialog.getByLabel('اسم الزبون (اختياري)').fill('محمد الأحمد');
  await expect
    .poll(async () =>
      (await dialog.getByAltText('شكل الملف').count())
        ? dialog.getByAltText('شكل الملف').getAttribute('src')
        : before,
    )
    .not.toBe(before);
  expect(await download('/tmp/inv-three.pdf')).toBe(1);
});
