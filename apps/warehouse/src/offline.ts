// ADR-026: the till keeps selling when the internet is down. What it needs to sell (the store's
// pieces, prices and rates) is kept on this computer; a sale is kept here first and sent, in
// order, as soon as the server answers again. The server's clientRef makes a sale sent twice one
// receipt, so nothing is lost and nothing is counted twice.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { api, ApiError, type OfflinePack, type PosSale, type Variant } from './api';
import type { Piece } from './find-piece';

// ─── A tiny key–value store in IndexedDB (localStorage is too small for the store's pieces) ───

const DB_NAME = 'althobe-till';
const STORE = 'kv';

let opening: Promise<IDBDatabase> | null = null;
async function database(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB'));
  });
  return opening;
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB'));
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB'));
  });
}

// ─── Is the server reachable? ────────────────────────────────────────────────────────────────

/** fetch() rejects (TypeError) only when the request never got an answer: no internet. */
export function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError;
}

/**
 * Network first; with no internet, the last answer kept in this browser. For what the till needs
 * to open at all: who is logged in, the store, its shift, the rates.
 */
export async function withLocalCopy<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const slot = `althobe.copy.${key}`;
  try {
    const value = await fn();
    localStorage.setItem(slot, JSON.stringify(value));
    setReachable(true);
    return value;
  } catch (error) {
    if (!isNetworkError(error)) throw error;
    setReachable(false);
    const kept = localStorage.getItem(slot);
    if (kept === null) throw error;
    return JSON.parse(kept) as T;
  }
}

/** On logout: nothing of this user stays to open the app without internet. */
export function forgetLocalCopies() {
  for (const k of Object.keys(localStorage)) {
    if (k.startsWith('althobe.copy.')) localStorage.removeItem(k);
  }
}

// ─── State the till shows: reachable, waiting sales, stuck sales ──────────────────────────────

/** A sale kept on this computer until the server has it. */
export interface KeptSale {
  ref: string;
  shiftId: string;
  input: Parameters<typeof api.sell>[0];
  /** What was printed, to show and print again. */
  receipt: PosSale;
  /** Why the server refused it (a business rule, not the internet): a manager looks at it. */
  error: { code: string; message: string } | null;
}

interface TillState {
  reachable: boolean;
  outbox: KeptSale[];
  packAt: string | null;
  /** Counts every change of the kept copy, a sale taking pieces off it too. */
  packVersion: number;
  syncing: boolean;
}

let state: TillState = {
  reachable: navigator.onLine,
  outbox: [],
  packAt: null,
  packVersion: 0,
  syncing: false,
};
const listeners = new Set<() => void>();
const afterSync = new Set<() => void>();

function update(patch: Partial<TillState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function setReachable(reachable: boolean) {
  if (state.reachable !== reachable) update({ reachable });
}

/** A request just got no answer: the till shows it is offline straight away. */
export function markOffline() {
  setReachable(false);
}

export function useTill(): TillState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Called after kept sales reached the server (to refresh the shift's totals). */
export function onSynced(fn: () => void) {
  afterSync.add(fn);
  return () => afterSync.delete(fn);
}

const loaded = idbGet<KeptSale[]>('outbox').then((outbox) => {
  if (outbox?.length) update({ outbox: [...outbox, ...state.outbox] });
});

async function saveOutbox(outbox: KeptSale[]) {
  update({ outbox });
  await idbSet('outbox', outbox);
}

// ─── The store's pieces, kept here ────────────────────────────────────────────────────────────

let pack: OfflinePack | null = null;

async function currentPack(locationId: string): Promise<OfflinePack | null> {
  pack ??= (await idbGet<OfflinePack>(`pack:${locationId}`)) ?? null;
  return pack;
}

/** Fetches the store's pieces again; with no internet, keeps the last copy. */
export async function refreshPack(locationId: string): Promise<void> {
  try {
    const fresh = await api.offlinePack(locationId);
    pack = fresh;
    await idbSet(`pack:${locationId}`, fresh);
    setReachable(true);
    update({ packAt: fresh.at, packVersion: state.packVersion + 1 });
  } catch (error) {
    if (isNetworkError(error)) setReachable(false);
    const kept = await currentPack(locationId);
    if (kept && state.packAt !== kept.at) {
      update({ packAt: kept.at, packVersion: state.packVersion + 1 });
    }
  }
}

/** What a sale just took off the shelf, until the next full copy says the same. */
export function takeFromPack(lines: { variantId: string; quantity: number }[]) {
  if (!pack) return;
  const taken = new Map(lines.map((l) => [l.variantId, l.quantity]));
  pack = {
    ...pack,
    variants: pack.variants
      .map((v) => ({ ...v, available: v.available - (taken.get(v.id) ?? 0) }))
      .filter((v) => v.available > 0),
  };
  update({ packVersion: state.packVersion + 1 });
}

/**
 * Every piece at the store as it can be recognised (ADR-033): from the kept copy, so it is instant
 * and works without internet. Null until the first copy is here.
 */
export function useStorePieces(locationId: string): Piece[] | null {
  const { packVersion, outbox } = useTill();
  useEffect(() => {
    // A copy kept by an older release has no looks: ask for a new one.
    void currentPack(locationId).then(async (kept) => {
      if (kept?.values) update({ packVersion: state.packVersion + 1 });
      else await refreshPack(locationId);
    });
  }, [locationId]);
  return useMemo(() => {
    if (!pack?.values) return null;
    const values = pack.values;
    return pack.variants
      .map((v) => ({
        id: v.id,
        sku: v.sku,
        barcode: v.barcode,
        codes: v.codes,
        kind: v.productName,
        title: v.title,
        size: v.size,
        productId: v.productId,
        photoId: v.photoId,
        price: v.price,
        available: v.available - keptQuantity(v.id),
        options: (v.options ?? []).flatMap((i) => values[i] ?? []),
      }))
      .filter((p) => p.available > 0);
    // `packVersion` stands for `pack`, which React cannot watch; `outbox` for what waits to be sent.
  }, [packVersion, outbox]);
}

/** Rates as the till last knew them (USD per unit, as the server gives them). */
export async function keptRates(locationId: string) {
  return (await currentPack(locationId))?.rates ?? null;
}

const toLatinDigits = (code: string) =>
  code
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

type PackVariant = OfflinePack['variants'][number];

/** A kept piece shaped like the server's variant, for the cart and the search. */
function asVariant(v: PackVariant): Variant {
  return {
    id: v.id,
    sku: v.sku,
    barcode: v.barcode,
    isActive: true,
    options: [],
    title: v.title,
    size: v.size,
    prices: {
      retailSyp: v.price === null ? null : { amount: v.price, currency: 'SYP' },
    } as Variant['prices'],
    ownPrices: {} as Variant['ownPrices'],
    photoId: v.photoId,
    product: {
      id: v.productId,
      code: '',
      nameAr: v.productName,
      nameEn: null,
      title: '',
      categoryId: '',
      unitOfMeasure: 'PIECE',
      isActive: true,
    },
  };
}

/** How many of a piece the kept sales still waiting to be sent took. */
function keptQuantity(variantId: string): number {
  let n = 0;
  for (const s of state.outbox) {
    for (const l of s.input.lines) if (l.variantId === variantId) n += l.quantity;
  }
  return n;
}

/** A scan without internet: the kept copy, with what the waiting sales took off. */
export async function offlineLookup(locationId: string, barcode: string) {
  const code = toLatinDigits(barcode);
  const kept = await currentPack(locationId);
  const v = kept?.variants.find(
    (x) => x.barcode === code || x.sku === code || x.codes.includes(code),
  );
  if (!v) throw new ApiError(404, 'OFFLINE_NOT_KEPT', 'Not in the kept copy');
  return {
    variant: asVariant(v),
    price: v.price,
    priceUsd: null,
    available: Math.max(0, v.available - keptQuantity(v.id)),
  };
}

// ─── Keeping and sending sales ────────────────────────────────────────────────────────────────

/** The next number printed on a receipt made without internet: م-1, م-2… on this computer. */
export function nextOfflineNo(): string {
  const n = Number(localStorage.getItem('althobe.offlineNo') ?? '0') + 1;
  localStorage.setItem('althobe.offlineNo', String(n));
  return `م-${n}`;
}

export async function keepSale(sale: Omit<KeptSale, 'error'>): Promise<void> {
  await loaded;
  await saveOutbox([...state.outbox, { ...sale, error: null }]);
}

/** Sends the kept sales, oldest first, until one cannot go yet. */
export async function syncOutbox(): Promise<void> {
  await loaded;
  if (state.syncing) return;
  update({ syncing: true });
  let sent = 0;
  try {
    for (const kept of state.outbox) {
      if (kept.error) continue;
      try {
        await api.sell(kept.input, kept.ref);
        sent++;
        setReachable(true);
        await saveOutbox(state.outbox.filter((s) => s.ref !== kept.ref));
        takeFromPack(kept.input.lines);
      } catch (error) {
        if (isNetworkError(error)) {
          setReachable(false);
          return;
        }
        if (error instanceof ApiError && error.status < 500) {
          // A business rule said no (stock taken meanwhile, shift closed elsewhere…): kept, shown
          // to a manager, and the next sales still go.
          await saveOutbox(
            state.outbox.map((s) =>
              s.ref === kept.ref
                ? { ...s, error: { code: error.code, message: error.message } }
                : s,
            ),
          );
          continue;
        }
        return; // The server is unwell: try again later.
      }
    }
  } finally {
    update({ syncing: false });
    if (sent) for (const fn of afterSync) fn();
  }
}

/** A manager sends a stuck sale again (after fixing what stopped it). */
export async function retryKept(ref: string) {
  await saveOutbox(state.outbox.map((s) => (s.ref === ref ? { ...s, error: null } : s)));
  await syncOutbox();
}

/** A manager drops a stuck sale that cannot be recorded (its receipt stays in their hands). */
export async function dropKept(ref: string) {
  await saveOutbox(state.outbox.filter((s) => s.ref !== ref));
}

/** The till's background work: send kept sales and refresh the kept copy. */
export function startTill(locationId: string): () => void {
  void refreshPack(locationId).then(syncOutbox);
  const onOnline = () => void syncOutbox().then(async () => refreshPack(locationId));
  window.addEventListener('online', onOnline);
  // `online` is not always fired (the Wi-Fi is up but the line is not): try every 20 s anyway.
  const send = setInterval(() => {
    if (state.outbox.some((s) => !s.error)) void syncOutbox();
    // Offline: ask again, so «ما في نت» goes as soon as the line is back.
    else if (!state.reachable) void refreshPack(locationId);
  }, 20_000);
  const fresh = setInterval(() => void refreshPack(locationId), 5 * 60_000);
  return () => {
    window.removeEventListener('online', onOnline);
    clearInterval(send);
    clearInterval(fresh);
  };
}
