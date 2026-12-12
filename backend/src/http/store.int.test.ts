import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, stock, type World } from '../../test/helpers.js';
import { buildServer } from './server.js';

// كشخة's online store over HTTP (ADR-024): public routes with no session, and the page served
// under /shop/ here and at / on kashkha.sy, with each address's head written by the server.

const t = createTestContext();
let app: FastifyInstance;
let w: World;
let slug: string;

const SHELL =
  '<html><head><!--seo--><title>default</title><!--/seo--></head><body>store</body></html>';

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'althobe-static-'));
  const warehouse = join(root, 'warehouse');
  const store = join(root, 'store');
  mkdirSync(warehouse);
  mkdirSync(join(store, 'assets'), { recursive: true });
  writeFileSync(join(warehouse, 'index.html'), '<html>warehouse</html>');
  writeFileSync(join(store, 'index.html'), SHELL);
  writeFileSync(join(store, 'assets', 'app-abc123.js'), 'console.log(1)');
  app = await buildServer({
    services: t.services,
    secureCookies: false,
    staticDir: warehouse,
    storeDir: store,
    storeHosts: ['kashkha.sy'],
  });
});
beforeEach(async () => {
  w = await t.reset();
  await t.services.catalogue.setProductPrices(
    { productIds: [w.x.product.id], retailSyp: '610000' },
    w.owner,
  );
  const listing = await t.services.store.setListing(
    w.x.product.id,
    { published: true, title: 'ثوب <كشخة> "الأبيض"' },
    w.owner,
  );
  slug = listing.slug!;
});
afterAll(async () => {
  await app.close();
  await t.close();
});

const kashkha = { host: 'kashkha.sy' };

/** The `data` of a JSON answer. */
const dataOf = <T>(response: { json: () => unknown }) => (response.json() as { data: T }).data;

describe('the store API with no session', () => {
  it('lists the catalogue and one product, with money as strings', async () => {
    const list = await app.inject({ url: '/api/v1/store/catalogue' });
    expect(list.statusCode).toBe(200);
    expect(dataOf<{ products: unknown[] }>(list).products).toEqual([
      expect.objectContaining({ slug, price: { syp: '610000', usd: null } }),
    ]);

    const one = await app.inject({ url: `/api/v1/store/products/${encodeURIComponent(slug)}` });
    expect(one.statusCode).toBe(200);
    expect(dataOf<{ sizes: unknown[] }>(one).sizes).toHaveLength(3);

    const missing = await app.inject({ url: '/api/v1/store/products/nothing-here' });
    expect(missing.statusCode).toBe(404);
  });

  it('refuses a photo the store does not show, and staff routes without a session', async () => {
    const photo = await app.inject({ url: `/api/v1/store/photos/${w.y.id}` });
    expect(photo.statusCode).toBe(404);
    const malformed = await app.inject({ url: '/api/v1/store/photos/not-a-uuid' });
    expect(malformed.statusCode).toBe(404);

    const put = await app.inject({
      method: 'PUT',
      url: `/api/v1/products/${w.x.product.id}/store`,
      payload: { published: false },
    });
    expect(put.statusCode).toBe(401);
  });
});

describe('ordering over HTTP', () => {
  it('places an order (201), shows it by its link, finds it by number and phone', async () => {
    await stock(t.services, w, w.x, w.wh1, 3);
    const info = await app.inject({ url: '/api/v1/store/info' });
    expect(dataOf<{ zones: unknown[] }>(info).zones).toHaveLength(14);

    const cart = await app.inject({
      method: 'POST',
      url: '/api/v1/store/cart',
      payload: { lines: [{ variantId: w.x.id, quantity: 1 }] },
    });
    expect(dataOf<{ lines: unknown[] }>(cart).lines).toEqual([
      expect.objectContaining({
        variantId: w.x.id,
        maxQuantity: 3,
        price: { syp: '610000', usd: null },
      }),
    ]);

    const placed = await app.inject({
      method: 'POST',
      url: '/api/v1/store/orders',
      payload: {
        name: 'زبون',
        phone: '0933123456',
        fulfilment: 'DELIVERY',
        zone: 'HOMS',
        address: 'حمص، الإنشاءات',
        lines: [{ variantId: w.x.id, quantity: 1 }],
      },
    });
    expect(placed.statusCode).toBe(201);
    const { number, token } = dataOf<{ number: number; token: string }>(placed);

    const page = await app.inject({ url: `/api/v1/store/orders/${token}` });
    expect(dataOf<{ status: string; total: { syp: string } }>(page)).toMatchObject({
      status: 'NEW',
      total: { syp: '610000' },
    });
    const tracked = await app.inject({
      method: 'POST',
      url: '/api/v1/store/orders/track',
      payload: { number, phone: '+963 933 123 456' },
    });
    expect(dataOf<{ token: string }>(tracked).token).toBe(token);

    const sold = await app.inject({
      method: 'POST',
      url: '/api/v1/store/orders',
      payload: {
        name: 'زبون آخر',
        phone: '0944000000',
        fulfilment: 'DELIVERY',
        zone: 'HOMS',
        address: 'حمص، الإنشاءات',
        lines: [{ variantId: w.x.id, quantity: 3 }],
      },
    });
    expect(sold.statusCode).toBe(409);
    expect((sold.json() as { error: { code: string } }).error.code).toBe('OUT_OF_STOCK');

    // Staff routes need a session.
    expect((await app.inject({ url: '/api/v1/orders' })).statusCode).toBe(401);
    // The order page itself is the store's, and not for search engines.
    const shell = await app.inject({ url: `/shop/order/${token}` });
    expect(shell.statusCode).toBe(200);
    expect(shell.body).toContain('noindex');
  });
});

describe('the store page', () => {
  it("writes a product's title, data and canonical address into the page", async () => {
    const page = await app.inject({ url: `/shop/p/${encodeURIComponent(slug)}` });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    const html = page.body;
    // Escaped: the title cannot break out of the markup.
    expect(html).toContain('<title>ثوب &lt;كشخة&gt; &quot;الأبيض&quot; | كشخة</title>');
    expect(html).not.toContain('<title>default</title>');
    expect(html).toContain(`/shop/p/${encodeURIComponent(slug)}" />`);
    expect(html).toContain('"@type":"Product"');
    expect(html).toContain('"price":"6100"');
    expect(html).toContain('\\u003cكشخة>');
    expect(html).toContain('<body>store</body>');
  });

  it('answers 404 with noindex for an unknown address, and never serves the bare shell', async () => {
    const page = await app.inject({ url: '/shop/p/no-such-thing' });
    expect(page.statusCode).toBe(404);
    expect(page.body).toContain('noindex');
    expect(page.body).toContain('<body>store</body>');

    const shell = await app.inject({ url: '/shop/index.html' });
    expect(shell.body).not.toContain('<title>default</title>');
  });

  it('is the root of kashkha.sy, with its assets, sitemap and robots.txt', async () => {
    const home = await app.inject({ url: '/', headers: kashkha });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('<link rel="canonical" href="http://kashkha.sy/" />');

    const product = await app.inject({ url: `/p/${encodeURIComponent(slug)}`, headers: kashkha });
    expect(product.statusCode).toBe(200);
    expect(product.body).toContain(`http://kashkha.sy/p/${encodeURIComponent(slug)}`);

    const asset = await app.inject({ url: '/assets/app-abc123.js', headers: kashkha });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['cache-control']).toContain('immutable');

    const sitemap = await app.inject({ url: '/sitemap.xml', headers: kashkha });
    expect(sitemap.headers['content-type']).toContain('application/xml');
    expect(sitemap.body).toContain(`<loc>http://kashkha.sy/p/${encodeURIComponent(slug)}</loc>`);

    const robots = await app.inject({ url: '/robots.txt', headers: kashkha });
    expect(robots.body).toContain('Sitemap: http://kashkha.sy/sitemap.xml');

    // The API stays the API on the store's domain.
    const api = await app.inject({ url: '/api/v1/store/catalogue', headers: kashkha });
    expect(dataOf<{ products: unknown[] }>(api).products).toHaveLength(1);

    // And the system's own domain still serves the system.
    expect((await app.inject({ url: '/' })).body).toBe('<html>warehouse</html>');
  });
});
