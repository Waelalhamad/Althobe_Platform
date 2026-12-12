import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { permissionsFor } from '../auth/roles.js';
import { createTestContext, stock, write, type World } from '../../../test/helpers.js';
import { syrianMobile, type PlaceOrderInput } from './orders.schema.js';

// كشخة's online orders (ADR-024): placing an order holds its pieces; delivering sells them
// through the store's till; cancelling lets them go.

const t = createTestContext();
const orders = t.services.orders;
const inv = t.services.inventory;
let w: World;

beforeEach(async () => {
  w = await t.reset();
  await t.services.rates.setRate({ currency: 'SYP', rate: '122' }, w.owner);
  // 6,100 new pounds a piece: 50 $ at 122.
  await t.services.catalogue.setProductPrices(
    { productIds: [w.x.product.id], retailSyp: '610000' },
    w.owner,
  );
  await t.services.store.setListing(w.x.product.id, { published: true }, w.owner);
});
afterAll(async () => t.close());

const order = (over: Partial<PlaceOrderInput> = {}): PlaceOrderInput => ({
  name: 'أحمد السوري',
  phone: '0933 123 456',
  fulfilment: 'DELIVERY',
  zone: 'DAMASCUS',
  address: 'المزة، شارع الجلاء، بناء 4',
  currency: 'USD',
  lines: [{ variantId: w.x.id, quantity: 2 }],
  ...over,
});

const balanceOf = async (variantId: string, locationId: string) =>
  inv.getBalance({ variantId, locationId }, w.owner);

const free = async () =>
  (await t.services.store.cart({ lines: [{ variantId: w.x.id, quantity: 1 }] })).lines[0]
    ?.maxQuantity;

describe('a Syrian mobile number', () => {
  it('is read in any usual form, and nothing else is', () => {
    for (const n of ['0933123456', '+963 933 123 456', '00963933123456', '٠٩٣٣١٢٣٤٥٦']) {
      expect(syrianMobile(n)).toBe('963933123456');
    }
    for (const n of ['0113456789', '093312345', '+961 3 123 456']) {
      expect(syrianMobile(n)).toBeNull();
    }
  });
});

describe('placing an order', () => {
  it('holds the pieces, warehouse first, and prices them as the store does', async () => {
    await stock(t.services, w, w.x, w.wh1, 1);
    await stock(t.services, w, w.x, w.wh2, 1);
    await stock(t.services, w, w.x, w.store, 3);
    expect(await free()).toBe(5);

    const placed = await orders.place(order());
    expect(placed.number).toBeGreaterThan(0);

    // Two pieces: one from each warehouse; the shop keeps its shelves.
    expect((await balanceOf(w.x.id, w.wh1.id)).reservedQuantity).toBe(1);
    expect((await balanceOf(w.x.id, w.wh2.id)).reservedQuantity).toBe(1);
    expect((await balanceOf(w.x.id, w.store.id)).reservedQuantity).toBe(0);
    expect(await free()).toBe(3);

    const page = await orders.order(placed.token);
    expect(page).toMatchObject({
      number: placed.number,
      status: 'NEW',
      phone: '963933123456',
      zone: { code: 'DAMASCUS', name: 'دمشق' },
      currency: 'USD',
      subtotal: { syp: 1_220_000n, usd: 10_000n },
      // No fee set for Damascus: told when confirmed.
      deliveryFee: null,
      total: { syp: 1_220_000n },
      lines: [{ quantity: 2, unitPrice: { syp: 610_000n, usd: 5_000n } }],
    });
  });

  it('adds the fee the owner set for the governorate', async () => {
    await stock(t.services, w, w.x, w.wh1, 2);
    const settings = await t.services.store.getSettings(w.owner);
    await t.services.store.setSettings(
      {
        ...settings,
        zones: [{ code: 'ALEPPO', fee: '25000', days: '٢–٣ أيام', isActive: true }],
      },
      w.owner,
    );
    const placed = await orders.place(order({ zone: 'ALEPPO' }));
    expect(await orders.order(placed.token)).toMatchObject({
      deliveryFee: { syp: 25_000n },
      total: { syp: 1_245_000n },
    });
  });

  it('holds a pickup at the shop first', async () => {
    await stock(t.services, w, w.x, w.wh1, 5);
    await stock(t.services, w, w.x, w.store, 1);
    await orders.place(order({ fulfilment: 'PICKUP', zone: undefined, address: undefined }));
    expect((await balanceOf(w.x.id, w.store.id)).reservedQuantity).toBe(1);
    expect((await balanceOf(w.x.id, w.wh1.id)).reservedQuantity).toBe(1);
  });

  it('refuses what is not free, and holds nothing then', async () => {
    await stock(t.services, w, w.x, w.wh1, 1);
    await expect(orders.place(order())).rejects.toMatchObject({ code: 'OUT_OF_STOCK' });
    expect((await balanceOf(w.x.id, w.wh1.id)).reservedQuantity).toBe(0);
    expect(await t.db.onlineOrder.count()).toBe(0);
  });

  it('does not count stock in Libya', async () => {
    await stock(t.services, w, w.x, w.ly, 10);
    await expect(orders.place(order())).rejects.toMatchObject({ code: 'OUT_OF_STOCK' });
  });

  it('refuses pieces the store does not sell, a bad phone, a delivery with no address, a bot', async () => {
    await stock(t.services, w, w.x, w.wh1, 5);
    await stock(t.services, w, w.y, w.wh1, 5);
    await t.services.catalogue.setProductPrices(
      { productIds: [w.x.product.id], retailSyp: '610000' },
      w.owner,
    );
    await t.services.store.setListing(w.x.product.id, { published: false }, w.owner);
    await expect(orders.place(order())).rejects.toMatchObject({ code: 'PIECE_NOT_SOLD' });
    await t.services.store.setListing(w.x.product.id, { published: true }, w.owner);

    await expect(orders.place(order({ phone: '0113456789' }))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(orders.place(order({ address: undefined }))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(orders.place(order({ website: 'http://spam' }))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(
      orders.place(order({ lines: [{ variantId: w.x.id, quantity: 6 }] })),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await t.db.onlineOrder.count()).toBe(0);
  });

  it('gives the first order back when the same one is sent twice', async () => {
    await stock(t.services, w, w.x, w.wh1, 10);
    const first = await orders.place(order());
    const again = await orders.place(order({ phone: '+963933123456' }));
    expect(again).toEqual(first);
    expect((await balanceOf(w.x.id, w.wh1.id)).reservedQuantity).toBe(2);

    const other = await orders.place(order({ lines: [{ variantId: w.x.id, quantity: 1 }] }));
    expect(other.number).not.toBe(first.number);
  });

  it('two customers racing for the last piece: one gets it', async () => {
    await stock(t.services, w, w.x, w.wh1, 1);
    const results = await Promise.allSettled([
      orders.place(order({ lines: [{ variantId: w.x.id, quantity: 1 }] })),
      orders.place(order({ phone: '0944000000', lines: [{ variantId: w.x.id, quantity: 1 }] })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await balanceOf(w.x.id, w.wh1.id)).reservedQuantity).toBe(1);
  });

  it('finds the order by its number and phone, not by a wrong phone', async () => {
    await stock(t.services, w, w.x, w.wh1, 2);
    const placed = await orders.place(order());
    expect(await orders.track({ number: placed.number, phone: '0933123456' })).toEqual({
      token: placed.token,
    });
    await expect(
      orders.track({ number: placed.number, phone: '0944000000' }),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
  });
});

describe('handling an order', () => {
  it('confirm, send, deliver: the pieces leave from where they were held, the till gets the cash', async () => {
    await stock(t.services, w, w.x, w.wh1, 1);
    await stock(t.services, w, w.x, w.store, 1);
    const placed = await orders.place(order());
    const id = (await orders.list({}, w.owner)).orders[0]!.id;

    await orders.confirm(id, { note: 'اتصلت به، الرسوم ٢٠ ألف' }, w.owner);
    const sent = await orders.dispatch(id, {}, w.owner);
    expect(sent.status).toBe('SHIPPED');
    expect(sent.lines[0]!.holds.map((h) => h.locationId).sort()).toEqual(
      [w.wh1.id, w.store.id].sort(),
    );

    await expect(orders.deliver(id, {}, w.owner)).rejects.toMatchObject({
      code: 'NO_OPEN_SHIFT',
    });
    const shift = await t.services.retail.openShift(
      { locationId: w.store.id, opening: {} },
      w.owner,
    );
    const done = await orders.deliver(id, {}, w.owner);
    expect(done.status).toBe('DELIVERED');
    expect(done.saleId).not.toBeNull();
    expect(done.lines[0]!.holds).toEqual([]);

    expect(await balanceOf(w.x.id, w.wh1.id)).toMatchObject({ quantity: 0, reservedQuantity: 0 });
    expect(await balanceOf(w.x.id, w.store.id)).toMatchObject({
      quantity: 0,
      reservedQuantity: 0,
    });
    const sale = await t.services.retail.getSale(done.saleId!, w.owner);
    expect(sale).toMatchObject({ total: 1_220_000n, shiftId: shift.id });
    expect(sale.payments).toEqual([
      expect.objectContaining({ currency: 'SYP', amount: 1_220_000n }),
    ]);
    expect((await t.services.retail.getShift(shift.id, w.owner)).salesTotal).toBe(1_220_000n);

    expect((await orders.order(placed.token)).events.map((e) => e.status)).toEqual([
      'NEW',
      'CONFIRMED',
      'SHIPPED',
      'DELIVERED',
    ]);
    // Done is done.
    await expect(orders.deliver(id, {}, w.owner)).rejects.toMatchObject({
      code: 'ORDER_STATE_INVALID',
    });
    await expect(orders.cancel(id, { reason: 'خطأ' }, w.owner)).rejects.toMatchObject({
      code: 'ORDER_STATE_INVALID',
    });
  });

  it('confirming sets the delivery fee agreed with the customer', async () => {
    await stock(t.services, w, w.x, w.wh1, 2);
    const placed = await orders.place(order());
    const id = (await orders.list({}, w.owner)).orders[0]!.id;
    const confirmed = await orders.confirm(id, { deliveryFee: '30000' }, w.owner);
    expect(confirmed).toMatchObject({ deliveryFee: 30_000n, total: 1_250_000n });
    expect((await orders.order(placed.token)).deliveryFee).toMatchObject({ syp: 30_000n });
  });

  it('a pickup is READY when prepared', async () => {
    await stock(t.services, w, w.x, w.store, 2);
    await orders.place(order({ fulfilment: 'PICKUP', zone: undefined, address: undefined }));
    const id = (await orders.list({}, w.owner)).orders[0]!.id;
    await orders.confirm(id, {}, w.owner);
    expect((await orders.dispatch(id, {}, w.owner)).status).toBe('READY');
  });

  it('cancelling frees the pieces', async () => {
    await stock(t.services, w, w.x, w.wh1, 2);
    await orders.place(order());
    const id = (await orders.list({}, w.owner)).orders[0]!.id;
    expect(await free()).toBe(0);
    const cancelled = await orders.cancel(id, { reason: 'الزبون لم يرد' }, w.owner);
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'الزبون لم يرد' });
    expect(await free()).toBe(2);
    expect((await balanceOf(w.x.id, w.wh1.id)).reservedQuantity).toBe(0);
  });

  it('a held piece cannot be sold at the till', async () => {
    await stock(t.services, w, w.x, w.store, 1);
    await orders.place(
      order({
        fulfilment: 'PICKUP',
        zone: undefined,
        address: undefined,
        lines: [{ variantId: w.x.id, quantity: 1 }],
      }),
    );
    const shift = await t.services.retail.openShift(
      { locationId: w.store.id, opening: {} },
      w.owner,
    );
    await expect(
      t.services.retail.sell(
        {
          shiftId: shift.id,
          lines: [{ variantId: w.x.id, quantity: 1 }],
          payments: [{ currency: 'SYP', amount: '610000' }],
        },
        write(w.owner),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_AVAILABLE_STOCK' });
  });

  it('lists by status with counts and finds by number, phone or name', async () => {
    await stock(t.services, w, w.x, w.wh1, 5);
    const a = await orders.place(order({ lines: [{ variantId: w.x.id, quantity: 1 }] }));
    await orders.place(
      order({ name: 'سامر', phone: '0944555666', lines: [{ variantId: w.x.id, quantity: 1 }] }),
    );
    const all = await orders.list({}, w.owner);
    expect(all.counts).toMatchObject({ NEW: 2, CONFIRMED: 0 });
    expect(await orders.newCount(w.owner)).toEqual({ count: 2 });
    expect((await orders.list({ q: String(a.number) }, w.owner)).orders).toHaveLength(1);
    expect((await orders.list({ q: '0944555' }, w.owner)).orders[0]!.name).toBe('سامر');
    expect((await orders.list({ q: 'سامر' }, w.owner)).orders).toHaveLength(1);
    expect((await orders.list({ status: 'CONFIRMED' }, w.owner)).orders).toEqual([]);
  });

  it('is for orders.manage: store staff yes, a warehouse keeper no', async () => {
    const keeper = { userId: w.owner.userId, permissions: permissionsFor(['warehouse_keeper']) };
    const staff = { userId: w.owner.userId, permissions: permissionsFor(['store_staff']) };
    await expect(orders.list({}, keeper)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(orders.list({}, staff)).resolves.toBeDefined();
  });
});
