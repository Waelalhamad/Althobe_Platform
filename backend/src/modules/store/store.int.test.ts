import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { permissionsFor } from '../auth/roles.js';
import { createTestContext, pick, stock, write, type World } from '../../../test/helpers.js';

// كشخة's online store, phase 1 (ADR-024): what staff publish, and what the public sees of it.

const t = createTestContext();
const store = t.services.store;
let w: World;
let productId: string;

beforeEach(async () => {
  w = await t.reset();
  productId = w.x.product.id;
});
afterAll(async () => t.close());

/** 6,100.00 new pounds for the product's sizes; at 122 a dollar that is 50 $. */
async function priced(amount = '610000') {
  await t.services.catalogue.setProductPrices(
    { productIds: [productId], retailSyp: amount },
    w.owner,
  );
}

async function published() {
  await priced();
  return store.setListing(productId, { published: true }, w.owner);
}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);

describe('publishing a product to the store', () => {
  it('is hidden until published, then shown under an address made from its title', async () => {
    await priced();
    expect((await store.catalogue()).products).toEqual([]);

    const listing = await store.setListing(productId, { published: true }, w.owner);
    expect(listing).toMatchObject({
      slug: 'ثوب-تجريبي-قطني-أبيض',
      title: 'ثوب تجريبي قطني أبيض',
      isPublished: true,
      problems: [],
      hasPhoto: false,
    });

    const { products, categories } = await store.catalogue();
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({ slug: listing.slug, title: listing.title });
    expect(categories).toEqual([{ id: w.category.id, name: 'ثوب تجريبي', count: 1 }]);

    await store.setListing(productId, { published: false }, w.owner);
    expect((await store.catalogue()).products).toEqual([]);
    await expect(store.product(listing.slug!)).rejects.toMatchObject({
      code: 'PRODUCT_NOT_FOUND',
    });
  });

  it('keeps the address when the title changes, and gives a second product its own', async () => {
    const first = await published();
    const renamed = await store.setListing(
      productId,
      { published: true, title: 'ثوب كشخة الأبيض', description: 'قطن ناعم' },
      w.owner,
    );
    expect(renamed).toMatchObject({
      slug: first.slug,
      title: 'ثوب كشخة الأبيض',
      description: 'قطن ناعم',
    });

    const { created } = await t.services.catalogue.generateProducts(
      {
        categoryId: w.category.id,
        selections: [
          pick(w.options.fabric, 'قطني'),
          pick(w.options.colour, 'أسود'),
          pick(w.options.size, '54'),
        ],
      },
      w.owner,
    );
    const other = created[0]!.product.id;
    const second = await store.setListing(
      other,
      { published: false, title: 'ثوب تجريبي قطني أبيض' },
      w.owner,
    );
    expect(second.slug).toBe(`${first.slug}-2`);
  });

  it('needs store.publish; reading what is set needs only products.read', async () => {
    await priced();
    const seller = { userId: w.owner.userId, permissions: permissionsFor(['store_staff']) };
    await expect(store.setListing(productId, { published: true }, seller)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(store.getListing(productId, seller)).resolves.toMatchObject({
      isPublished: false,
      problems: ['NOT_PUBLISHED'],
    });
    const manager = { userId: w.owner.userId, permissions: permissionsFor(['manager']) };
    await expect(store.setListing(productId, { published: true }, manager)).resolves.toMatchObject({
      isPublished: true,
    });
  });

  it('rejects a bad title and an unknown product', async () => {
    await expect(
      store.setListing(productId, { published: true, title: 'x' }, w.owner),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      store.setListing(randomUUID(), { published: true }, w.owner),
    ).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
  });

  it('shows nothing that cannot be sold: no Syrian price, or the product stopped', async () => {
    const listing = await store.setListing(productId, { published: true }, w.owner);
    expect(listing.problems).toEqual(['NO_PRICE']);
    expect((await store.catalogue()).products).toEqual([]);

    await priced();
    expect((await store.catalogue()).products).toHaveLength(1);

    await t.services.catalogue.setProductActive(productId, { isActive: false }, w.owner);
    expect((await store.getListing(productId, w.owner)).problems).toEqual(['INACTIVE']);
    expect((await store.catalogue()).products).toEqual([]);
  });
});

describe('what the customer sees', () => {
  it('prices in pounds, and in whole dollars once the owner has set a rate', async () => {
    const { slug } = await published();
    let catalogue = await store.catalogue();
    expect(catalogue.dollars).toBe(false);
    expect(catalogue.products[0]!.price).toEqual({ syp: 610000n, usd: null });

    await t.services.rates.setRate({ currency: 'SYP', rate: '122' }, w.owner);
    // One size costs more: the card says «from» the lowest.
    await t.services.catalogue.setPrices({ variantIds: [w.z.id], retailSyp: '650000' }, w.owner);
    catalogue = await store.catalogue();
    expect(catalogue.dollars).toBe(true);
    expect(catalogue.products[0]).toMatchObject({
      price: { syp: 610000n, usd: 5000n },
      priceFrom: true,
    });

    const product = await store.product(slug!);
    // 6,500 / 122 = 53.28 $ → 53 $.
    expect(product.sizes.map((s) => [s.size, s.price.usd])).toEqual([
      ['54', 5000n],
      ['56', 5000n],
      ['58', 5300n],
    ]);
  });

  it('says only in stock, last pieces or sold out, from the Syrian store and warehouses', async () => {
    const { slug } = await published();
    await stock(t.services, w, w.x, w.wh1, 2);
    await stock(t.services, w, w.x, w.store, 3);
    await stock(t.services, w, w.y, w.wh2, 2);
    // Libya's stock is not Syria's to sell.
    await stock(t.services, w, w.z, w.ly, 9);

    let sizes = (await store.product(slug!)).sizes;
    expect(sizes.map((s) => [s.size, s.availability, s.left])).toEqual([
      ['54', 'IN', null],
      ['56', 'FEW', 2],
      ['58', 'OUT', null],
    ]);

    // A held piece is not free.
    await t.services.inventory.reserveStock(
      { variantId: w.y.id, locationId: w.wh2.id, quantity: 1, orderId: randomUUID() },
      write(w.owner),
    );
    sizes = (await store.product(slug!)).sizes;
    expect(sizes[1]).toMatchObject({ availability: 'FEW', left: 1 });
    expect((await store.catalogue()).products[0]!.available).toBe(true);
  });

  it('never sends cost, barcodes, SKUs, wholesale prices or counts', async () => {
    const { slug } = await published();
    await t.services.catalogue.setProductPrices(
      { productIds: [productId], wholesale: '1234' },
      w.owner,
    );
    await stock(t.services, w, w.x, w.wh1, 40);
    const text = JSON.stringify(
      { c: await store.catalogue(), p: await store.product(slug!) },
      (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v),
    );
    for (const secret of [w.x.barcode, w.x.sku, '1234', '"40"', 'cost', 'quantity', 'wholesale']) {
      expect(text).not.toContain(secret);
    }
  });

  it('hands out photo links only for products the store shows', async () => {
    const photo = await t.services.photos.uploadPhoto(
      {
        productId,
        image: JPEG.toString('base64'),
        thumb: JPEG.toString('base64'),
        width: 1200,
        height: 1600,
      },
      w.owner,
    );
    await priced();
    expect(await store.photoUrl(photo.id, 'thumb')).toBeNull();

    const { slug } = await store.setListing(productId, { published: true }, w.owner);
    expect(await store.photoUrl(photo.id, 'thumb')).toEqual(expect.any(String));
    expect(await store.photoUrl(randomUUID(), 'full')).toBeNull();
    expect((await store.product(slug!)).photos).toEqual([
      { id: photo.id, width: 1200, height: 1600 },
    ]);
    expect((await store.catalogue()).products[0]!.photoId).toBe(photo.id);
  });

  it('lists every shown address for the sitemap', async () => {
    const { slug } = await published();
    const addresses = await store.addresses();
    expect(addresses.map((a) => a.slug)).toEqual([slug]);
    expect(addresses[0]!.updatedAt).toBeInstanceOf(Date);
  });
});
