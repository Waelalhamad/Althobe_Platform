import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../shared/permissions.js';
import { actorWith, createTestContext, stock, type World } from '../../../test/helpers.js';

// The store's prices and price labels (ADR-028), on the Neon test database.

const t = createTestContext();
const pricing = t.services.pricing;
let w: World;

beforeEach(async () => {
  w = await t.reset();
  await t.services.rates.setRate({ currency: 'SYP', rate: '144' }, w.owner);
  await stock(t.services, w, w.x, w.store, 4);
  await stock(t.services, w, w.y, w.store, 2);
});
afterAll(async () => t.close());

const row = async (variantId: string) =>
  (await pricing.list({ locationId: w.store.id }, w.owner)).find(
    (r) => r.variant.id === variantId,
  )!;
const dollars = async (variantId: string, cents: string) =>
  t.services.catalogue.setPrices(
    { variantIds: [variantId], retailUsd: cents, retailSyp: null },
    w.owner,
  );

describe('the shop rate', () => {
  it('follows the books’ rate until the owner sets one; then the till keeps it when the books move', async () => {
    await dollars(w.x.id, '3500');
    expect(await t.services.rates.shopRate()).toMatchObject({ rate: '144', own: false });
    expect((await row(w.x.id)).price).toBe(510_000n);

    await t.services.rates.setShopRate({ rate: '144' }, w.owner);
    await t.services.rates.setRate({ currency: 'SYP', rate: '160' }, w.owner);
    expect((await row(w.x.id)).price).toBe(510_000n);
    const till = await t.services.retail.lookup(w.x.barcode, w.store.id, w.owner);
    expect(till.price).toBe(510_000n);
    const pack = await t.services.retail.offlinePack(w.store.id, w.owner);
    expect(pack.variants.find((v) => v.id === w.x.id)!.price).toBe(510_000n);

    expect(await pricing.ratePreview({ locationId: w.store.id, rate: '147' }, w.owner)).toEqual({
      products: 1,
      pieces: 4,
    });
    // 35 $ × 144.5 still rounds up to 5,100: nothing to reprint.
    expect(await pricing.ratePreview({ locationId: w.store.id, rate: '144.5' }, w.owner)).toEqual({
      products: 0,
      pieces: 0,
    });
    const cashier = actorWith(w.owner, [PERMISSIONS.retail.sell]);
    await expect(t.services.rates.setShopRate({ rate: '1' }, cashier)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });
});

describe('price labels', () => {
  it('asks for labels never printed, at another price, or for pieces that came later', async () => {
    expect(await row(w.x.id)).toMatchObject({ need: 'NO_PRICE', labels: 0, price: null });
    await dollars(w.x.id, '3500');
    expect(await row(w.x.id)).toMatchObject({ need: 'NEVER', labels: 4, printedPrice: null });

    const print = async (price: bigint) =>
      pricing.markPrinted(
        { locationId: w.store.id, labels: [{ variantId: w.x.id, price: price.toString() }] },
        w.owner,
      );
    await print(510_000n);
    expect(await row(w.x.id)).toMatchObject({ need: 'NONE', labels: 0, printedPrice: 510_000n });

    // Three more pieces: only they need one.
    await stock(t.services, w, w.x, w.store, 3);
    expect(await row(w.x.id)).toMatchObject({ need: 'ARRIVED', labels: 3, quantity: 7 });

    // Another price: every piece needs a new one.
    await dollars(w.x.id, '4000');
    expect(await row(w.x.id)).toMatchObject({
      need: 'CHANGED',
      labels: 7,
      printedPrice: 510_000n,
      price: 580_000n,
    });
    await print(580_000n);
    expect(await row(w.x.id)).toMatchObject({ need: 'NONE' });
  });

  it('is for whoever prices or labels goods, and hides the cost from who may not see it', async () => {
    const cashier = actorWith(w.owner, [PERMISSIONS.inventory.view, PERMISSIONS.retail.sell]);
    await expect(pricing.list({ locationId: w.store.id }, cashier)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    const keeper = actorWith(w.owner, [PERMISSIONS.inventory.view, PERMISSIONS.inventory.receive]);
    const rows = await pricing.list({ locationId: w.store.id }, keeper);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.cost === null)).toBe(true);
    await expect(
      pricing.markPrinted(
        { locationId: w.store.id, labels: [{ variantId: w.x.id, price: '1' }] },
        cashier,
      ),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});
