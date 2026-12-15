import { z } from 'zod';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db } from '../../shared/db.js';
import { NotFoundError, PermissionDeniedError } from '../../shared/errors.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import type { LocationsService } from '../locations/locations.service.js';

// Where a product's pieces sit inside a location (ADR-025): «رف 3 - خانة B», typed by whoever
// stocks that place. One per product per location, for all its sizes. It is a note to find the
// pieces by, not a count: stock is still counted per location by the ledger.

export const listShelvesSchema = z.object({ locationId: z.uuid() });

export const setShelfSchema = z.object({
  locationId: z.uuid(),
  /** Several at once: «everything shown goes on رف 3». */
  productIds: z
    .array(z.uuid())
    .min(1)
    .max(2000)
    .transform((ids) => [...new Set(ids)]),
  /** Empty takes the shelf off. */
  shelf: z
    .string()
    .trim()
    .max(40)
    .transform((s) => s.replace(/\s+/g, ' ')),
});

export interface ShelfView {
  productId: string;
  shelf: string;
}

export function createShelvesService(db: Db, deps: { locations: LocationsService }) {
  return {
    async listShelves(input: unknown, ctx: ActorContext): Promise<ShelfView[]> {
      assertPermission(ctx, PERMISSIONS.inventory.view);
      const { locationId } = parse(listShelvesSchema, input);
      await deps.locations.assertInBranch(db, ctx, locationId);
      return db.productShelf.findMany({
        where: { locationId },
        select: { productId: true, shelf: true },
      });
    },

    /** Puts products on a shelf at a location, or takes them off it (an empty shelf). */
    async setShelf(input: unknown, ctx: ActorContext): Promise<ShelfView[]> {
      // Whoever puts goods away there: receiving or moving stock.
      if (
        !ctx.permissions.has(PERMISSIONS.inventory.receive) &&
        !ctx.permissions.has(PERMISSIONS.inventory.transfer)
      ) {
        throw new PermissionDeniedError(PERMISSIONS.inventory.receive);
      }
      const data = parse(setShelfSchema, input);
      await deps.locations.assertInBranch(db, ctx, data.locationId);
      return inTransaction(db, async (tx) => {
        const location = await tx.location.findUnique({
          where: { id: data.locationId },
          select: { id: true },
        });
        if (!location) throw new NotFoundError('location', data.locationId);
        const found = await tx.product.findMany({
          where: { id: { in: data.productIds }, deletedAt: null },
          select: { id: true },
        });
        const missing = data.productIds.find((id) => !found.some((p) => p.id === id));
        if (missing) throw new NotFoundError('product', missing);

        const where = { locationId: data.locationId, productId: { in: data.productIds } };
        const before = await tx.productShelf.findMany({
          where,
          select: { productId: true, shelf: true },
        });
        await tx.productShelf.deleteMany({ where });
        if (data.shelf) {
          await tx.productShelf.createMany({
            data: data.productIds.map((productId) => ({
              productId,
              locationId: data.locationId,
              shelf: data.shelf,
              updatedById: ctx.userId,
            })),
          });
        }
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'inventory.shelf.set',
          entityType: 'location',
          entityId: data.locationId,
          before: { shelves: before },
          after: { productIds: data.productIds, shelf: data.shelf || null },
        });
        return data.shelf
          ? data.productIds.map((productId) => ({ productId, shelf: data.shelf }))
          : [];
      });
    },
  };
}

export type ShelvesService = ReturnType<typeof createShelvesService>;
