import { useEffect } from 'react';

// How the platform is used (ADR-031), to improve it. Only the app's own names leave this file: a
// page's route, an error's code, a request without its ids. Never what was typed, and never a
// reason for work to stop: a report that cannot be sent waits, and is dropped in the end.

export type UsageKind = 'PAGE' | 'TIME' | 'ERROR' | 'NO_RESULT' | 'PRINT';

interface UsageEvent {
  kind: UsageKind;
  page: string;
  code?: string;
  action?: string;
  durationMs?: number;
  at: number;
}

const DEVICE_KEY = 'althobe-device';
const WAITING_KEY = 'althobe-usage';
const SEND_EVERY_MS = 30_000;
const MAX_WAITING = 300;
const BATCH = 100;
/** Without a tap or a key for this long, nobody is using the page. */
const IDLE_MS = 60_000;
/** The same error again within this long is the same case, tried again. */
const REPEAT_MS = 10_000;
/** The server takes nothing older. */
const KEEP_MS = 3 * 86_400_000;

let page = '/';
let waiting: UsageEvent[] = [];
let sending = false;
let activeMs = 0;
let lastActive = 0;
const lastSeen = new Map<string, number>();

/** A random number this browser keeps: several computers may share one account. */
function deviceId(): string {
  try {
    const kept = localStorage.getItem(DEVICE_KEY);
    if (kept) return kept;
    const id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return fallbackId;
  }
}
const fallbackId = crypto.randomUUID();

function add(event: Omit<UsageEvent, 'at' | 'page'>) {
  waiting.push({ ...event, page, at: Date.now() });
  if (waiting.length > MAX_WAITING) waiting = waiting.slice(-MAX_WAITING);
}

/** /pos/sales/0199…/refund?x=1 → /pos/sales/:id/refund: names of the API only. */
export function withoutIds(path: string): string {
  return path
    .split(/[?#]/)[0]!
    .split('/')
    .map((part) => (part === '' || /^[a-z][a-z-]*$/.test(part) ? part : ':id'))
    .join('/')
    .slice(0, 110);
}

const codeOf = (code: string) => (/^[A-Z][A-Z0-9_]{0,59}$/.test(code) ? code : 'UNKNOWN');

function once(key: string): boolean {
  const now = Date.now();
  const seen = lastSeen.get(key) ?? 0;
  lastSeen.set(key, now);
  return now - seen > REPEAT_MS;
}

/** A request the server refused, or that never reached it (NETWORK). */
export function trackError(code: string, method: string, path: string) {
  if (code === 'NETWORK') {
    // One outage fails every request on the page: it is one case. And a page being closed or
    // reloaded cuts its requests off too; by then this never runs.
    setTimeout(() => {
      if (once('NETWORK')) add({ kind: 'ERROR', code });
    }, 1_000);
    return;
  }
  const action = `${method} ${withoutIds(path)}`;
  if (once(`${code} ${action}`)) add({ kind: 'ERROR', code: codeOf(code), action });
}

/** Something did not come out of its printer; NOT_SET_UP: this computer has none ready for it. */
export function trackPrint(code: string) {
  add({ kind: 'PRINT', code: codeOf(code) });
}

/** A search that found nothing, once it has stood for a moment: not each letter on the way. */
export function useNoResult(nothingFound: boolean) {
  useEffect(() => {
    if (!nothingFound) return;
    const t = setTimeout(() => add({ kind: 'NO_RESULT' }), 1_500);
    return () => clearTimeout(t);
  }, [nothingFound]);
}

function touch() {
  const now = Date.now();
  if (lastActive) activeMs += Math.min(now - lastActive, IDLE_MS);
  lastActive = now;
}

function closeTime() {
  touch();
  if (activeMs >= 1_000) add({ kind: 'TIME', durationMs: Math.min(activeMs, 3_600_000) });
  activeMs = 0;
}

/** Before logging out: what this person did is reported in their name. */
export async function finishUsage() {
  closeTime();
  await send();
}

/** On the login page: nothing waits to be reported in the next person's name. */
export function forgetUsage() {
  waiting = [];
  activeMs = 0;
  lastActive = 0;
  try {
    localStorage.removeItem(WAITING_KEY);
  } catch {
    // No storage: nothing was kept.
  }
}

async function send() {
  if (sending || waiting.length === 0) return;
  // Not logged in: nobody to report for, and the request would only be refused.
  if (location.pathname === '/login') return;
  sending = true;
  const now = Date.now();
  const batch = waiting.slice(0, BATCH);
  waiting = waiting.slice(BATCH);
  try {
    const events = batch
      .filter((e) => now - e.at < KEEP_MS)
      .map(({ at, ...e }) => ({ ...e, agoMs: Math.max(0, now - at) }));
    if (events.length === 0) return;
    const response = await fetch('/api/v1/usage/events', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: deviceId(), events }),
    });
    // Refused for good (400, 401, 403): sending it again changes nothing.
    if (response.status >= 500 || response.status === 429) waiting = [...batch, ...waiting];
  } catch {
    waiting = [...batch, ...waiting].slice(-MAX_WAITING);
  } finally {
    sending = false;
  }
}

/** What waits when the page closes, kept for the next time the app opens here. */
function keepForLater() {
  try {
    if (waiting.length === 0) return;
    const kept = JSON.parse(localStorage.getItem(WAITING_KEY) ?? '[]') as UsageEvent[];
    localStorage.setItem(WAITING_KEY, JSON.stringify([...kept, ...waiting].slice(-MAX_WAITING)));
    waiting = [];
  } catch {
    // No room or no storage: these reports are lost, and nothing else is.
  }
}

function takeKept() {
  try {
    const kept = JSON.parse(localStorage.getItem(WAITING_KEY) ?? '[]') as UsageEvent[];
    localStorage.removeItem(WAITING_KEY);
    waiting = [...kept, ...waiting].slice(-MAX_WAITING);
  } catch {
    // As above.
  }
}

/** Called when another page opens; `route` has no ids: /products/$productId. */
export function trackPage(route: string) {
  closeTime();
  page = route.length > 1 ? route.replace(/\/$/, '') : '/';
  add({ kind: 'PAGE' });
}

export function startUsage() {
  for (const type of ['pointerdown', 'keydown', 'wheel'] as const) {
    window.addEventListener(type, touch, { passive: true, capture: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      closeTime();
      lastActive = 0;
      void send();
    } else {
      lastActive = Date.now();
    }
  });
  // A reload or a closed tab: browsers often drop a request made now, so it waits here instead.
  window.addEventListener('pagehide', () => {
    closeTime();
    lastActive = 0;
    keepForLater();
  });
  takeKept();
  setTimeout(() => void send(), 3_000);
  // A crash of the app itself: that it happened and where, not its text.
  const crashed = (event: ErrorEvent) => {
    // Browsers report this harmless layout notice as an error.
    if (event.message.startsWith('ResizeObserver')) return;
    if (once('APP_CRASH')) add({ kind: 'ERROR', code: 'APP_CRASH' });
  };
  window.addEventListener('error', crashed);
  setInterval(() => {
    // The till stays open all day: its time is reported on the way, not only on leaving.
    if (activeMs >= 5 * 60_000) closeTime();
    void send();
  }, SEND_EVERY_MS);
}
