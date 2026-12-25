// The usage report's rules, without the database (ADR-031).

const DAY = 86_400_000;
/** Syria is UTC+3 all year since 2022. */
const DAMASCUS = 3 * 3_600_000;

/** The Saturday (Damascus) that starts the week `at` falls in, as YYYY-MM-DD. */
export function weekOf(at: Date): string {
  const local = new Date(at.getTime() + DAMASCUS);
  const sinceSaturday = (local.getUTCDay() + 1) % 7;
  return new Date(local.getTime() - sinceSaturday * DAY).toISOString().slice(0, 10);
}

export function addWeeks(week: string, count: number): string {
  return new Date(Date.parse(week) + count * 7 * DAY).toISOString().slice(0, 10);
}

/** From Saturday 00:00 in Damascus to the next one. */
export function weekRange(week: string): { from: Date; to: Date } {
  const from = new Date(Date.parse(week) - DAMASCUS);
  return { from, to: new Date(from.getTime() + 7 * DAY) };
}

/** «Edge · Windows»: enough to tell the computers apart, never the whole user agent. */
export function deviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'متصفح';
  const system = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iPhone'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS/.test(ua)
          ? 'Mac'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'جهاز';
  return `${browser} · ${system}`;
}

export interface UsageSummary {
  week: string;
  /** Whether any screen reported that week; before that only the stock work is known. */
  recorded: boolean;
  views: number;
  /** Minutes someone was really using it: a page left open does not count. */
  minutes: number;
  pages: { page: string; views: number; minutes: number; devices: number }[];
  errors: { code: string; page: string; action: string | null; count: number }[];
  prints: { code: string; count: number }[];
  noResults: { page: string; count: number }[];
  people: { name: string; views: number; minutes: number; errors: number; devices: number }[];
  devices: { device: string; name: string; minutes: number; lastAt: string }[];
  sessions: {
    kind: string;
    opened: number;
    done: number;
    cancelled: number;
    left: number;
    leftEmpty: number;
  }[];
  scans: number;
  typed: number;
  corrections: number;
}

export type SuggestionKey =
  'SHARED_ACCOUNT' | 'LEFT_OPEN' | 'CORRECTIONS' | 'TYPED' | 'ERROR' | 'PRINT' | 'NO_RESULT';

export interface Suggestion {
  key: SuggestionKey;
  count: number;
  /** Out of how many, where that says more. */
  of?: number;
  /** The person, the page or the error's code it is about. */
  about?: string;
}

/**
 * The three things most worth improving, from the week's own numbers. Each has a floor, so a quiet
 * week suggests nothing, and a weight for how much one case costs: work left half-done or a wrong
 * stock count costs more than a search that found nothing.
 */
export function suggestionsFor(s: UsageSummary): Suggestion[] {
  const found: (Suggestion & { score: number })[] = [];

  // Until each person has an account nothing else can be told apart, so it comes first.
  for (const p of s.people) {
    if (p.devices >= 3) {
      found.push({ key: 'SHARED_ACCOUNT', count: p.devices, about: p.name, score: Infinity });
    }
  }

  const opened = s.sessions.reduce((n, k) => n + k.opened, 0);
  const left = s.sessions.reduce((n, k) => n + k.left, 0);
  if (left >= 5 && left * 100 >= opened * 15) {
    found.push({ key: 'LEFT_OPEN', count: left, of: opened, score: left * 3 });
  }
  if (s.corrections >= 5) {
    found.push({ key: 'CORRECTIONS', count: s.corrections, score: s.corrections * 3 });
  }
  const entered = s.scans + s.typed;
  if (s.typed >= 20 && s.typed * 10 >= entered) {
    found.push({ key: 'TYPED', count: s.typed, of: entered, score: s.typed });
  }

  const byCode = new Map<string, number>();
  for (const e of s.errors) byCode.set(e.code, (byCode.get(e.code) ?? 0) + e.count);
  const topErrors = [...byCode].sort((a, b) => b[1] - a[1]).slice(0, 2);
  for (const [code, count] of topErrors) {
    if (count >= 3) found.push({ key: 'ERROR', count, about: code, score: count * 2 });
  }

  const prints = s.prints.reduce((n, p) => n + p.count, 0);
  if (prints >= 3) {
    found.push({ key: 'PRINT', count: prints, about: s.prints[0]!.code, score: prints * 3 });
  }
  const search = s.noResults[0];
  if (search && search.count >= 5) {
    found.push({ key: 'NO_RESULT', count: search.count, about: search.page, score: search.count });
  }

  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ score: _score, ...rest }) => rest);
}
