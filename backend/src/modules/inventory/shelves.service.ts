import { z } from 'zod';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db } from '../../shared/db.js';
import { DomainError, NotFoundError, PermissionDeniedError } from '../../shared/errors.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import { isUniqueViolation } from '../catalogue/options.service.js';
import type { LocationsService } from '../locations/locations.service.js';

// Where a product's pieces sit inside a location (ADR-025). Each location has a fixed list of
// shelves, numbered in one way — aisle-cabinet-shelf(-slot), «A-2-3» — made by the owner; staff
// put each product on one of them, for all its sizes. A note to find the pieces by, not a count:
// stock is still counted per location by the ledger.

/** At most this many shelves from one «generate»: more is almost certainly a typo. */
const MAX_GENERATED = 2000;
const AISLES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export class ShelfTakenError extends DomainError {
  constructor(code: string) {
    super('SHELF_TAKEN', 'This location already has a shelf with this code', { code });
  }
}

export class ShelfNotEmptyError extends DomainError {
  constructor(code: string, products: number) {
    super('SHELF_NOT_EMPTY', 'Products are still on this shelf', { code, products });
  }
}

const locationOnly = z.object({ locationId: z.uuid() });

/** «a-2-3», «A 2 3» → «A-2-3»: Latin capitals and digits joined by dashes. */
const shelfCode = z
  .string()
  .trim()
  .toUpperCase()
  .transform((c) => c.replace(/[\s_]+/g, '-').replace(/-+/g, '-'))
  .pipe(
    z
      .string()
      .regex(/^[A-Z0-9]+(-[A-Z0-9]+)*$/, 'Latin letters and digits, e.g. A-2-3')
      .max(20),
  );

const label = z
  .string()
  .trim()
  .max(60)
  .optional()
  .transform((v) => v || null);

export const generateShelvesSchema = z.object({
  locationId: z.uuid(),
  /** Aisles A, B, C…: how many. */
  aisles: z.number().int().min(1).max(26),
  /** Cabinets in each aisle, numbered from 1. */
  cabinets: z.number().int().min(1).max(99),
  /** Shelves in each cabinet, numbered from 1. */
  shelves: z.number().int().min(1).max(30),
  /** Slots on each shelf; 0 for none. */
  slots: z.number().int().min(0).max(30).default(0),
});

export const addShelfSchema = z.object({ locationId: z.uuid(), code: shelfCode, label });

export const updateShelfSchema = z
  .object({
    label: z.string().trim().max(60).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((u) => u.label !== undefined || u.isActive !== undefined, 'Nothing to change');

export const placeSchema = z.object({
  locationId: z.uuid(),
  /** Several at once: «everything shown goes on A-2-3». */
  productIds: z
    .array(z.uuid())
    .min(1)
    .max(2000)
    .transform((ids) => [...new Set(ids)]),
  /** null takes them off their shelf. */
  shelfId: z.uuid().nullable(),
});

export interface ShelfView {
  id: string;
  code: string;
  label: string | null;
  isActive: boolean;
  /** Products placed on it. */
  productCount: number;
}

export interface PlacementView {
  productId: string;
  shelfId: string;
  code: string;
}

/** A-2-10 after A-2-9: numbers in a code sort as numbers. */
export const byCode = (a: { code: string }, b: { code: string }) =>
  a.code.localeCompare(b.code, 'en', { numeric: true });

export function createShelvesService(db: Db, deps: { locations: LocationsService }) {
  const manage = (ctx: ActorContext) => assertPermission(ctx, PERMISSIONS.admin.locations);

  async function list(locationId: string): Promise<ShelfView[]> {
    const rows = await db.shelf.findMany({
      where: { locationId },
      select: {
        id: true,
        code: true,
        label: true,
        isActive: true,
        _count: { select: { products: true } },
      },
    });
    return rows.map(({ _count, ...s }) => ({ ...s, productCount: _count.products })).sort(byCode);
  }

  async function location(locationId: string) {
    const row = await db.location.findUnique({ where: { id: locationId }, select: { id: true } });
    if (!row) throw new NotFoundError('location', locationId);
  }

  return {
    // ── The list: made by the owner (admin.locations.write) ──────────────────────────────────
    async listShelves(input: unknown, ctx: ActorContext): Promise<ShelfView[]> {
      assertPermission(ctx, PERMISSIONS.inventory.view);
      const { locationId } = parse(locationOnly, input);
      await deps.locations.assertInBranch(db, ctx, locationId);
      return list(locationId);
    },

    /**
     * Numbers a location's shelves in one go: aisles A…, cabinets 1…, shelves 1… (slots 1…).
     * Codes already there are left as they are, so it can be run again to add an aisle.
     */
    async generateShelves(input: unknown, ctx: ActorContext): Promise<ShelfView[]> {
      manage(ctx);
      const data = parse(generateShelvesSchema, input);
      await location(data.locationId);
      const count = data.aisles * data.cabinets * data.shelves * Math.max(data.slots, 1);
      if (count > MAX_GENERATED) {
        throw new DomainError('TOO_MANY_SHELVES', 'Too many shelves at once', {
          count,
          max: MAX_GENERATED,
        });
      }
      const codes: string[] = [];
      for (const aisle of AISLES.slice(0, data.aisles)) {
        for (let c = 1; c <= data.cabinets; c++) {
          for (let s = 1; s <= data.shelves; s++) {
            if (!data.slots) codes.push(`${aisle}-${c}-${s}`);
            for (let b = 1; b <= data.slots; b++) codes.push(`${aisle}-${c}-${s}-${b}`);
          }
        }
      }
      await inTransaction(db, async (tx) => {
        const made = await tx.shelf.createMany({
          data: codes.map((code) => ({ locationId: data.locationId, code })),
          skipDuplicates: true,
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'inventory.shelves.generate',
          entityType: 'location',
          entityId: data.locationId,
          after: { ...data, created: made.count },
        });
      });
      return list(data.locationId);
    },

    async addShelf(input: unknown, ctx: ActorContext): Promise<ShelfView[]> {
      manage(ctx);
      const data = parse(addShelfSchema, input);
      await location(data.locationId);
      await inTransaction(db, async (tx) => {
        const row = await tx.shelf.create({ data }).catch((error: unknown) => {
          if (isUniqueViolation(error)) throw new ShelfTakenError(data.code);
          throw error;
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'inventory.shelf.add',
          entityType: 'shelf',
          entityId: row.id,
          after: { code: row.code, label: row.label },
        });
      });
      return list(data.locationId);
    },

    /** Names what a shelf holds, or hides it from the list — only once nothing is on it. */
    async updateShelf(id: string, input: unknown, ctx: ActorContext): Promise<ShelfView[]> {
      manage(ctx);
      const data = parse(updateShelfSchema, input);
      const before = await db.shelf.findUnique({
        where: { id },
        include: { _count: { select: { products: true } } },
      });
      if (!before) throw new NotFoundError('shelf', id);
      if (data.isActive === false && before._count.products > 0) {
        throw new ShelfNotEmptyError(before.code, before._count.products);
      }
      await inTransaction(db, async (tx) => {
        await tx.shelf.update({
          where: { id },
          data: {
            ...(data.label !== undefined ? { label: data.label || null } : {}),
            ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'inventory.shelf.update',
          entityType: 'shelf',
          entityId: id,
          before: { label: before.label, isActive: before.isActive },
          after: data,
        });
      });
      return list(before.locationId);
    },

    // ── Placing products: whoever puts goods away there ──────────────────────────────────────
    async listPlacements(input: unknown, ctx: ActorContext): Promise<PlacementView[]> {
      assertPermission(ctx, PERMISSIONS.inventory.view);
      const { locationId } = parse(locationOnly, input);
      await deps.locations.assertInBranch(db, ctx, locationId);
      const rows = await db.productShelf.findMany({
        where: { locationId },
        select: { productId: true, shelfId: true, shelf: { select: { code: true } } },
      });
      return rows.map((r) => ({ productId: r.productId, shelfId: r.shelfId, code: r.shelf.code }));
    },

    /** Puts products on one of the location's shelves, or takes them off (shelfId null). */
    async place(input: unknown, ctx: ActorContext): Promise<PlacementView[]> {
      if (
        !ctx.permissions.has(PERMISSIONS.inventory.receive) &&
        !ctx.permissions.has(PERMISSIONS.inventory.transfer)
      ) {
        throw new PermissionDeniedError(PERMISSIONS.inventory.receive);
      }
      const data = parse(placeSchema, input);
      await deps.locations.assertInBranch(db, ctx, data.locationId);
      return inTransaction(db, async (tx) => {
        await location(data.locationId);
        const shelf = data.shelfId
          ? await tx.shelf.findFirst({
              where: { id: data.shelfId, locationId: data.locationId, isActive: true },
              select: { id: true, code: true },
            })
          : null;
        if (data.shelfId && !shelf) throw new NotFoundError('shelf', data.shelfId);
        const found = await tx.product.findMany({
          where: { id: { in: data.productIds }, deletedAt: null },
          select: { id: true },
        });
        const missing = data.productIds.find((id) => !found.some((p) => p.id === id));
        if (missing) throw new NotFoundError('product', missing);

        const where = { locationId: data.locationId, productId: { in: data.productIds } };
        const before = await tx.productShelf.findMany({
          where,
          select: { productId: true, shelf: { select: { code: true } } },
        });
        await tx.productShelf.deleteMany({ where });
        if (shelf) {
          await tx.productShelf.createMany({
            data: data.productIds.map((productId) => ({
              productId,
              locationId: data.locationId,
              shelfId: shelf.id,
              updatedById: ctx.userId,
            })),
          });
        }
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'inventory.shelf.place',
          entityType: 'location',
          entityId: data.locationId,
          before: { placed: before.map((b) => ({ productId: b.productId, code: b.shelf.code })) },
          after: { productIds: data.productIds, code: shelf?.code ?? null },
        });
        return shelf
          ? data.productIds.map((productId) => ({ productId, shelfId: shelf.id, code: shelf.code }))
          : [];
      });
    },
  };
}

export type ShelvesService = ReturnType<typeof createShelvesService>;
