import { expect, test } from '@playwright/test';
import { api } from './setup';

// ADR-046: the owner opens the system and what needs them is said at once; each warning is answered where
// it stands; the till is never covered. TEST database, owner login.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

test('warnings open with the system, are answered in place, and never cover the till', async ({
  page,
}) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  await page.goto('/login');
  const rq = page.request;
  await api(rq, 'POST', '/auth/login', { email: EMAIL, password: PASSWORD });
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '144' });
  await api(rq, 'PUT', '/rates/shop', { rate: '144', buyRate: null });
  const accounts = await api<{ id: string; code: string }[]>(rq, 'GET', '/accounting/accounts');
  const of = (code: string) => accounts.find((a) => a.code === code)!.id;
  const n = Date.now().toString(36).toUpperCase();
  const receipt = async (memo: string, amount: string) => {
    const res = await rq.fetch('/api/v1/accounting/entries', {
      method: 'POST',
      headers: { 'idempotency-key': crypto.randomUUID() },
      data: {
        kind: 'RECEIPT',
        boxId: of('110102'),
        counterAccountId: of('4101'),
        amount,
        memo,
      },
    });
    expect(res.ok(), await res.text()).toBe(true);
  };
  await receipt(`قبض من هباش ${n} — شام كاش`, '146150');
  await receipt(`قبض من سامر ${n} — شام كاش`, '2000');
  const mine = async () =>
    (await api<{ memo?: string }[]>(rq, 'GET', '/alerts')).filter((a) => a.memo?.includes(n))
      .length;
  expect(await mine()).toBe(2);

  // ── The till: only the count in the header ───────────────────────────────────────────────────
  const box = page.getByRole('dialog', { name: /بدها انتباهك/ });
  await page.goto('/pos');
  await expect(page.getByRole('link', { name: /تنبيه$/ })).toBeVisible();
  await expect(box).toBeHidden();

  // ── Anywhere else: at once ──────────────────────────────────────────────────────────────────
  await page.goto('/');
  await expect(box).toBeVisible();
  await page.screenshot({ path: '/tmp/alerts-open.png' });
  const row = (who: string) => box.getByRole('listitem').filter({ hasText: `${who} ${n}` });
  await expect(row('هباش')).toContainText('1,461.50 $');
  const move = row('هباش').getByRole('button', { name: /انقلها للمحفظة|اضغط مرة أخرى/ });
  await move.click();
  await move.click();
  await expect(row('هباش')).toBeHidden();
  await row('سامر').getByRole('button', { name: 'المصاري بالدرج، صح' }).click();
  await expect(row('سامر')).toBeHidden();
  expect(await mine()).toBe(0);
  await box.getByRole('button', { name: 'شفتهن' }).click();
  await expect(box).toBeHidden();
  await expect(page.getByRole('heading', { name: /شو بدو انتباهك/ })).toBeVisible();
  await page.screenshot({ path: '/tmp/alerts-today.png', fullPage: true });

  // ── Seen today: not again, until there is a new one ──────────────────────────────────────────
  await page.reload();
  await expect(page.getByRole('heading', { name: /شو بدو انتباهك/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /تنبيه$/ })).toBeVisible();
  await expect(box).toBeHidden();
  await receipt(`قبض جديد ${n} — شام كاش`, '500');
  await page.reload();
  await expect(row('قبض جديد')).toBeVisible();
  await row('قبض جديد').getByRole('link', { name: 'شوف السند' }).click();
  await expect(page).toHaveURL(/finance\/entries/);
  await expect(page.getByText(`قبض جديد ${n}`).first()).toBeVisible();
});
