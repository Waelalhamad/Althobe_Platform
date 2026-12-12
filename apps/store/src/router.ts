import { useSyncExternalStore, type MouseEvent } from 'react';

// A small History-API router: the store has ten addresses, not worth a dependency. It lives under
// /shop on the system's domain and at / on kashkha.sy (the server maps it), so every address is
// written without the prefix and `href` adds it back.

export const BASE = '/shop/';
const underBase = () => /^\/shop(\/|$)/.test(window.location.pathname);
const prefix = () => (underBase() ? '/shop' : '');

/** An app address ("/p/x?y=1") as the browser's address. */
export const href = (to: string) => `${prefix()}${to}`;

export type Route =
  | { name: 'home' }
  | { name: 'products' }
  | { name: 'product'; slug: string }
  | { name: 'cart' }
  | { name: 'checkout' }
  | { name: 'order'; token: string }
  | { name: 'track' }
  | { name: 'about' }
  | { name: 'delivery' }
  | { name: 'contact' }
  | { name: 'notFound' };

const STATIC: Record<string, Route['name']> = {
  '/': 'home',
  '/products': 'products',
  '/cart': 'cart',
  '/checkout': 'checkout',
  '/track': 'track',
  '/about': 'about',
  '/delivery': 'delivery',
  '/contact': 'contact',
};

function decode(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

export function parseRoute(pathname: string): Route {
  const path = pathname.slice(prefix().length).replace(/\/+$/, '') || '/';
  const name = STATIC[path];
  if (name) return { name } as Route;
  const product = /^\/p\/([^/]+)$/.exec(path);
  const slug = product && decode(product[1]!);
  if (slug) return { name: 'product', slug };
  const order = /^\/order\/([^/]+)$/.exec(path);
  const token = order && decode(order[1]!);
  if (token) return { name: 'order', token };
  return { name: 'notFound' };
}

// The location as a React store, so every component that reads it re-renders on navigation.
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
window.addEventListener('popstate', notify);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => window.location.pathname + window.location.search;

/** The current address, without the /shop prefix, and its query. */
export function useLocation() {
  const full = useSyncExternalStore(subscribe, snapshot);
  const [pathname = '/', search = ''] = full.split('?');
  return { route: parseRoute(pathname), query: new URLSearchParams(search) };
}

export function navigate(to: string, options: { replace?: boolean; keepScroll?: boolean } = {}) {
  const url = href(to);
  if (url === snapshot()) return;
  if (options.replace) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
  notify();
  if (!options.keepScroll) window.scrollTo({ top: 0 });
}

/** onClick for a real <a href>: opens in place, but a new tab still works. */
export function linkClick(to: string, after?: () => void) {
  return (e: MouseEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    navigate(to);
    after?.();
  };
}
