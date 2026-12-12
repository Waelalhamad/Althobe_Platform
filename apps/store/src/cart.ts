import { useSyncExternalStore } from 'react';

// The cart lives in this browser only (localStorage), as variant + quantity. Prices and stock are
// never kept here: the cart page asks the server for them every time (POST /store/cart).

export interface CartItem {
  variantId: string;
  quantity: number;
}

/** The server's limit per piece per order (MAX_PER_LINE). */
export const MAX_PER_LINE = 5;
/** The server's limit of different pieces per order. */
export const MAX_LINES = 20;

const KEY = 'kashkha.cart';
const LAST_ORDER = 'kashkha.lastOrder';

function read(): CartItem[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((x: unknown) => {
      if (typeof x !== 'object' || x === null) return [];
      const { variantId, quantity } = x as Partial<CartItem>;
      if (typeof variantId !== 'string' || typeof quantity !== 'number' || quantity < 1) return [];
      return [{ variantId, quantity: Math.min(Math.floor(quantity), MAX_PER_LINE) }];
    });
  } catch {
    return [];
  }
}

let items = read();
const listeners = new Set<() => void>();

function write(next: CartItem[]) {
  items = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private mode or full storage: the cart still works for this visit.
  }
  listeners.forEach((l) => l());
}

// Another tab changed the cart.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY) return;
  items = read();
  listeners.forEach((l) => l());
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useCart = () => useSyncExternalStore(subscribe, () => items);

export const cartCount = (list: CartItem[]) => list.reduce((n, i) => n + i.quantity, 0);

export const cart = {
  /** Adds to what is already there; false when the cart cannot take another piece. */
  add(variantId: string, quantity: number): boolean {
    const existing = items.find((i) => i.variantId === variantId);
    if (!existing && items.length >= MAX_LINES) return false;
    write(
      existing
        ? items.map((i) =>
            i.variantId === variantId
              ? { ...i, quantity: Math.min(i.quantity + quantity, MAX_PER_LINE) }
              : i,
          )
        : [...items, { variantId, quantity: Math.min(quantity, MAX_PER_LINE) }],
    );
    return true;
  },
  set(variantId: string, quantity: number) {
    write(
      quantity < 1
        ? items.filter((i) => i.variantId !== variantId)
        : items.map((i) =>
            i.variantId === variantId ? { ...i, quantity: Math.min(quantity, MAX_PER_LINE) } : i,
          ),
    );
  },
  remove(variantId: string) {
    write(items.filter((i) => i.variantId !== variantId));
  },
  /** Keeps only what the server still sells, at what may be had now. */
  replace(next: CartItem[]) {
    write(next.filter((i) => i.quantity > 0));
  },
  clear() {
    write([]);
  },
};

export const lastOrder = {
  get: (): string | null => {
    try {
      return localStorage.getItem(LAST_ORDER);
    } catch {
      return null;
    }
  },
  set: (token: string) => {
    try {
      localStorage.setItem(LAST_ORDER, token);
    } catch {
      // Not kept: the order page's link still works.
    }
  },
};
