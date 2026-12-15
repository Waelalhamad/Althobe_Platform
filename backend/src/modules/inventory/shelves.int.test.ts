import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../shared/permissions.js';
import { actorWith, createTestContext, type World } from '../../../test/helpers.js';

// Where a product sits inside a location (ADR-025), on the Neon test database.

const t = createTestContext();
const shelves = t.services.shelves;
let w: World;

beforeEach(async () => {
  w = await t.reset();
});
afterAll(async () => t.close());

describe('shelves', () => {
  it('puts products on a shelf per location, moves them, and takes them off; each change audited', async () => {
    const product = w.x.product.id;
    await shelves.setShelf(
      { locationId: w.store.id, productIds: [product], shelf: '  رف 3   - خانة B ' },
      w.owner,
    );
    await shelves.setShelf({ locationId: w.wh1.id, productIds: [product], shelf: 'A-12' }, w.owner);
    expect(await shelves.listShelves({ locationId: w.store.id }, w.owner)).toEqual([
      { productId: product, shelf: 'رف 3 - خانة B' },
    ]);

    // Moved: the new shelf replaces the old one, at that location only.
    await shelves.setShelf(
      { locationId: w.store.id, productIds: [product], shelf: 'رف 5' },
      w.owner,
    );
    expect(await shelves.listShelves({ locationId: w.store.id }, w.owner)).toEqual([
      { productId: product, shelf: 'رف 5' },
    ]);
    expect(await shelves.listShelves({ locationId: w.wh1.id }, w.owner)).toEqual([
      { productId: product, shelf: 'A-12' },
    ]);

    await shelves.setShelf({ locationId: w.store.id, productIds: [product], shelf: '' }, w.owner);
    expect(await shelves.listShelves({ locationId: w.store.id }, w.owner)).toEqual([]);
    expect(await t.db.auditLog.count({ where: { action: 'inventory.shelf.set' } })).toBe(4);
  });

  it('needs receiving or moving stock to write, and an existing product', async () => {
    const product = w.x.product.id;
    const viewer = actorWith(w.owner, [PERMISSIONS.inventory.view]);
    await expect(
      shelves.setShelf({ locationId: w.store.id, productIds: [product], shelf: 'رف 1' }, viewer),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(await shelves.listShelves({ locationId: w.store.id }, viewer)).toEqual([]);

    const mover = actorWith(w.owner, [PERMISSIONS.inventory.transfer]);
    await shelves.setShelf({ locationId: w.store.id, productIds: [product], shelf: 'رف 1' }, mover);

    await expect(
      shelves.setShelf(
        {
          locationId: w.store.id,
          productIds: ['0190a0b0-0000-7000-8000-000000000000'],
          shelf: 'x',
        },
        w.owner,
      ),
    ).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
    await expect(
      shelves.setShelf(
        { locationId: w.store.id, productIds: [product], shelf: 'x'.repeat(41) },
        w.owner,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('a user kept to one branch works only on its locations', async () => {
    const syrian = { ...w.owner, branch: 'SY' as const };
    await expect(
      shelves.setShelf(
        { locationId: w.ly.id, productIds: [w.x.product.id], shelf: 'رف 1' },
        syrian,
      ),
    ).rejects.toMatchObject({ code: 'LOCATION_OUT_OF_BRANCH' });
  });
});
