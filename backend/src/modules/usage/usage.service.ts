import type { Db } from '../../shared/db.js';
import { toJson } from '../../shared/json.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { ScanSessionService } from '../inventory/scan-session.service.js';
import {
  addWeeks,
  deviceLabel,
  suggestionsFor,
  weekOf,
  weekRange,
  type UsageSummary,
} from './usage-summary.js';
import { usageEventsSchema, usageReportSchema } from './usage.schema.js';

export interface UsageDeps {
  scanSessions: ScanSessionService;
  inventory: InventoryService;
}

/** How long single events are kept; the weeks' numbers stay. */
const KEEP_DAYS = 90;
/** Weeks offered on the page: all of them still have their events. */
const WEEKS_SHOWN = 12;

const toDate = (week: string) => new Date(`${week}T00:00:00Z`);
const minutes = (ms: bigint | number | null) => Math.round(Number(ms ?? 0) / 60_000);

/** استخدام المنصة (ADR-031): what the app reports of its own use, and what to improve from it. */
export function createUsageService(db: Db, deps: UsageDeps) {
  async function compute(week: string): Promise<UsageSummary> {
    const { from, to } = weekRange(week);
    const [pages, errors, prints, noResults, people, devices, sessions, corrections] =
      await Promise.all([
        db.$queryRaw<{ page: string; views: number; ms: bigint | null; devices: number }[]>`
          SELECT page, count(*) FILTER (WHERE kind = 'PAGE')::int AS views,
                 sum(duration_ms) FILTER (WHERE kind = 'TIME')::bigint AS ms,
                 count(DISTINCT device_id)::int AS devices
          FROM usage_events WHERE created_at >= ${from} AND created_at < ${to}
          GROUP BY page ORDER BY views DESC, page`,
        db.$queryRaw<{ code: string; page: string; action: string | null; count: number }[]>`
          SELECT coalesce(code, 'UNKNOWN') AS code, page, action, count(*)::int AS count
          FROM usage_events WHERE kind = 'ERROR' AND created_at >= ${from} AND created_at < ${to}
          GROUP BY 1, 2, 3 ORDER BY count DESC, code LIMIT 50`,
        db.$queryRaw<{ code: string; count: number }[]>`
          SELECT coalesce(code, 'PRINT_FAILED') AS code, count(*)::int AS count
          FROM usage_events WHERE kind = 'PRINT' AND created_at >= ${from} AND created_at < ${to}
          GROUP BY 1 ORDER BY count DESC, code`,
        db.$queryRaw<{ page: string; count: number }[]>`
          SELECT page, count(*)::int AS count
          FROM usage_events WHERE kind = 'NO_RESULT' AND created_at >= ${from} AND created_at < ${to}
          GROUP BY page ORDER BY count DESC, page`,
        db.$queryRaw<
          { name: string; views: number; ms: bigint | null; errors: number; devices: number }[]
        >`
          SELECT u.name_ar AS name, count(*) FILTER (WHERE e.kind = 'PAGE')::int AS views,
                 sum(e.duration_ms) FILTER (WHERE e.kind = 'TIME')::bigint AS ms,
                 count(*) FILTER (WHERE e.kind = 'ERROR')::int AS errors,
                 count(DISTINCT e.device_id)::int AS devices
          FROM usage_events e JOIN users u ON u.id = e.user_id
          WHERE e.created_at >= ${from} AND e.created_at < ${to}
          GROUP BY u.id, u.name_ar ORDER BY views DESC, name`,
        db.$queryRaw<{ device: string; name: string; ms: bigint | null; last_at: Date }[]>`
          SELECT max(e.device) AS device, string_agg(DISTINCT u.name_ar, '، ') AS name,
                 sum(e.duration_ms) FILTER (WHERE e.kind = 'TIME')::bigint AS ms,
                 max(e.created_at) AS last_at
          FROM usage_events e JOIN users u ON u.id = e.user_id
          WHERE e.created_at >= ${from} AND e.created_at < ${to}
          GROUP BY e.device_id ORDER BY last_at DESC`,
        deps.scanSessions.usageStats(db, from, to),
        deps.inventory.countCorrections(db, from, to),
      ]);
    return {
      week,
      recorded: pages.length > 0,
      views: pages.reduce((n, p) => n + p.views, 0),
      minutes: minutes(pages.reduce((n, p) => n + Number(p.ms ?? 0), 0)),
      pages: pages.map(({ ms, ...p }) => ({ ...p, minutes: minutes(ms) })),
      errors,
      prints,
      noResults,
      people: people.map(({ ms, ...p }) => ({ ...p, minutes: minutes(ms) })),
      devices: devices.map((d) => ({
        device: d.device,
        name: d.name,
        minutes: minutes(d.ms),
        lastAt: d.last_at.toISOString(),
      })),
      sessions: sessions.kinds,
      scans: sessions.scans,
      typed: sessions.typed,
      corrections,
    };
  }

  /** A finished week as it was kept, else counted now. */
  async function summaryOf(week: string): Promise<UsageSummary> {
    const kept = await db.usageWeek.findUnique({ where: { weekStart: toDate(week) } });
    return kept ? (kept.summary as unknown as UsageSummary) : compute(week);
  }

  return {
    /** What a screen reports of its own use. Anyone logged in: it is about the app, not a right. */
    async record(input: unknown, ctx: ActorContext, userAgent?: string) {
      const { deviceId, events } = parse(usageEventsSchema, input);
      const now = Date.now();
      const device = deviceLabel(userAgent);
      await db.usageEvent.createMany({
        data: events.map((e) => ({
          kind: e.kind,
          page: e.page,
          code: e.code ?? null,
          action: e.action ?? null,
          durationMs: e.durationMs ?? null,
          deviceId,
          device,
          userId: ctx.userId,
          createdAt: new Date(now - e.agoMs),
        })),
      });
      return { recorded: events.length };
    },

    /** A week beside the one before it, with the three things most worth improving. */
    async report(input: unknown, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.admin.usage);
      const data = parse(usageReportSchema, input);
      const thisWeek = weekOf(new Date());
      const week = data.week ? weekOf(toDate(data.week)) : thisWeek;
      const recent = Array.from({ length: WEEKS_SHOWN }, (_, i) => addWeeks(thisWeek, -i));
      const [current, previous, kept] = await Promise.all([
        summaryOf(week),
        summaryOf(addWeeks(week, -1)),
        db.usageWeek.findMany({ select: { weekStart: true }, orderBy: { weekStart: 'desc' } }),
      ]);
      const older = kept
        .map((k) => k.weekStart.toISOString().slice(0, 10))
        .filter((w) => !recent.includes(w));
      return {
        weeks: [...recent, ...older],
        current,
        previous,
        suggestions: suggestionsFor(current),
      };
    },

    /**
     * Keeps the numbers of each finished week, then deletes events older than 90 days. A week is
     * kept three days after it ends: a computer closed or offline till then may still report it.
     */
    async runDaily(now = new Date()): Promise<{ weeks: number; deleted: number }> {
      const first = await db.usageEvent.findFirst({
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      });
      if (!first) return { weeks: 0, deleted: 0 };
      const open = weekOf(new Date(now.getTime() - 3 * 86_400_000));
      let weeks = 0;
      for (let week = weekOf(first.createdAt); week < open; week = addWeeks(week, 1)) {
        const weekStart = toDate(week);
        if (await db.usageWeek.findUnique({ where: { weekStart } })) continue;
        await db.usageWeek.createMany({
          data: [{ weekStart, summary: toJson(await compute(week)) }],
          skipDuplicates: true,
        });
        weeks++;
      }
      const { count } = await db.usageEvent.deleteMany({
        where: { createdAt: { lt: new Date(now.getTime() - KEEP_DAYS * 86_400_000) } },
      });
      return { weeks, deleted: count };
    },
  };
}

export type UsageService = ReturnType<typeof createUsageService>;
