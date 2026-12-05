import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db, type Queryable, type Tx } from '../../shared/db.js';
import { NotFoundError, PermissionDeniedError } from '../../shared/errors.js';
import { uuidv7 } from '../../shared/ids.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import type { PhotoStorage } from '../../shared/storage.js';
import type { AccountingService } from '../accounting/accounting.service.js';
import {
  ImageTooLargeError,
  InvalidImageError,
  MAX_IMAGE_BYTES,
  PhotosDisabledError,
  sniffImage,
} from '../catalogue/photo.service.js';
import {
  expiryCutoff,
  memberCode,
  memberNoOf,
  pointsEarned,
  pointsToExpire,
  pointsValue,
  refundShare,
} from './loyalty-money.js';
import {
  MemberPhoneTakenError,
  MemberStoppedError,
  NotEnoughPointsError,
  PointsBelowMinimumError,
  PointsDisabledError,
  PointsOverTotalError,
} from './loyalty.errors.js';
import {
  adjustPointsSchema,
  createMemberSchema,
  memberPhotoSchema,
  membersQuerySchema,
  settingsSchema,
  updateMemberSchema,
} from './loyalty.schema.js';

export interface LoyaltyDeps {
  accounting: AccountingService;
  storage: PhotoStorage | null;
}

const EXTENSION = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' } as const;

export interface LoyaltySettingsView {
  enabled: boolean;
  pointsPerUsd: number;
  /** USD cents a point is worth. */
  pointValueCents: number;
  minRedeem: number;
  /** Months until a point expires; 0: never. */
  expiryMonths: number;
  /** Points given in the month of a member's birthday; 0: none. */
  birthdayPoints: number;
  updatedAt: Date;
}

/** What one daily run did. */
export interface DailyRun {
  expired: { members: number; points: number };
  birthdays: { members: number; points: number };
}

export interface MemberView {
  id: string;
  memberNo: number;
  /** KSH-000127: what the card's barcode and QR code carry. */
  code: string;
  nameAr: string;
  nameEn: string | null;
  phone: string;
  birthDate: string | null;
  notes: string | null;
  isActive: boolean;
  /** A photo for the card (phase 2). */
  hasPhoto: boolean;
  createdAt: Date;
  points: number;
  /** USD cents the points are worth now. */
  pointsValue: bigint;
}

export interface LoyaltyEntryView {
  id: string;
  kind: 'EARN' | 'REDEEM' | 'REVERSE' | 'RETURN' | 'ADJUST' | 'EXPIRE' | 'BIRTHDAY';
  points: number;
  valueBase: bigint;
  saleId: string | null;
  note: string | null;
  createdBy: string;
  createdAt: Date;
}

/** What a sale does to a member's points, worked out before the receipt is written. */
export interface SalePoints {
  memberId: string;
  spent: number;
  /** USD cents, exact. */
  spentBase: bigint;
  /** The same value in SYP minor units at the sale's rate. */
  spentSyp: bigint;
  earned: number;
  earnedBase: bigint;
}

/** What a refund gives back (points spent on it) and takes back (points it earned). */
export interface RefundPoints {
  memberId: string;
  returned: number;
  returnedBase: bigint;
  returnedSyp: bigint;
  reversed: number;
  reversedBase: bigint;
}

type MemberRow = Prisma.MemberGetPayload<object>;

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const damascusDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus' });

/**
 * العضوية والنقاط (ADR-021). Members are registered at the till and collect points on what they
 * pay; points are spent as part of a later payment. Every change is an append-only entry, and
 * the balance is their sum. The value of outstanding points is the store's debt, 2105.
 */
export function createLoyaltyService(db: Db, deps: LoyaltyDeps) {
  // Looking members up is part of selling; registering them too.
  const assertCanRead = (ctx: ActorContext) => {
    const p = ctx.permissions;
    if (
      !p.has(PERMISSIONS.members.manage) &&
      !p.has(PERMISSIONS.retail.sell) &&
      !p.has(PERMISSIONS.loyalty.settings)
    ) {
      throw new PermissionDeniedError(PERMISSIONS.members.manage);
    }
  };

  /** The one settings row; a fresh database (or the wiped test one) gets the defaults. */
  async function settingsOf(q: Queryable): Promise<LoyaltySettingsView> {
    const row =
      (await q.loyaltySettings.findUnique({ where: { id: 1 } })) ??
      (await q.loyaltySettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} }));
    return {
      enabled: row.enabled,
      pointsPerUsd: row.pointsPerUsd,
      pointValueCents: row.pointValueCents,
      minRedeem: row.minRedeem,
      expiryMonths: row.expiryMonths,
      birthdayPoints: row.birthdayPoints,
      updatedAt: row.updatedAt,
    };
  }

  async function balances(q: Queryable, ids: string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const rows = await q.loyaltyEntry.groupBy({
      by: ['memberId'],
      where: { memberId: { in: ids } },
      _sum: { points: true },
    });
    return new Map(rows.map((r) => [r.memberId!, r._sum.points ?? 0]));
  }

  async function views(q: Queryable, rows: MemberRow[]): Promise<MemberView[]> {
    const [points, settings] = await Promise.all([
      balances(
        q,
        rows.map((r) => r.id),
      ),
      settingsOf(q),
    ]);
    return rows.map((r) => {
      const balance = points.get(r.id) ?? 0;
      return {
        id: r.id,
        memberNo: r.memberNo,
        code: memberCode(r.memberNo),
        nameAr: r.nameAr,
        nameEn: r.nameEn,
        phone: r.phone,
        birthDate: day(r.birthDate),
        notes: r.notes,
        isActive: r.isActive,
        hasPhoto: r.photoKey !== null,
        createdAt: r.createdAt,
        points: balance,
        pointsValue: pointsValue(balance, settings.pointValueCents),
      };
    });
  }

  async function view(q: Queryable, id: string): Promise<MemberView> {
    const row = await q.member.findUnique({ where: { id } });
    if (!row) throw new NotFoundError('member', id);
    return (await views(q, [row]))[0]!;
  }

  async function assertPhoneFree(tx: Tx, phone: string, self?: string) {
    const other = await tx.member.findUnique({ where: { phone }, select: { id: true } });
    if (other && other.id !== self) throw new MemberPhoneTakenError(phone, other.id);
  }

  /** The member row, locked: one sale at a time spends a member's points. */
  async function lockMember(tx: Tx, id: string) {
    const [row] = await tx.$queryRaw<{ id: string; is_active: boolean }[]>(Prisma.sql`
      SELECT "id", "is_active" FROM "members" WHERE "id" = ${id}::uuid FOR UPDATE`);
    if (!row) throw new NotFoundError('member', id);
    return row;
  }

  /**
   * Per member: points credited before `cutoff` and everything ever taken out. Their difference
   * is what has expired by then (pointsToExpire).
   */
  async function expiryFigures(q: Queryable, cutoff: Date, memberId?: string) {
    return q.$queryRaw<{ member_id: string; credited: number; taken: number }[]>(Prisma.sql`
      SELECT "member_id",
        COALESCE(SUM(CASE WHEN "points" > 0 AND "created_at" < ${cutoff} THEN "points" END), 0)::int AS credited,
        COALESCE(SUM(CASE WHEN "points" < 0 THEN -"points" END), 0)::int AS taken
      FROM "loyalty_entries"
      WHERE "member_id" IS NOT NULL
        ${memberId ? Prisma.sql`AND "member_id" = ${memberId}::uuid` : Prisma.empty}
      GROUP BY "member_id"`);
  }

  /**
   * Who automatic entries are written by: whoever last set the points rules, else the first
   * owner. There is no system user, and created_by is required.
   */
  async function automaticActor(tx: Tx): Promise<string | null> {
    const settings = await tx.loyaltySettings.findUnique({ where: { id: 1 } });
    if (settings?.updatedById) return settings.updatedById;
    const owner = await tx.user.findFirst({
      where: { roles: { has: 'owner' }, isActive: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return owner?.id ?? null;
  }

  /** Every member's points at once, so a new point value revalues them all. */
  async function outstandingPoints(tx: Tx): Promise<number> {
    const sum = await tx.loyaltyEntry.aggregate({ _sum: { points: true } });
    return sum._sum.points ?? 0;
  }

  return {
    async getSettings(ctx: ActorContext): Promise<LoyaltySettingsView> {
      assertCanRead(ctx);
      return settingsOf(db);
    },

    /**
     * New rules. A new point value changes what the store owes for the points already held:
     * that difference posts at once, so 2105 stays equal to points × value.
     */
    async updateSettings(input: unknown, ctx: ActorContext): Promise<LoyaltySettingsView> {
      assertPermission(ctx, PERMISSIONS.loyalty.settings);
      const data = parse(settingsSchema, input);
      return inTransaction(db, async (tx) => {
        // Locked: two changes of value cannot both revalue from the same old value.
        await settingsOf(tx);
        const [before] = await tx.$queryRaw<{ point_value_cents: number }[]>(Prisma.sql`
          SELECT "point_value_cents" FROM "loyalty_settings" WHERE "id" = 1 FOR UPDATE`);
        const old = before!.point_value_cents;
        if (data.pointValueCents !== old) {
          const points = await outstandingPoints(tx);
          const delta = BigInt(points) * BigInt(data.pointValueCents - old);
          if (delta !== 0n) {
            const id = uuidv7();
            const journalEntryId = await deps.accounting.postLoyalty(tx, {
              sourceType: 'LOYALTY_REVALUE',
              sourceId: id,
              createdById: ctx.userId,
              memo: `تغيير قيمة نقطة العضوية من ${old} إلى ${data.pointValueCents} سنت — ${points} نقطة`,
              base: delta,
            });
            await tx.loyaltyEntry.create({
              data: {
                id,
                kind: 'REVALUE',
                points: 0,
                valueBase: delta,
                journalEntryId,
                note: `${old} → ${data.pointValueCents}`,
                createdById: ctx.userId,
              },
            });
          }
        }
        await tx.loyaltySettings.update({
          where: { id: 1 },
          data: { ...data, updatedById: ctx.userId },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'loyalty.settings.update',
          entityType: 'loyalty_settings',
          before: { pointValueCents: old },
          after: data,
        });
        return settingsOf(tx);
      });
    },

    async createMember(input: unknown, ctx: ActorContext): Promise<MemberView> {
      assertPermission(ctx, PERMISSIONS.members.manage);
      const data = parse(createMemberSchema, input);
      return inTransaction(db, async (tx) => {
        await assertPhoneFree(tx, data.phone);
        const row = await tx.member.create({
          data: {
            nameAr: data.nameAr,
            nameEn: data.nameEn,
            phone: data.phone,
            birthDate: data.birthDate ? new Date(data.birthDate) : null,
            notes: data.notes,
            createdById: ctx.userId,
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'loyalty.member.create',
          entityType: 'member',
          entityId: row.id,
          after: { memberNo: row.memberNo, nameAr: row.nameAr, phone: row.phone },
        });
        return view(tx, row.id);
      });
    },

    async updateMember(id: string, input: unknown, ctx: ActorContext): Promise<MemberView> {
      assertPermission(ctx, PERMISSIONS.members.manage);
      const data = parse(updateMemberSchema, input);
      return inTransaction(db, async (tx) => {
        const before = await tx.member.findUnique({ where: { id } });
        if (!before) throw new NotFoundError('member', id);
        if (data.phone) await assertPhoneFree(tx, data.phone, id);
        await tx.member.update({
          where: { id },
          data: {
            ...(data.nameAr !== undefined && { nameAr: data.nameAr }),
            ...('nameEn' in data && data.nameEn !== undefined && { nameEn: data.nameEn }),
            ...(data.phone !== undefined && { phone: data.phone }),
            ...(data.birthDate !== undefined && {
              birthDate: data.birthDate ? new Date(data.birthDate) : null,
            }),
            ...('notes' in data && data.notes !== undefined && { notes: data.notes }),
            ...(data.isActive !== undefined && { isActive: data.isActive }),
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'loyalty.member.update',
          entityType: 'member',
          entityId: id,
          before: { nameAr: before.nameAr, phone: before.phone, isActive: before.isActive },
          after: data,
        });
        return view(tx, id);
      });
    },

    /** By name, phone or member number; newest first. */
    async listMembers(input: unknown, ctx: ActorContext): Promise<MemberView[]> {
      assertCanRead(ctx);
      const { q } = parse(membersQuerySchema, input);
      const digits = q?.replace(/\D/g, '') ?? '';
      const no = q ? memberNoOf(q) : null;
      const where: Prisma.MemberWhereInput = q
        ? {
            OR: [
              { nameAr: { contains: q, mode: 'insensitive' } },
              { nameEn: { contains: q, mode: 'insensitive' } },
              ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
              ...(no ? [{ memberNo: no }] : []),
            ],
          }
        : {};
      const rows = await db.member.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 });
      return views(db, rows);
    },

    async getMember(id: string, ctx: ActorContext) {
      assertCanRead(ctx);
      const member = await view(db, id);
      const settings = await settingsOf(db);
      // What expires in the next 30 days, if nothing is spent before.
      let expiringSoon = 0;
      if (settings.expiryMonths > 0) {
        const soon = new Date(Date.now() + 30 * 24 * 3600 * 1000);
        const [f] = await expiryFigures(db, expiryCutoff(soon, settings.expiryMonths), id);
        expiringSoon = f ? pointsToExpire(f.credited, f.taken) : 0;
      }
      const entries = await db.loyaltyEntry.findMany({
        where: { memberId: id },
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: { createdBy: { select: { nameAr: true } } },
      });
      return {
        ...member,
        expiringSoon,
        entries: entries.map((e): LoyaltyEntryView => ({
          id: e.id,
          kind: e.kind as LoyaltyEntryView['kind'],
          points: e.points,
          valueBase: e.valueBase,
          saleId: e.saleId,
          note: e.note,
          createdBy: e.createdBy.nameAr,
          createdAt: e.createdAt,
        })),
      };
    },

    /** A scanned or typed card: KSH-000127 (or just 127). */
    async findByCard(code: string, ctx: ActorContext): Promise<MemberView> {
      assertCanRead(ctx);
      const no = memberNoOf(code);
      const row = no ? await db.member.findUnique({ where: { memberNo: no } }) : null;
      if (!row) throw new NotFoundError('member', code);
      return (await views(db, [row]))[0]!;
    },

    /** The photo printed on the card, shrunk by the browser like a product photo. */
    async uploadPhoto(id: string, input: unknown, ctx: ActorContext): Promise<MemberView> {
      assertPermission(ctx, PERMISSIONS.members.manage);
      if (!deps.storage) throw new PhotosDisabledError();
      const s3 = deps.storage;
      const { image: base64 } = parse(memberPhotoSchema, input);
      const image = Buffer.from(base64, 'base64');
      const type = sniffImage(image);
      if (!type) throw new InvalidImageError();
      if (image.length > MAX_IMAGE_BYTES) {
        throw new ImageTooLargeError(image.length, MAX_IMAGE_BYTES);
      }
      const member = await db.member.findUnique({ where: { id } });
      if (!member) throw new NotFoundError('member', id);
      // The key is made here, from ids — never from anything the client sent.
      const key = `members/${id}/${randomUUID()}.${EXTENSION[type]}`;
      await s3.put(key, image, type);
      try {
        await inTransaction(db, async (tx) => {
          await tx.member.update({ where: { id }, data: { photoKey: key } });
          await writeAudit(tx, {
            actorId: ctx.userId,
            action: 'loyalty.member.photo',
            entityType: 'member',
            entityId: id,
            after: { bytes: image.length },
          });
        });
      } catch (error) {
        await s3.delete([key]).catch(() => undefined);
        throw error;
      }
      if (member.photoKey) await s3.delete([member.photoKey]).catch(() => undefined);
      return view(db, id);
    },

    /**
     * The photo's bytes, sent from the app's own address: the card is drawn on a canvas, and an
     * image from the S3 link would block exporting it.
     */
    async photo(id: string, ctx: ActorContext): Promise<{ body: Buffer; type: string }> {
      assertCanRead(ctx);
      if (!deps.storage) throw new PhotosDisabledError();
      const member = await db.member.findUnique({ where: { id }, select: { photoKey: true } });
      if (!member?.photoKey) throw new NotFoundError('member_photo', id);
      const body = await deps.storage.get(member.photoKey);
      return { body, type: sniffImage(body) ?? 'application/octet-stream' };
    },

    /** Points added or taken by hand, with a reason; the value posts at once. */
    async adjustPoints(id: string, input: unknown, ctx: ActorContext): Promise<MemberView> {
      assertPermission(ctx, PERMISSIONS.loyalty.settings);
      const data = parse(adjustPointsSchema, input);
      return inTransaction(db, async (tx) => {
        await lockMember(tx, id);
        const settings = await settingsOf(tx);
        const entryId = uuidv7();
        const base = pointsValue(data.points, settings.pointValueCents);
        const journalEntryId = await deps.accounting.postLoyalty(tx, {
          sourceType: 'LOYALTY_ADJUST',
          sourceId: entryId,
          createdById: ctx.userId,
          memo: `تعديل نقاط عضو: ${data.points > 0 ? '+' : ''}${data.points} — ${data.reason}`,
          base,
        });
        await tx.loyaltyEntry.create({
          data: {
            id: entryId,
            kind: 'ADJUST',
            memberId: id,
            points: data.points,
            valueBase: base,
            journalEntryId,
            note: data.reason,
            createdById: ctx.userId,
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'loyalty.points.adjust',
          entityType: 'member',
          entityId: id,
          after: data,
        });
        return view(tx, id);
      });
    },

    /**
     * Once a day, by itself (main.ts): points older than the expiry period go, and members whose
     * birthday month it is get their gift points, once a year. Both are idempotent: running
     * twice in a day changes nothing the second time. Each posts one journal entry.
     */
    async runDaily(now: Date = new Date()): Promise<DailyRun> {
      return inTransaction(db, async (tx) => {
        // One run at a time, even with two app instances.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(72707370)`;
        const result: DailyRun = {
          expired: { members: 0, points: 0 },
          birthdays: { members: 0, points: 0 },
        };
        const settings = await settingsOf(tx);
        const actor = await automaticActor(tx);
        if (!actor) return result;
        const value = (points: number) => pointsValue(points, settings.pointValueCents);

        if (settings.expiryMonths > 0) {
          const due = (await expiryFigures(tx, expiryCutoff(now, settings.expiryMonths)))
            .map((f) => ({ memberId: f.member_id, points: pointsToExpire(f.credited, f.taken) }))
            .filter((d) => d.points > 0);
          if (due.length) {
            const total = due.reduce((s, d) => s + d.points, 0);
            const journalEntryId = await deps.accounting.postLoyalty(tx, {
              sourceType: 'LOYALTY_EXPIRE',
              sourceId: uuidv7(),
              createdById: actor,
              memo: `نقاط عضوية انتهت صلاحيتها — ${total} نقطة لـ ${due.length} عضو`,
              base: -value(total),
            });
            await tx.loyaltyEntry.createMany({
              data: due.map((d) => ({
                kind: 'EXPIRE',
                memberId: d.memberId,
                points: -d.points,
                valueBase: -value(d.points),
                journalEntryId,
                note: `بعد ${settings.expiryMonths} شهر`,
                createdById: actor,
              })),
            });
            result.expired = { members: due.length, points: total };
          }
        }

        if (settings.enabled && settings.birthdayPoints > 0) {
          const [year, month] = damascusDay.format(now).split('-').map(Number) as [number, number];
          const yearStart = new Date(`${year}-01-01T00:00:00+03:00`);
          const due = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
            SELECT m."id" FROM "members" m
            WHERE m."is_active" AND m."birth_date" IS NOT NULL
              AND EXTRACT(MONTH FROM m."birth_date") = ${month}
              AND NOT EXISTS (
                SELECT 1 FROM "loyalty_entries" e
                WHERE e."member_id" = m."id" AND e."kind" = 'BIRTHDAY'
                  AND e."created_at" >= ${yearStart})`);
          if (due.length) {
            const total = due.length * settings.birthdayPoints;
            const journalEntryId = await deps.accounting.postLoyalty(tx, {
              sourceType: 'LOYALTY_BIRTHDAY',
              sourceId: uuidv7(),
              createdById: actor,
              memo: `نقاط هدية عيد ميلاد — ${due.length} عضو`,
              base: value(total),
            });
            await tx.loyaltyEntry.createMany({
              data: due.map((m) => ({
                kind: 'BIRTHDAY',
                memberId: m.id,
                points: settings.birthdayPoints,
                valueBase: value(settings.birthdayPoints),
                journalEntryId,
                note: `عيد ميلاد ${year}`,
                createdById: actor,
              })),
            });
            result.birthdays = { members: due.length, points: total };
          }
        }
        return result;
      });
    },

    // ─── For the point of sale (ADR-014): trusted calls, in the caller's transaction ─────────

    /** Members with their balance, for receipts. */
    async membersByIds(q: Queryable, ids: string[]): Promise<MemberView[]> {
      if (!ids.length) return [];
      return views(q, await q.member.findMany({ where: { id: { in: ids } } }));
    },

    /**
     * What a sale to a member spends and earns. Locks the member, so two tills cannot spend the
     * same points. `total` is SYP minor units; `totalBase` its USD cents; `toSyp` converts USD
     * cents to SYP at the sale's rate.
     */
    async salePoints(
      tx: Tx,
      s: {
        memberId: string;
        spend: number;
        total: bigint;
        totalBase: bigint;
        toSyp: (usdCents: bigint) => bigint;
      },
    ): Promise<SalePoints> {
      const member = await lockMember(tx, s.memberId);
      if (!member.is_active) throw new MemberStoppedError(s.memberId);
      const settings = await settingsOf(tx);
      let spentBase = 0n;
      let spentSyp = 0n;
      if (s.spend > 0) {
        if (!settings.enabled) throw new PointsDisabledError();
        if (s.spend < settings.minRedeem) {
          throw new PointsBelowMinimumError(s.spend, settings.minRedeem);
        }
        const balance = (await balances(tx, [s.memberId])).get(s.memberId) ?? 0;
        if (s.spend > balance) throw new NotEnoughPointsError(s.spend, balance);
        spentBase = pointsValue(s.spend, settings.pointValueCents);
        spentSyp = s.toSyp(spentBase);
        if (spentSyp >= s.total) throw new PointsOverTotalError(spentSyp, s.total);
      }
      // Points come from what is paid; the part paid with points earns none.
      const earned = settings.enabled
        ? pointsEarned(s.totalBase - spentBase, settings.pointsPerUsd)
        : 0;
      return {
        memberId: s.memberId,
        spent: s.spend,
        spentBase,
        spentSyp,
        earned,
        earnedBase: pointsValue(earned, settings.pointValueCents),
      };
    },

    /** The entries of a sale, once its receipt exists. */
    async recordSale(tx: Tx, saleId: string, p: SalePoints, createdById: string) {
      const rows: Prisma.LoyaltyEntryCreateManyInput[] = [];
      if (p.spent > 0) {
        rows.push({
          kind: 'REDEEM',
          memberId: p.memberId,
          points: -p.spent,
          valueBase: -p.spentBase,
          saleId,
          createdById,
        });
      }
      if (p.earned > 0) {
        rows.push({
          kind: 'EARN',
          memberId: p.memberId,
          points: p.earned,
          valueBase: p.earnedBase,
          saleId,
          createdById,
        });
      }
      if (rows.length) await tx.loyaltyEntry.createMany({ data: rows });
    },

    /**
     * A refund of part of a member's sale: the points spent on that part come back, the points it
     * earned go, in cumulative shares of the sale's total. `before` and `now` are SYP minor units
     * refunded earlier and now; `spentSyp` is what the points paid on the sale.
     */
    async refundPoints(
      tx: Tx,
      r: {
        saleId: string;
        memberId: string;
        total: bigint;
        before: bigint;
        now: bigint;
        spentSyp: bigint;
      },
    ): Promise<RefundPoints> {
      await lockMember(tx, r.memberId);
      const entries = await tx.loyaltyEntry.findMany({
        where: { saleId: r.saleId, kind: { in: ['EARN', 'REDEEM'] } },
        select: { kind: true, points: true, valueBase: true },
      });
      const earn = entries.find((e) => e.kind === 'EARN');
      const redeem = entries.find((e) => e.kind === 'REDEEM');
      const share = (amount: bigint) => refundShare(amount, r.total, r.before, r.now);
      return {
        memberId: r.memberId,
        returned: Number(share(BigInt(-(redeem?.points ?? 0)))),
        returnedBase: share(-(redeem?.valueBase ?? 0n)),
        returnedSyp: share(r.spentSyp),
        reversed: Number(share(BigInt(earn?.points ?? 0))),
        reversedBase: share(earn?.valueBase ?? 0n),
      };
    },

    async recordRefund(tx: Tx, refundId: string, p: RefundPoints, createdById: string) {
      const rows: Prisma.LoyaltyEntryCreateManyInput[] = [];
      if (p.returned > 0) {
        rows.push({
          kind: 'RETURN',
          memberId: p.memberId,
          points: p.returned,
          valueBase: p.returnedBase,
          saleId: refundId,
          createdById,
        });
      }
      if (p.reversed > 0) {
        rows.push({
          kind: 'REVERSE',
          memberId: p.memberId,
          points: -p.reversed,
          valueBase: -p.reversedBase,
          saleId: refundId,
          createdById,
        });
      }
      if (rows.length) await tx.loyaltyEntry.createMany({ data: rows });
    },

    /** What a shift's receipts did to the points, USD cents, for its journal entry. */
    async shiftPoints(tx: Tx, saleIds: string[]) {
      if (!saleIds.length) return { earnedBase: 0n, spentBase: 0n };
      const rows = await tx.loyaltyEntry.groupBy({
        by: ['kind'],
        where: { saleId: { in: saleIds } },
        _sum: { valueBase: true },
      });
      const of = (kind: string) => rows.find((r) => r.kind === kind)?._sum.valueBase ?? 0n;
      return {
        earnedBase: of('EARN') + of('REVERSE'),
        spentBase: -(of('REDEEM') + of('RETURN')),
      };
    },
  };
}

export type LoyaltyService = ReturnType<typeof createLoyaltyService>;
