import { expect } from '@playwright/test';
import {
  answerOf,
  byCode,
  differences,
  FEW,
  matchesWords,
  nextQuestion,
  NONE,
  piecesLeft,
  type Answers,
  type Piece,
} from '../src/find-piece';
import { shotOf } from '../src/photo-names';
import { api, ensureOptionType, test } from './setup';

// ADR-033: a piece whose barcode is gone. First the questions themselves, without a browser; then a
// cashier finding a thobe by tapping, a wrong one taken back, and a folder of photos.

const EMAIL = process.env.E2E_EMAIL ?? 'tester@althobe.local';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

const piece = (sku: string, look: Record<string, string>, over: Partial<Piece> = {}): Piece => ({
  id: sku,
  sku,
  barcode: `20${sku.length}${sku}`,
  codes: [],
  kind: 'ثوب',
  title: Object.values(look).join(' · '),
  size: look['القياس'] ?? null,
  productId: sku,
  photoId: null,
  price: '410000',
  available: 1,
  options: Object.entries(look).map(([group, value]) => ({ group, key: null, value })),
  ...over,
});

/** Every colour × size × way of closing: 2 × 3 × 4 = 24 thobes; buttons and zips never together. */
const rack = ['كحلي', 'فضي'].flatMap((colour) =>
  ['58', '54', '56'].flatMap((size) => [
    piece(`${colour}-${size}-a`, { اللون: colour, القياس: size, السحاب: 'مدفون', القماش: 'جاكور' }),
    piece(`${colour}-${size}-b`, { اللون: colour, القياس: size, السحاب: 'ظاهر', القماش: 'رايكون' }),
    piece(`${colour}-${size}-c`, { اللون: colour, القياس: size, الزر: 'ملكي', القماش: 'جاكور' }),
    piece(`${colour}-${size}-d`, { اللون: colour, القياس: size, القماش: 'سويسري' }),
  ]),
);

test.describe('the questions', () => {
  test('ask the fabric, then the colours it comes in, then the size, and stop when few are left', () => {
    expect(nextQuestion(rack, {})).toMatchObject({
      id: 'fabric',
      choices: ['جاكور', 'رايكون', 'سويسري'],
    });
    // Only the colours in that fabric: here silver comes in jacquard alone.
    const shelf = rack.filter((p) => p.sku.startsWith('كحلي') || p.sku.endsWith('a'));
    const more = [...shelf, ...shelf.map((p) => ({ ...p, sku: `${p.sku}2` }))];
    const colours = (fabric: string) =>
      nextQuestion(piecesLeft(more, { fabric }), { fabric }, ['size', 'front']);
    expect(colours('جاكور')).toMatchObject({ id: 'colour', choices: ['كحلي', 'فضي'] });
    expect(colours('رايكون')).toBeNull(); // navy only: nothing to ask
    // Without a fabric to tell apart, the colour is first and the size after it.
    const left = piecesLeft(rack, { colour: 'كحلي' });
    expect(nextQuestion(rack, {}, ['fabric'])!.id).toBe('colour');
    expect(nextQuestion(left, { colour: 'كحلي' }, ['fabric'])).toMatchObject({
      id: 'size',
      choices: ['54', '56', '58'],
    });
    const few = piecesLeft(rack, { colour: 'كحلي', size: '56' });
    expect(few).toHaveLength(4);
    expect(nextQuestion(few, { colour: 'كحلي', size: '56' })).toBeNull();
    expect(differences(few)).toEqual(['front', 'fabric']);
  });

  test('one question covers zips and buttons, and a piece with neither has its own answer', () => {
    const front = nextQuestion(rack, {}, ['fabric', 'colour', 'size'])!;
    expect(front.id).toBe('front');
    expect(front.choices).toEqual(['سحاب مدفون', 'سحاب ظاهر', 'زر ملكي', NONE]);
    expect(piecesLeft(rack, { front: NONE }).every((p) => p.sku.endsWith('d'))).toBe(true);
  });

  test('never ask what tells nothing apart, nor one answer per piece', () => {
    const perfumes = Array.from({ length: 30 }, (_, i) =>
      piece(`ATR-${i}`, { 'ماركة العطر': `عطر ${i}` }, { kind: 'عطر' }),
    );
    expect(nextQuestion(perfumes, {})).toBeNull();
    const same = Array.from({ length: 10 }, (_, i) => piece(`S-${i}`, { اللون: 'أسود' }));
    expect(nextQuestion(same, {})).toBeNull();
  });

  test('every piece is reached by answering truly', () => {
    for (const p of rack) {
      const answers: Answers = {};
      let left = rack;
      for (let q = nextQuestion(left, answers); q; q = nextQuestion(left, answers)) {
        expect(q.choices).toContain(answerOf(p, q.id));
        answers[q.id] = answerOf(p, q.id);
        left = piecesLeft(rack, answers);
      }
      expect(left).toContain(p);
      expect(left.length).toBeLessThanOrEqual(FEW);
    }
  });

  test('words and codes find it too, however they are written', () => {
    const p = piece('THW-QTR-56', { الموديل: 'قطري', القماش: 'جوخ أبيض', القياس: '56' });
    expect(matchesWords(p, 'ابيض قطرى ٥٦')).toBe(true);
    expect(matchesWords(p, 'قطري 58')).toBe(false);
    expect(byCode([p], 'thw-qtr-56')).toBe(p);
    expect(byCode([p], 'thw-qtr')).toBeUndefined();
  });

  test('a photo goes where its name says', () => {
    expect(shotOf('THW-2P-MA-GU-BTR-main.jpg')).toEqual({
      code: 'THW-2P-MA-GU-BTR',
      shows: 'main',
      n: 1,
    });
    expect(shotOf('thw-2p-bk-main-2.JPG')).toEqual({ code: 'THW-2P-BK', shows: 'main', n: 2 });
    expect(shotOf('THW-2P-BK-ref.jpg')).toMatchObject({ shows: 'ref' });
    expect(shotOf('DSC06950.JPG')).toBeNull();
  });
});

test('a cashier finds a thobe without its barcode, takes back a wrong one, and sells', async ({
  page,
}) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_EMAIL) for an owner login on the TEST database');
  const n = Date.now().toString(36).toUpperCase();
  const kind = `ثوب ${n}`;
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('heading', { name: 'اليوم', exact: true })).toBeVisible();

  // ── Two fabrics × two colours × two fronts × three sizes, one of each at the store ───────────
  const rq = page.request;
  await api(rq, 'PUT', '/rates', { currency: 'SYP', rate: '100' });
  await api(rq, 'PUT', '/rates/shop', { rate: '100', buyRate: null });
  const store = (await api<{ id: string; code: string }[]>(rq, 'GET', '/locations')).find(
    (l) => l.code === 'STORE',
  )!;
  const colour = await ensureOptionType(rq, 'اللون', ['كحلي', 'جوزي']);
  const fabric = await ensureOptionType(rq, 'القماش', ['جاكور', 'رايكون']);
  const zip = await ensureOptionType(rq, 'السحاب', ['مدفون', 'ظاهر']);
  const size = await ensureOptionType(rq, 'القياس', ['54', '56', '58']);
  const category = await api<{ id: string }>(rq, 'POST', '/categories', {
    code: `FND-${n}`,
    nameAr: kind,
    groupIds: [fabric.id, colour.id, zip.id, size.id],
  });
  const { created } = await api<{ created: { id: string; barcode: string }[] }>(
    rq,
    'POST',
    `/categories/${category.id}/products/generate`,
    {
      selections: [
        { groupId: fabric.id, valueIds: fabric.valueIds('جاكور', 'رايكون') },
        { groupId: colour.id, valueIds: colour.valueIds('كحلي', 'جوزي') },
        { groupId: zip.id, valueIds: zip.valueIds('مدفون', 'ظاهر') },
        { groupId: size.id, valueIds: size.valueIds('54', '56', '58') },
      ],
    },
  );
  expect(created).toHaveLength(24);
  const s = await api<{ id: string }>(rq, 'POST', '/scan-sessions', {
    kind: 'RECEIVE',
    locationId: store.id,
  });
  for (const v of created) {
    await api(rq, 'POST', `/scan-sessions/${s.id}/scans`, {
      barcode: v.barcode,
      scanId: crypto.randomUUID(),
    });
    await api(rq, 'PATCH', `/scan-sessions/${s.id}/lines/${v.id}`, {
      quantity: 1,
      unitCost: { amount: '500', currency: 'USD' },
    });
  }
  await api(rq, 'POST', `/parties/receipts/${s.id}`, { source: 'OPENING' });
  await api(rq, 'POST', '/variants/prices', {
    variantIds: created.map((v) => v.id),
    retailSyp: '100000',
  });

  await page.goto('/pos');
  const startSelling = page.getByRole('button', { name: 'ابدأ البيع' });
  await expect(startSelling.or(page.getByLabel('الباركود'))).toBeVisible();
  if (await startSelling.isVisible()) await startSelling.click();

  // ── Kind, fabric, colour: six are left, told apart by their front and size ──────────────────
  await page.getByRole('button', { name: new RegExp(kind) }).click();
  const finder = page.getByRole('dialog', { name: 'لاقي القطعة' });
  await expect(finder.getByText('شو القماش؟')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/find-fabric.png' });
  await finder.getByRole('button', { name: 'جاكور' }).click();
  await expect(finder.getByText('شو اللون؟')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/find-colour.png' });
  await finder.getByRole('button', { name: 'كحلي' }).click();
  await expect(finder.getByText('أي وحدة؟')).toBeVisible();
  await expect(finder.getByRole('button', { name: /1,000 ل\.س/ })).toHaveCount(6);
  await finder.getByLabel('بحث').fill('56');
  await expect(finder.getByRole('button', { name: /1,000 ل\.س/ })).toHaveCount(2);
  await page.screenshot({ path: 'e2e/screenshots/find-cards.png' });
  await finder.getByRole('button', { name: /سحاب مدفون/ }).click();
  await expect(page.getByText(/نزلت عالفاتورة/)).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/till.png' });

  // ── Not that one: it leaves the bill, and the choice is open again ──────────────────────────
  await page.getByRole('button', { name: 'مو هي؟ رجّعني' }).click();
  await expect(finder).toBeVisible();
  await finder.getByLabel('بحث').fill('كحلي ظاهر 56 جاكور');
  await page.keyboard.press('Enter');
  await expect(finder).toBeHidden();
  await expect(page.getByText(/نزلت عالفاتورة/)).toBeVisible();
  await page.getByRole('button', { name: /دفع المبلغ كامل/ }).click();
  await expect(page.getByText(/تم البيع — فاتورة/)).toBeVisible();
  await page.getByRole('button', { name: /زبون جديد/ }).click();

  // ── Sold: it is not offered again, before the next full copy arrives ────────────────────────
  await page.getByRole('button', { name: new RegExp(kind) }).click();
  await finder.getByLabel('بحث').fill('كحلي 56 جاكور');
  await expect(finder.getByRole('button', { name: /1,000 ل\.س/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(finder).toBeHidden();
});
