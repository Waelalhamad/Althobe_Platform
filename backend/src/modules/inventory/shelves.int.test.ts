import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../shared/permissions.js';
import { actorWith, createTestContext, type World } from '../../../test/helpers.js';

// Shelves (ADR-025): each location's fixed, numbered list, and which shelf each product is on.
// Neon test database.

const t = createTestContext();
const shelves = t.services.shelves;
let w: World;

beforeEach(async () => {
  w = await t.reset();
});
afterAll(async () => t.close());

const codes = async (locationId: string) =>
  (await shelves.listShelves({ locationId }, w.owner)).map((s) => s.code);

describe('the shelf list', () => {
  it('numbers a location’s shelves aisle-cabinet-shelf(-slot), in order, and again adds only what is new', async () => {
    await shelves.generateShelves(
      { locationId: w.store.id, aisles: 2, cabinets: 2, shelves: 10 },
      w.owner,
    );
    const first = await codes(w.store.id);
    expect(first).toHaveLength(40);
    // Numbers sort as numbers: A-1-10 after A-1-9.
    expect(first.slice(0, 11)).toEqual([
      'A-1-1',
      'A-1-2',
      'A-1-3',
      'A-1-4',
      'A-1-5',
      'A-1-6',
      'A-1-7',
      'A-1-8',
      'A-1-9',
      'A-1-10',
      'A-2-1',
    ]);
    expect(first.at(-1)).toBe('B-2-10');

    // A third aisle: the 40 already there are kept, 20 are added.
    await shelves.generateShelves(
      { locationId: w.store.id, aisles: 3, cabinets: 2, shelves: 10 },
      w.owner,
    );
    expect(await codes(w.store.id)).toHaveLength(60);
    // Other locations have their own list.
    expect(await codes(w.wh1.id)).toEqual([]);

    await shelves.generateShelves(
      { locationId: w.wh1.id, aisles: 1, cabinets: 1, shelves: 1, slots: 3 },
      w.owner,
    );
    expect(await codes(w.wh1.id)).toEqual(['A-1-1-1', 'A-1-1-2', 'A-1-1-3']);
    await expect(
      shelves.generateShelves(
        { locationId: w.wh1.id, aisles: 26, cabinets: 99, shelves: 30, slots: 30 },
        w.owner,
      ),
    ).rejects.toMatchObject({ code: 'TOO_MANY_SHELVES' });
  });

  it('adds one shelf by hand, written one way; a code twice is refused', async () => {
    await shelves.addShelf({ locationId: w.store.id, code: ' b 3  2 ', label: 'عطور' }, w.owner);
    expect(await shelves.listShelves({ locationId: w.store.id }, w.owner)).toMatchObject([
      { code: 'B-3-2', label: 'عطور', isActive: true, productCount: 0 },
    ]);
    await expect(
      shelves.addShelf({ locationId: w.store.id, code: 'B-3-2' }, w.owner),
    ).rejects.toMatchObject({ code: 'SHELF_TAKEN' });
    await expect(
      shelves.addShelf({ locationId: w.store.id, code: 'رف 3' }, w.owner),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    // Only the owner makes the list.
    const keeper = actorWith(w.owner, [PERMISSIONS.inventory.view, PERMISSIONS.inventory.receive]);
    await expect(
      shelves.addShelf({ locationId: w.store.id, code: 'C-1-1' }, keeper),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});

describe('placing products', () => {
  it('puts products on a shelf, moves them, takes them off; a shelf with products is not hidden', async () => {
    const [a1, a2] = await shelves.generateShelves(
      { locationId: w.store.id, aisles: 1, cabinets: 1, shelves: 2 },
      w.owner,
    );
    const product = w.x.product.id;
    await shelves.place(
      { locationId: w.store.id, productIds: [product], shelfId: a1!.id },
      w.owner,
    );
    expect(await shelves.listPlacements({ locationId: w.store.id }, w.owner)).toEqual([
      { productId: product, shelfId: a1!.id, code: 'A-1-1' },
    ]);
    await expect(shelves.updateShelf(a1!.id, { isActive: false }, w.owner)).rejects.toMatchObject({
      code: 'SHELF_NOT_EMPTY',
    });

    // Moved: the new shelf replaces the old.
    await shelves.place(
      { locationId: w.store.id, productIds: [product], shelfId: a2!.id },
      w.owner,
    );
    expect((await shelves.listPlacements({ locationId: w.store.id }, w.owner))[0]!.code).toBe(
      'A-1-2',
    );
    const list = await shelves.updateShelf(a1!.id, { isActive: false }, w.owner);
    expect(list.find((s) => s.id === a1!.id)).toMatchObject({ isActive: false, productCount: 0 });
    // A hidden shelf takes nothing.
    await expect(
      shelves.place({ locationId: w.store.id, productIds: [product], shelfId: a1!.id }, w.owner),
    ).rejects.toMatchObject({ code: 'SHELF_NOT_FOUND' });

    await shelves.place({ locationId: w.store.id, productIds: [product], shelfId: null }, w.owner);
    expect(await shelves.listPlacements({ locationId: w.store.id }, w.owner)).toEqual([]);
    expect(await t.db.auditLog.count({ where: { action: 'inventory.shelf.place' } })).toBe(3);
  });

  it('a shelf of another location, a missing product, or no right to put goods away is refused', async () => {
    const [wh1Shelf] = await shelves.generateShelves(
      { locationId: w.wh1.id, aisles: 1, cabinets: 1, shelves: 1 },
      w.owner,
    );
    const product = w.x.product.id;
    await expect(
      shelves.place(
        { locationId: w.store.id, productIds: [product], shelfId: wh1Shelf!.id },
        w.owner,
      ),
    ).rejects.toMatchObject({ code: 'SHELF_NOT_FOUND' });
    await expect(
      shelves.place(
        {
          locationId: w.wh1.id,
          productIds: ['0190a0b0-0000-7000-8000-000000000000'],
          shelfId: wh1Shelf!.id,
        },
        w.owner,
      ),
    ).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND' });

    const viewer = actorWith(w.owner, [PERMISSIONS.inventory.view]);
    await expect(
      shelves.place({ locationId: w.wh1.id, productIds: [product], shelfId: wh1Shelf!.id }, viewer),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const mover = actorWith(w.owner, [PERMISSIONS.inventory.transfer]);
    await shelves.place(
      { locationId: w.wh1.id, productIds: [product], shelfId: wh1Shelf!.id },
      mover,
    );

    const syrian = { ...w.owner, branch: 'SY' as const };
    await expect(shelves.listPlacements({ locationId: w.ly.id }, syrian)).rejects.toMatchObject({
      code: 'LOCATION_OUT_OF_BRANCH',
    });
  });
});
