// ADR-026: the system's pages open without internet, so the till keeps selling in an outage.
// The page and its built files are kept here; the API is never touched (the till keeps its own
// data, src/offline.ts). Other apps on this address (/shop/, /jobs/) are left alone.
const CACHE = 'althobe-shell';
const SHELL = '/';

/** The built files a page needs: its scripts and styles, and the fonts its styles load. */
async function filesOf(html) {
  const files = new Set(html.match(/\/assets\/[^"'\s)]+/g) ?? []);
  for (const css of [...files].filter((f) => f.endsWith('.css'))) {
    const text = await fetch(css).then((r) => (r.ok ? r.text() : ''));
    for (const f of text.match(/\/assets\/[^"'\s)]+/g) ?? []) files.add(f);
  }
  return [...files];
}

/** Keeps this release's page and files, and drops older releases' files. */
async function keepRelease(response) {
  const html = await response.clone().text();
  const cache = await caches.open(CACHE);
  const files = await filesOf(html);
  // The receipt prints the logo, so it must be here when the till is offline.
  await cache.addAll([...files, '/logo-mark.svg']);
  await cache.put(SHELL, response);
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/assets/') && !files.includes(path)) await cache.delete(req);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch(SHELL)
      .then(async (r) => (r.ok ? keepRelease(r) : undefined))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (/^\/(api|shop|jobs|printers)(\/|$)/.test(url.pathname)) return;

  // A page: always the newest from the server; the kept one only when there is no internet.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && (res.headers.get('content-type') ?? '').startsWith('text/html')) {
            event.waitUntil(keepRelease(res.clone()).catch(() => undefined));
          }
          return res;
        })
        .catch(async () => (await caches.match(SHELL)) ?? Response.error()),
    );
    return;
  }

  // Built files never change (their name is their content): kept first.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ??
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              event.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Everything else (logo, icons): the server's, or the kept copy without internet.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          event.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)));
        }
        return res;
      })
      .catch(async () => (await caches.match(req)) ?? Response.error()),
  );
});
