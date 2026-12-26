import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db } from '../../shared/db.js';
import { NotFoundError } from '../../shared/errors.js';
import {
  assertAnyPermission,
  assertPermission,
  PERMISSIONS,
  type ActorContext,
} from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import type { LocationsService } from '../locations/locations.service.js';
import { MissingPieceAnsweredError } from './inventory.errors.js';

// «قطعة مش موجودة بالسيستم» (ADR-034): the cashier holds a piece the system does not have. Before, it
// was sold as another piece that looks like it, and both counts were wrong. Now the cashier says
// what it is and the stock team enters it, then answers. Nothing here moves stock.

/** An answered piece stays on the list this long, so whoever asked sees the answer. */
const ANSWERED_DAYS = 2;

const listSchema = z.object({ locationId: z.uuid().optional() });
const reportSchema = z.object({
  locationId: z.uuid(),
  /** What it is, in the cashier's words: the kind, the colour, the size. */
  description: z.string().trim().min(3).max(300),
  /** What was scanned and not found. */
  barcode: z.string().trim().min(1).max(64).optional(),
});
const answerSchema = z.object({ answer: z.string().trim().min(2).max(300) });

const include = {
  createdBy: { select: { id: true, nameAr: true } },
  answeredBy: { select: { id: true, nameAr: true } },
} satisfies Prisma.MissingPieceInclude;
type Row = Prisma.MissingPieceGetPayload<{ include: typeof include }>;

const view = (r: Row) => ({
  id: r.id,
  locationId: r.locationId,
  description: r.description,
  barcode: r.barcode,
  createdBy: r.createdBy,
  createdAt: r.createdAt,
  answer: r.answer,
  answeredBy: r.answeredBy,
  answeredAt: r.answeredAt,
});

export function createMissingPiecesService(db: Db, deps: { locations: LocationsService }) {
  return {
    /** What waits, oldest first, then what was answered in the last two days. */
    async list(input: unknown, ctx: ActorContext) {
      assertAnyPermission(ctx, PERMISSIONS.inventory.receive, PERMISSIONS.retail.sell);
      const { locationId } = parse(listSchema, input ?? {});
      if (locationId) await deps.locations.assertInBranch(db, ctx, locationId);
      const mine = locationId ? [locationId] : await deps.locations.branchLocationIds(db, ctx);
      const where = mine ? { locationId: { in: mine } } : {};
      const [waiting, answered] = await Promise.all([
        db.missingPiece.findMany({
          where: { ...where, answeredAt: null },
          include,
          orderBy: { createdAt: 'asc' },
          take: 100,
        }),
        db.missingPiece.findMany({
          where: {
            ...where,
            answeredAt: { gte: new Date(Date.now() - ANSWERED_DAYS * 86_400_000) },
          },
          include,
          orderBy: { answeredAt: 'desc' },
          take: 20,
        }),
      ]);
      return [...waiting, ...answered].map(view);
    },

    async report(input: unknown, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.retail.sell);
      const data = parse(reportSchema, input);
      const [location] = await deps.locations.locationsByIds(db, [data.locationId]);
      if (!location) throw new NotFoundError('location', data.locationId);
      await deps.locations.assertInBranch(db, ctx, location.id);
      return view(
        await db.missingPiece.create({
          data: {
            locationId: location.id,
            description: data.description,
            barcode: data.barcode ?? null,
            createdById: ctx.userId,
          },
          include,
        }),
      );
    },

    /** The piece was entered, or why not; the cashier reads it at the till. */
    async answer(id: string, input: unknown, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.inventory.receive);
      const { answer } = parse(answerSchema, input);
      return inTransaction(db, async (tx) => {
        const row = await tx.missingPiece.findUnique({ where: { id } });
        if (!row) throw new NotFoundError('missing_piece', id);
        await deps.locations.assertInBranch(tx, ctx, row.locationId);
        // Two people answering at once: the first one stands.
        const { count } = await tx.missingPiece.updateMany({
          where: { id, answeredAt: null },
          data: { answer, answeredById: ctx.userId, answeredAt: new Date() },
        });
        if (!count) throw new MissingPieceAnsweredError(id);
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'inventory.missing_piece.answer',
          entityType: 'missing_piece',
          entityId: id,
          after: { answer },
        });
        return view(await tx.missingPiece.findUniqueOrThrow({ where: { id }, include }));
      });
    },
  };
}
