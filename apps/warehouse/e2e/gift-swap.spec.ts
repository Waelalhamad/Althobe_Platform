import { expect } from '@playwright/test';
import { api, productWithSizes, test } from './setup';

// ADR-043: a gift given in the wrong size is swapped from the gifts page, at the store: the piece
// goes back on the shelf, the other leaves, and the gift shows both. TEST database, owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('a gifted piece is swapped for another size', async ({ page }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  const code = `GFT-${Date.now().toString(36).toUpperCase()}`;
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  const rq = page.request;
  const locations = await api<{ id: string; code: string }[]>(rq, 'GET', '/locations');
  const store = locations.find((l) => l.code === 'STORE')!;
  const [small, large] = await productWithSizes(rq, code, `ثوب هدية ${code}`, ['54', '56']);
  const session = async (kind: string, pieces: { id: string; barcode: string }[]) => {
    const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
      kind,
      locationId: store.id,
    });
    for (const p of pieces) {
      await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
        barcode: p.barcode,
        scanId: crypto.randomUUID(),
      });
      if (kind === 'OPENING') {
        await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${p.id}`, {
          quantity: 2,
          unitCost: { amount: '2000', currency: 'USD' },
        });
      }
    }
    return s.id;
  };
  await api(rq, 'POST', `/scan-sessions/${await session('OPENING', [small!, large!])}/commit`);
  await api(rq, 'POST', `/gifts/${await session('GIFT', [small!])}`, {
    recipient: { name: `ضيف ${code}`, kind: 'CUSTOMER' },
    occasion: 'افتتاح',
  });

  await page.goto('/pos/return');
  await page.getByRole('link', { name: /كانت هدية/ }).click();
  await page.getByRole('button', { name: '🔁 تبديل' }).first().click();
  const sheet = page.getByRole('dialog', { name: `تبديل هدية — ضيف ${code}` });
  await sheet.getByRole('button', { name: 'القياس', exact: true }).click();
  await sheet.getByLabel('شو أخد بدالها؟').fill(large!.barcode);
  await sheet.getByLabel('شو أخد بدالها؟').press('Enter');
  await expect(sheet.getByText('الموجود هون: 2')).toBeVisible();
  await page.screenshot({ path: '/tmp/gift-swap.png' });
  await sheet.getByRole('button', { name: '🔁 بدّل' }).click();
  await expect(page.getByText('تبدّلت الهدية')).toBeVisible();
  await expect(sheet).toBeHidden();
  // On this gift: what they brought back, and what they have now.
  await expect(
    page.getByText(`رجّع ثوب هدية ${code} · 54، وأخد ثوب هدية ${code} · 56`),
  ).toBeVisible();
  await page.screenshot({ path: '/tmp/gift-swapped.png' });

  const left = async (id: string) =>
    (
      await api<{ variant: { id: string }; balance: { quantity: number } }[]>(
        rq,
        'GET',
        `/inventory/balances?locationId=${store.id}`,
      )
    ).find((r) => r.variant.id === id)?.balance.quantity;
  expect([await left(small!.id), await left(large!.id)]).toEqual([2, 1]);
});
