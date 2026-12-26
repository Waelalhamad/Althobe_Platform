import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyRequest } from 'fastify';
import { DomainError } from '../shared/errors.js';
import type { WriteContext } from '../shared/permissions.js';
import type { Authenticated } from '../modules/auth/auth.service.js';
import type { Services } from '../services.js';
import { errorBody, isDomainError, statusFor } from './errors.js';
import { registerRoutes } from './routes.js';
import { registerCareersPages } from './careers-pages.js';
import { registerStorePages } from './store-pages.js';

export const SESSION_COOKIE = 'althobe_session';

declare module 'fastify' {
  interface FastifyRequest {
    auth: Authenticated | null;
  }
}

export interface ServerOptions {
  services: Services;
  /** Built warehouse app to serve from the same origin (production). */
  staticDir?: string;
  /** Built careers page (ADR-023), served under /jobs/ — and at / on its own domains. */
  careersDir?: string;
  /** Domains that show the careers page at their root, e.g. jobs.example.com. */
  careersHosts?: string[];
  /** Built online store for كشخة (ADR-024), served under /shop/ — and at / on its own domains. */
  storeDir?: string;
  /** Domains that show the store at their root, e.g. kashkha.sy. */
  storeHosts?: string[];
  /** The store's canonical home, e.g. https://kashkha.sy; else /shop/ on the request's host. */
  storeUrl?: string;
  /** Secure cookies need HTTPS; off only for local development over http. */
  secureCookies: boolean;
  /** The public careers page (ADR-023): its own domain once set, else /jobs/ here. */
  careersUrl?: string;
  /** Running against the practice database; the app shows a banner. */
  practice?: boolean;
  /** Rejects when a dependency (the database) is unreachable; backs GET /api/v1/health. */
  checkHealth?: () => Promise<void>;
  logger?: boolean;
}

export async function buildServer(options: ServerOptions) {
  const careersHosts = new Set((options.careersHosts ?? []).map((h) => h.toLowerCase()));
  const storeHosts = new Set((options.storeHosts ?? []).map((h) => h.toLowerCase()));
  const app = Fastify({
    logger: options.logger
      ? { redact: ['req.headers.cookie', 'req.headers.authorization', 'body.password'] }
      : false,
    trustProxy: true,
    bodyLimit: 1_000_000,
    // On the careers page's own domain, / is the careers app, and on the store's, the store:
    // the same server, one origin, so each page calls /api/v1 with no CORS.
    rewriteUrl: (req) => {
      const url = req.url ?? '/';
      const host = (req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
        .toString()
        .split(':')[0]!
        .toLowerCase();
      const prefix = careersHosts.has(host) ? '/jobs' : storeHosts.has(host) ? '/shop' : null;
      if (!prefix || url.startsWith('/api/') || url.startsWith(`${prefix}/`)) return url;
      return `${prefix}${url}`;
    },
  });

  // JSON has no bigint. Money and sequence numbers cross the wire as strings (docs/api.md).
  app.setReplySerializer((payload) =>
    JSON.stringify(payload, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    ),
  );

  await app.register(fastifyCookie);
  await app.register(fastifyRateLimit, { global: false });

  app.decorateRequest('auth', null);

  app.addHook('onSend', async (_request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('X-Frame-Options', 'DENY');
  });

  // Cookie auth + JSON-only writes: a cross-site form cannot send application/json without a CORS
  // preflight, which this API never grants. Together with sameSite=strict this closes CSRF.
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/')) return;
    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const hasBody = Number(request.headers['content-length'] ?? 0) > 0;
    if (isWrite && hasBody && !request.headers['content-type']?.startsWith('application/json')) {
      return reply
        .code(415)
        .send({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Send JSON' } });
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (isDomainError(error)) return reply.code(statusFor(error)).send(errorBody(error));
    // A path id that is not a UUID (e.g. GET /products/prices): nothing has that id.
    if (isMalformedId(error)) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Nothing has that id' } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429) {
      return reply
        .code(429)
        .send({ error: { code: 'RATE_LIMITED', message: 'Too many attempts, wait a minute' } });
    }
    if (status && status >= 400 && status < 500) {
      return reply
        .code(status)
        .send({ error: { code: 'BAD_REQUEST', message: (error as Error).message } });
    }
    request.log.error(error);
    return reply
      .code(500)
      .send({ error: { code: 'INTERNAL', message: 'Unexpected server error' } });
  });

  // Which build of the warehouse app is served: its entry script, whose name changes with its
  // content. A page left open compares it with its own, and offers to reload.
  const index = options.staticDir ? join(options.staticDir, 'index.html') : null;
  const release =
    index && existsSync(index)
      ? (/<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(readFileSync(index, 'utf8'))?.[1] ?? null)
      : null;

  app.get('/api/v1/mode', () => ({
    data: {
      practice: options.practice ?? false,
      photos: options.services.photos.enabled,
      careersUrl: options.careersUrl ?? '/jobs/',
      storeUrl: options.storeUrl ?? '/shop/',
      release,
    },
  }));

  // The host's health check (Railway): a release goes live only once it can reach the database.
  app.get('/api/v1/health', async (request, reply) => {
    try {
      await options.checkHealth?.();
      return { data: { ok: true } };
    } catch (error) {
      request.log.warn({ err: error }, 'health check failed');
      return reply
        .code(503)
        .send({ error: { code: 'UNAVAILABLE', message: 'Database unreachable' } });
    }
  });

  await app.register(
    async (api) => {
      await registerRoutes(api, {
        services: options.services,
        sessionCookie: SESSION_COOKIE,
        secureCookies: options.secureCookies,
      });
    },
    { prefix: '/api/v1' },
  );

  if (options.staticDir && existsSync(options.staticDir)) {
    // Built files carry a content hash in their name, so they never change: the browser keeps
    // them for a year and does not ask again. The page itself is always checked, for releases.
    app.addHook('onSend', async (request, reply) => {
      if (request.url.startsWith('/api/')) return;
      const html = String(reply.getHeader('content-type') ?? '').startsWith('text/html');
      reply.header(
        'cache-control',
        request.url.includes('/assets/') && !html
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      );
    });
    await app.register(fastifyStatic, { root: options.staticDir, cacheControl: false });
    const careersDir =
      options.careersDir && existsSync(join(options.careersDir, 'index.html'))
        ? options.careersDir
        : null;
    const sendCareersPage = careersDir
      ? registerCareersPages(app, options.services.hiring, {
          dir: careersDir,
          hosts: careersHosts,
          url: options.careersUrl,
        })
      : null;
    if (careersDir) {
      // The shell is never served as a file: its head is written per address (careers-pages.ts).
      await app.register(fastifyStatic, {
        root: careersDir,
        prefix: '/jobs/',
        decorateReply: false,
        cacheControl: false,
        index: false,
        allowedPath: (path) => !path.endsWith('index.html'),
      });
    }
    const storeDir =
      options.storeDir && existsSync(join(options.storeDir, 'index.html'))
        ? options.storeDir
        : null;
    const sendStorePage = storeDir
      ? registerStorePages(app, options.services.store, {
          dir: storeDir,
          hosts: storeHosts,
          url: options.storeUrl,
        })
      : null;
    if (storeDir) {
      // The shell is never served as a file: its head is written per address (store-pages.ts).
      await app.register(fastifyStatic, {
        root: storeDir,
        prefix: '/shop/',
        decorateReply: false,
        cacheControl: false,
        index: false,
        allowedPath: (path) => !path.endsWith('index.html'),
      });
    }
    // Client-side routes: any non-API GET falls back to its SPA's shell.
    app.setNotFoundHandler(async (request, reply) => {
      if (request.method === 'GET' && sendCareersPage && /^\/jobs(\/|$|\?)/.test(request.url))
        return sendCareersPage(request, reply);
      if (request.method === 'GET' && sendStorePage && /^\/shop(\/|$|\?)/.test(request.url))
        return sendStorePage(request, reply);
      if (request.method === 'GET' && !request.url.startsWith('/api/'))
        return reply.sendFile('index.html');
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    });
  }

  return app;
}

/** The actor for this request, or 401. */
export function actorOf(request: FastifyRequest): Authenticated['actor'] {
  if (!request.auth) throw new Error('route is missing the authenticate preHandler');
  return request.auth.actor;
}

export class IdempotencyKeyRequiredError extends DomainError {
  constructor() {
    super('IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header (8–100 characters)');
  }
}

/** Direct stock writes carry the client's Idempotency-Key, so a retry never acts twice. */
export function writeContextOf(request: FastifyRequest): WriteContext {
  const key = request.headers['idempotency-key'];
  if (typeof key !== 'string' || key.length < 8 || key.length > 100) {
    throw new IdempotencyKeyRequiredError();
  }
  return { ...actorOf(request), idempotencyKey: key };
}

/**
 * Postgres refused to read a value as a UUID: Prisma's P2023, or 22P02 inside a raw query, or —
 * through the Neon driver adapter — an unknown request error carrying the same Postgres code.
 */
function isMalformedId(error: unknown): boolean {
  const e = error as {
    code?: string;
    message?: string;
    meta?: { code?: string; message?: string };
  };
  if (e.code === 'P2023') return true;
  if (e.code === 'P2010' && (e.meta?.code === '22P02' || /uuid/i.test(e.meta?.message ?? ''))) {
    return true;
  }
  return /22P02/.test(e.message ?? '') && /type uuid/i.test(e.message ?? '');
}
