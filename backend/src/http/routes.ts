import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Services } from '../services.js';
import { actorOf, writeContextOf } from './server.js';

interface RouteDeps {
  services: Services;
  sessionCookie: string;
  secureCookies: boolean;
}

type Params<T> = FastifyRequest<{ Params: T }>;

/**
 * /api/v1 — the Phase 2 thin slice (docs/api.md → Planned endpoints).
 * Handlers stay thin: authenticate, pass input to a service (which validates and authorises),
 * return its result. No business rule lives here. Bodies are passed on `as never` because every
 * service parses its own input with Zod — the service, not the route, is the validation boundary.
 */
export async function registerRoutes(api: FastifyInstance, deps: RouteDeps) {
  const { services: s } = deps;

  const authenticate = async (request: FastifyRequest) => {
    request.auth = await s.auth.authenticate(request.cookies[deps.sessionCookie]);
  };

  // ── Auth ───────────────────────────────────────────────────────────────────────────────────
  api.post(
    '/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { token, expiresAt, user } = await s.auth.login(request.body as never, {
        ip: request.ip,
        userAgent: request.headers['user-agent'],
      });
      void reply.setCookie(deps.sessionCookie, token, {
        path: '/',
        httpOnly: true,
        secure: deps.secureCookies,
        sameSite: 'strict',
        expires: expiresAt,
      });
      return { data: user };
    },
  );

  api.post('/auth/logout', async (request, reply) => {
    await s.auth.logout(request.cookies[deps.sessionCookie]);
    void reply.clearCookie(deps.sessionCookie, { path: '/' });
    return { data: { ok: true } };
  });

  // ── Careers page for كشخة (ADR-023): public, no account ──────────────────────────────────
  api.get('/careers/jobs', async () => ({ data: await s.hiring.openJobs() }));

  // By id, or by the job's own address (/careers/jobs/model).
  api.get('/careers/jobs/:id', async (request: Params<{ id: string }>) => ({
    data: await s.hiring.openJob(request.params.id),
  }));

  // The CV and the job's photos ride along as base64 in JSON, like product photos: a CV of 4 MB
  // and up to 20 photos the browser has shrunk. Few per person: nobody applies ten times in ten
  // minutes.
  api.post(
    '/careers/jobs/:id/apply',
    { bodyLimit: 30_000_000, config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } },
    async (request: Params<{ id: string }>) => ({
      data: await s.hiring.apply(request.params.id, request.body, { ip: request.ip }),
    }),
  );

  // ── كشخة's online store (ADR-024): public, no account ──────────────────────────────────
  // Rate-limited per address: the pages read a lot, and nobody browses 120 pages a minute.
  const storeLimit = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };

  api.get('/store/catalogue', storeLimit, async () => ({ data: await s.store.catalogue() }));

  api.get('/store/products/:slug', storeLimit, async (request: Params<{ slug: string }>) => ({
    data: await s.store.product(request.params.slug),
  }));

  // <img src="/api/v1/store/photos/:id?size=thumb">: only photos of products the store shows,
  // sent on to a signed link of the private bucket (valid for the rest of the hour and more).
  api.get(
    '/store/photos/:id',
    { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } },
    async (
      request: FastifyRequest<{ Params: { id: string }; Querystring: { size?: string } }>,
      reply,
    ) => {
      const size = request.query.size === 'thumb' ? 'thumb' : 'full';
      const url = await s.store.photoUrl(request.params.id, size);
      if (!url) {
        return reply
          .code(404)
          .send({ error: { code: 'PHOTO_NOT_FOUND', message: 'No such photo' } });
      }
      return reply.header('cache-control', 'public, max-age=300').redirect(url, 302);
    },
  );

  api.get('/store/info', storeLimit, async () => ({ data: await s.store.info() }));

  // The cart, priced now. POST so a long cart never hits a URL length limit.
  api.post('/store/cart', storeLimit, async (request) => ({
    data: await s.store.cart(request.body),
  }));

  // Placing an order: a few per address. The same order sent twice returns the first.
  api.post(
    '/store/orders',
    { config: { rateLimit: { max: 6, timeWindow: '10 minutes' } } },
    async (request, reply) =>
      reply.code(201).send({ data: await s.orders.place(request.body as never) }),
  );

  // The order's page, by its secret link.
  api.get('/store/orders/:token', storeLimit, async (request: Params<{ token: string }>) => ({
    data: await s.orders.order(request.params.token),
  }));

  // «تتبّع طلبك»: number + phone. Slow on purpose: guessing pairs is no use.
  api.post(
    '/store/orders/track',
    { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (request) => ({ data: await s.orders.track(request.body) }),
  );

  // Everything below requires a session.
  await api.register((priv, _options, done) => {
    priv.addHook('preHandler', authenticate);

    priv.get('/auth/me', (request, reply) => reply.send({ data: request.auth!.user }));

    priv.post('/auth/change-password', async (request) => {
      await s.auth.changeOwnPassword(
        request.body as never,
        actorOf(request),
        request.cookies[deps.sessionCookie] ?? '',
      );
      return { data: { ok: true } };
    });

    // ── Accounts (owner only; the service checks admin.users.write) ─────────────────────────
    priv.get('/users', async (request) => ({ data: await s.auth.listUsers(actorOf(request)) }));

    priv.post('/users', async (request) => ({
      data: await s.auth.adminCreateUser(request.body as never, actorOf(request)),
    }));

    priv.patch('/users/:id', async (request: Params<{ id: string }>) => ({
      data: await s.auth.updateUser(request.params.id, request.body as never, actorOf(request)),
    }));

    priv.post('/users/:id/reset-password', async (request: Params<{ id: string }>) => ({
      data: await s.auth.resetPassword(request.params.id, actorOf(request)),
    }));

    // ── Locations & catalogue ────────────────────────────────────────────────────────────────
    priv.get('/locations', async (request) => ({
      data: await s.locations.listLocations(actorOf(request)),
    }));

    priv.patch('/locations/:id', async (request: Params<{ id: string }>) => ({
      data: await s.locations.updateLocation(
        request.params.id,
        request.body as never,
        actorOf(request),
      ),
    }));

    // ── Exchange rates (ADR-012) ─────────────────────────────────────────────────────────────
    priv.get('/rates', async () => ({ data: await s.rates.listRates() }));

    priv.get('/rates/history', async (request) => ({
      data: await s.rates.rateHistory(actorOf(request)),
    }));

    priv.put('/rates', async (request) => ({
      data: await s.rates.setRate(request.body as never, actorOf(request)),
    }));

    // ── The store's prices and price labels (ADR-028) ────────────────────────────────────────
    priv.get('/rates/shop', async () => ({ data: await s.rates.shopRate() }));
    priv.put('/rates/shop', async (request) => ({
      data: await s.rates.setShopRate(request.body, actorOf(request)),
    }));
    // ?locationId=: every size in stock there: its pound price, and whether it needs a label.
    priv.get('/pricing', async (request) => ({
      data: await s.pricing.list(request.query, actorOf(request)),
    }));
    // ?locationId=&rate=: how many prices a new shop rate would change.
    priv.get('/pricing/rate-preview', async (request) => ({
      data: await s.pricing.ratePreview(request.query, actorOf(request)),
    }));
    // { locationId, labels: [{ variantId, price }] }: these were printed.
    priv.post('/pricing/labels', async (request) => ({
      data: await s.pricing.markPrinted(request.body, actorOf(request)),
    }));

    // ── Categories → products → sizes (ADR-011) ─────────────────────────────────────────────
    priv.get('/categories', async (request) => ({
      data: await s.catalogue.listCategories(actorOf(request)),
    }));

    priv.post('/categories', async (request) => ({
      data: await s.catalogue.createCategory(request.body as never, actorOf(request)),
    }));

    priv.patch('/categories/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.updateCategory(
        request.params.id,
        request.body as never,
        actorOf(request),
      ),
    }));

    priv.delete('/categories/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.deleteCategory(request.params.id, actorOf(request)),
    }));

    // One option type of a category becomes its sub-categories: { groupId, dryRun? }.
    priv.post('/categories/:id/split', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.splitCategory(
        request.params.id,
        request.body as never,
        actorOf(request),
      ),
    }));

    // Every chosen design × size of a category: { selections, prices? }.
    priv.post('/categories/:id/products/generate', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.generateProducts(
        { ...(request.body as object), categoryId: request.params.id } as never,
        actorOf(request),
      ),
    }));

    priv.get(
      '/products',
      async (request: FastifyRequest<{ Querystring: { categoryId?: string } }>) => ({
        data: await s.catalogue.listProducts(
          { categoryId: request.query.categoryId },
          actorOf(request),
        ),
      }),
    );

    // One product or a filtered list at once: { productIds, retailSyp?, retailLyd?, wholesale? }.
    priv.post('/products/prices', async (request) => ({
      data: await s.catalogue.setProductPrices(request.body as never, actorOf(request)),
    }));

    priv.get('/products/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.getProduct(request.params.id, actorOf(request)),
    }));

    priv.patch('/products/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.setProductActive(
        request.params.id,
        request.body as never,
        actorOf(request),
      ),
    }));

    priv.delete('/products/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.deleteProduct(request.params.id, actorOf(request)),
    }));

    // A size's own price, overriding its product's: { variantIds, retailSyp?, retailLyd?, wholesale? }.
    priv.post('/variants/prices', async (request) => ({
      data: await s.catalogue.setPrices(request.body as never, actorOf(request)),
    }));

    priv.patch('/variants/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.setVariantActive(
        request.params.id,
        request.body as never,
        actorOf(request),
      ),
    }));

    priv.delete('/variants/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.deleteVariant(request.params.id, actorOf(request)),
    }));

    // ── Product photos (ADR-010) ─────────────────────────────────────────────────────────────
    // Files already sent from a folder (ADR-033): [{ productId, sourceName }].
    priv.get('/products/photo-files', async (request) => ({
      data: await s.photos.sentFiles(actorOf(request)),
    }));

    priv.get('/products/:id/photos', async (request: Params<{ id: string }>) => ({
      data: await s.photos.listPhotos(request.params.id, actorOf(request)),
    }));

    // A full image (≤ 3 MB) and its thumbnail, base64 in JSON: larger than the 1 MB default.
    priv.post(
      '/products/:id/photos',
      { bodyLimit: 5_000_000 },
      async (request: Params<{ id: string }>) => ({
        data: await s.photos.uploadPhoto(
          { ...(request.body as object), productId: request.params.id } as never,
          actorOf(request),
        ),
      }),
    );

    priv.patch('/photos/:id', async (request: Params<{ id: string }>) => ({
      data: await s.photos.updatePhoto(request.params.id, request.body as never, actorOf(request)),
    }));

    priv.delete('/photos/:id', async (request: Params<{ id: string }>) => ({
      data: await s.photos.deletePhoto(request.params.id, actorOf(request)),
    }));

    // <img src="/api/v1/photos/:id?size=thumb">: checks the session, then sends the browser to a
    // short-lived signed S3 link. The bucket itself is private.
    priv.get(
      '/photos/:id',
      async (
        request: FastifyRequest<{ Params: { id: string }; Querystring: { size?: string } }>,
        reply,
      ) => {
        const size = request.query.size === 'thumb' ? 'thumb' : 'full';
        const url = await s.photos.photoUrl(request.params.id, size, actorOf(request));
        return reply.header('cache-control', 'private, max-age=300').redirect(url, 302);
      },
    );

    // What the online store shows of a product (ADR-024).
    priv.get('/products/:id/store', async (request: Params<{ id: string }>) => ({
      data: await s.store.getListing(request.params.id, actorOf(request)),
    }));

    priv.put('/products/:id/store', async (request: Params<{ id: string }>) => ({
      data: await s.store.setListing(request.params.id, request.body as never, actorOf(request)),
    }));

    // Option types (القصة، الزر، …) and their values.
    priv.get('/option-groups', async (request) => ({
      data: await s.catalogue.listOptionGroups(actorOf(request)),
    }));

    priv.post('/option-groups', async (request) => ({
      data: await s.catalogue.createOptionGroup(request.body as never, actorOf(request)),
    }));

    priv.patch('/option-groups/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.updateOptionGroup(
        request.params.id,
        request.body as never,
        actorOf(request),
      ),
    }));

    priv.post('/option-groups/:id/values', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.addOptionValue(
        { ...(request.body as object), groupId: request.params.id } as never,
        actorOf(request),
      ),
    }));

    priv.patch('/option-values/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.updateOptionValue(
        request.params.id,
        request.body as never,
        actorOf(request),
      ),
    }));

    // Only while unused; a type must first leave every category.
    priv.delete('/option-groups/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.deleteOptionGroup(request.params.id, actorOf(request)),
    }));

    priv.delete('/option-values/:id', async (request: Params<{ id: string }>) => ({
      data: await s.catalogue.deleteOptionValue(request.params.id, actorOf(request)),
    }));

    priv.get(
      '/variants',
      async (
        request: FastifyRequest<{
          Querystring: { q?: string; productId?: string; categoryId?: string; limit?: string };
        }>,
      ) => {
        const { q, productId, categoryId, limit } = request.query;
        return {
          data: await s.catalogue.searchVariants(
            { q, productId, categoryId, limit: limit ? Number(limit) : undefined },
            actorOf(request),
          ),
        };
      },
    );

    priv.get('/barcodes/:code', async (request: Params<{ code: string }>) => ({
      data: await s.inventory.resolveBarcode(request.params.code, actorOf(request)),
    }));

    // ── Inventory reads ──────────────────────────────────────────────────────────────────────
    // Shelves (ADR-025): each location's fixed list, and which shelf each product is on.
    priv.get('/inventory/shelves', async (request) => ({
      data: await s.shelves.listShelves(request.query, actorOf(request)),
    }));
    // { locationId, aisles, cabinets, shelves, slots? }: numbers them A-1-1…
    priv.post('/inventory/shelves/generate', async (request) => ({
      data: await s.shelves.generateShelves(request.body, actorOf(request)),
    }));
    priv.post('/inventory/shelves', async (request) => ({
      data: await s.shelves.addShelf(request.body, actorOf(request)),
    }));
    priv.patch('/inventory/shelves/:id', async (request: Params<{ id: string }>) => ({
      data: await s.shelves.updateShelf(request.params.id, request.body, actorOf(request)),
    }));
    priv.get('/inventory/placements', async (request) => ({
      data: await s.shelves.listPlacements(request.query, actorOf(request)),
    }));
    // { locationId, productIds, shelfId | null }: null takes them off their shelf.
    priv.put('/inventory/placements', async (request) => ({
      data: await s.shelves.place(request.body, actorOf(request)),
    }));

    // «قطعة مش موجودة بالسيستم» (ADR-034): told at the till, answered by whoever keeps the stock.
    priv.get('/inventory/missing-pieces', async (request) => ({
      data: await s.missingPieces.list(request.query, actorOf(request)),
    }));
    priv.post('/inventory/missing-pieces', async (request) => ({
      data: await s.missingPieces.report(request.body, actorOf(request)),
    }));
    priv.post(
      '/inventory/missing-pieces/:id/answer',
      async (request: FastifyRequest<{ Params: { id: string } }>) => ({
        data: await s.missingPieces.answer(request.params.id, request.body, actorOf(request)),
      }),
    );

    priv.get(
      '/inventory/balances',
      async (
        request: FastifyRequest<{ Querystring: { locationId?: string; inStockOnly?: string } }>,
      ) => ({
        data: await s.inventory.listBalances(
          {
            locationId: request.query.locationId as string,
            inStockOnly: request.query.inStockOnly === 'true',
            // A whole warehouse: the balances page and picking without scanning filter it here.
            limit: 5000,
          },
          actorOf(request),
        ),
      }),
    );

    priv.get(
      '/inventory/movements',
      async (
        request: FastifyRequest<{
          Querystring: {
            variantId?: string;
            locationId?: string;
            beforeSeq?: string;
            limit?: string;
          };
        }>,
      ) => {
        const { variantId, locationId, beforeSeq, limit } = request.query;
        const rows = await s.inventory.getMovementHistory(
          {
            variantId,
            locationId,
            beforeSeq: beforeSeq && /^\d+$/.test(beforeSeq) ? BigInt(beforeSeq) : undefined,
            // 1–200 (default 50); older pages through beforeSeq.
            ...(limit && /^\d+$/.test(limit) ? { limit: Number(limit) } : {}),
          },
          actorOf(request),
        );
        const names = await s.auth.displayNames(rows.map((r) => r.movement.createdById));
        return {
          data: rows.map((r) => ({ ...r, createdByName: names[r.movement.createdById] ?? null })),
        };
      },
    );

    priv.get('/inventory/summary', async (request) => ({
      data: await s.inventory.stockSummary(actorOf(request)),
    }));

    // Corrections that are not counts (counts go through a stocktake). Requires Idempotency-Key.
    // A manual adjustment (developer report F-03): small take-aways apply at once, the rest
    // wait for a second person. Answers { status: APPLIED | PENDING, movements, requestId }.
    priv.post('/inventory/adjustments', async (request) => ({
      data: await s.inventory.requestAdjustment(request.body as never, writeContextOf(request)),
    }));

    // «بدّل الكود» (ADR-032): { fromVariantId, toVariantId, locationId, quantity, note? }.
    priv.post('/inventory/recode', async (request) => ({
      data: await s.inventory.recodeStock(request.body as never, writeContextOf(request)),
    }));

    // ── «تعديل الكلفة» (ADR-029) ─────────────────────────────────────────────────────────────
    // { batchId, reason, locationIds, items: [{ productId | variantId, unitCost }] }. Requires
    // Idempotency-Key. A long list comes in several calls with one batchId.
    priv.post('/inventory/costs', async (request) => ({
      data: await s.costs.adjustCosts(request.body, writeContextOf(request)),
    }));
    priv.get('/inventory/costs/log', async (request) => {
      const rows = await s.costs.costLog(actorOf(request));
      const names = await s.auth.displayNames(rows.map((r) => r.createdById));
      return { data: rows.map((r) => ({ ...r, createdByName: names[r.createdById] ?? null })) };
    });
    priv.get('/inventory/costs/log/:id', async (request: Params<{ id: string }>) => ({
      data: await s.costs.costLogLines(request.params.id, actorOf(request)),
    }));

    // ── Shipments between branches (F-04): a transfer to the other branch is sent to the road;
    // the receiving end opens a scan of what arrived and confirms it like any session.
    priv.get(
      '/shipments',
      async (request: FastifyRequest<{ Querystring: { status?: string } }>) => ({
        data: await s.shipments.listShipments(request.query, actorOf(request)),
      }),
    );

    priv.get('/shipments/:id', async (request: Params<{ id: string }>) => ({
      data: await s.shipments.getShipment(request.params.id, actorOf(request)),
    }));

    priv.post('/shipments/:id/receive', async (request: Params<{ id: string }>) => ({
      data: await s.shipments.openReceipt(request.params.id, actorOf(request)),
    }));

    // ── Gifts (developer report F-06): only the owner gives them ──────────────────────────────
    priv.get('/gift-recipients', async (request) => ({
      data: await s.gifts.listRecipients(actorOf(request)),
    }));

    priv.get('/gifts', async (request) => ({
      data: await s.gifts.listGifts(request.query, actorOf(request)),
    }));

    priv.get('/gifts/:id', async (request: Params<{ id: string }>) => ({
      data: await s.gifts.getGift(request.params.id, actorOf(request)),
    }));

    // Confirms a GIFT scan session: { recipientId | recipient: { name, kind, phone? }, occasion,
    // reference? }. The plain session commit refuses a gift (GIFT_NEEDS_RECIPIENT).
    priv.post('/gifts/:id', async (request: Params<{ id: string }>) => ({
      data: await s.gifts.confirmGift(request.params.id, request.body, actorOf(request)),
    }));

    // ADR-043: { variantId, toVariantId, locationId, quantity?, reason, damaged? }. Requires
    // Idempotency-Key.
    priv.post('/gifts/:id/swap', async (request: Params<{ id: string }>) => ({
      data: await s.gifts.swapGift(request.params.id, request.body, writeContextOf(request)),
    }));

    // The delivery receipt, base64 in JSON like product photos.
    priv.post(
      '/gifts/:id/photo',
      { bodyLimit: 5_000_000 },
      async (request: Params<{ id: string }>) => ({
        data: await s.gifts.uploadPhoto(request.params.id, request.body, actorOf(request)),
      }),
    );

    priv.get(
      '/gifts/:id/photo',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply) => {
        const url = await s.gifts.photoUrl(request.params.id, actorOf(request));
        return reply.header('cache-control', 'private, max-age=300').redirect(url, 302);
      },
    );

    // ── The online store's settings and orders (ADR-024) ────────────────────────────────────
    priv.get('/store/settings', async (request) => ({
      data: await s.store.getSettings(actorOf(request)),
    }));

    priv.put('/store/settings', async (request) => ({
      data: await s.store.setSettings(request.body as never, actorOf(request)),
    }));

    priv.get('/orders', async (request) => ({
      data: await s.orders.list(request.query, actorOf(request)),
    }));

    priv.get('/orders/new-count', async (request) => ({
      data: await s.orders.newCount(actorOf(request)),
    }));

    priv.get('/orders/:id', async (request: Params<{ id: string }>) => ({
      data: await s.orders.get(request.params.id, actorOf(request)),
    }));

    for (const action of ['confirm', 'dispatch', 'deliver', 'cancel'] as const) {
      priv.post(`/orders/:id/${action}`, async (request: Params<{ id: string }>) => ({
        data: await s.orders[action](request.params.id, request.body ?? {}, actorOf(request)),
      }));
    }

    // ── Hiring (ADR-023): hiring.manage ──────────────────────────────────────────────────────
    priv.get('/hiring/jobs', async (request) => ({
      data: await s.hiring.listJobs(actorOf(request)),
    }));

    priv.post('/hiring/jobs', async (request) => ({
      data: await s.hiring.createJob(request.body, actorOf(request)),
    }));

    priv.get('/hiring/jobs/:id', async (request: Params<{ id: string }>) => ({
      data: await s.hiring.getJob(request.params.id, actorOf(request)),
    }));

    priv.patch('/hiring/jobs/:id', async (request: Params<{ id: string }>) => ({
      data: await s.hiring.updateJob(request.params.id, request.body, actorOf(request)),
    }));

    // { status: DRAFT | OPEN | CLOSED }: OPEN publishes it to the careers page.
    priv.post('/hiring/jobs/:id/status', async (request: Params<{ id: string }>) => ({
      data: await s.hiring.setJobStatus(request.params.id, request.body, actorOf(request)),
    }));

    priv.get('/hiring/applications', async (request) => ({
      data: await s.hiring.listApplications(request.query, actorOf(request)),
    }));

    priv.get('/hiring/new-count', async (request) => ({
      data: { count: await s.hiring.newCount(actorOf(request)) },
    }));

    priv.get('/hiring/applications/:id', async (request: Params<{ id: string }>) => ({
      data: await s.hiring.getApplication(request.params.id, actorOf(request)),
    }));

    priv.patch('/hiring/applications/:id', async (request: Params<{ id: string }>) => ({
      data: await s.hiring.updateApplication(request.params.id, request.body, actorOf(request)),
    }));

    priv.get(
      '/hiring/applications/:id/cv',
      async (request: FastifyRequest<{ Params: { id: string } }>, reply) => {
        const url = await s.hiring.cvUrl(request.params.id, actorOf(request));
        return reply.header('cache-control', 'private, no-store').redirect(url, 302);
      },
    );

    priv.get(
      '/hiring/applications/:id/photos/:photoId',
      async (request: FastifyRequest<{ Params: { id: string; photoId: string } }>, reply) => {
        const url = await s.hiring.photoUrl(
          request.params.id,
          request.params.photoId,
          actorOf(request),
        );
        return reply.header('cache-control', 'private, no-store').redirect(url, 302);
      },
    );

    // «تراجع» (owner): undo a manual adjustment or damage write-off. Requires Idempotency-Key.
    priv.post('/inventory/movements/:id/undo', async (request: Params<{ id: string }>) => ({
      data: await s.inventory.undoMovement(
        request.params.id,
        request.body,
        writeContextOf(request),
      ),
    }));

    priv.get(
      '/inventory/adjustment-requests',
      async (request: FastifyRequest<{ Querystring: { status?: string } }>) => ({
        data: await s.inventory.listAdjustmentRequests(request.query, actorOf(request)),
      }),
    );

    priv.post(
      '/inventory/adjustment-requests/:id/approve',
      async (request: Params<{ id: string }>) => ({
        data: await s.inventory.approveAdjustment(
          request.params.id,
          request.body,
          writeContextOf(request),
        ),
      }),
    );

    priv.post(
      '/inventory/adjustment-requests/:id/reject',
      async (request: Params<{ id: string }>) => ({
        data: await s.inventory.rejectAdjustment(
          request.params.id,
          request.body,
          writeContextOf(request),
        ),
      }),
    );

    // ── Scan sessions ────────────────────────────────────────────────────────────────────────
    priv.get(
      '/scan-sessions',
      async (request: FastifyRequest<{ Querystring: { locationId?: string } }>) => ({
        data: await s.scanSessions.listOpenSessions(
          { locationId: request.query.locationId },
          actorOf(request),
        ),
      }),
    );

    priv.post('/scan-sessions', async (request) => ({
      data: await s.scanSessions.openSession(request.body as never, actorOf(request)),
    }));

    // The last confirmed receipts: which one to print labels for.
    priv.get('/scan-sessions/receipts', async (request) => ({
      data: await s.scanSessions.listRecentReceipts(actorOf(request)),
    }));

    priv.get('/scan-sessions/:id', async (request: Params<{ id: string }>) => ({
      data: await s.scanSessions.getSession({ sessionId: request.params.id }, actorOf(request)),
    }));

    priv.post('/scan-sessions/:id/scans', async (request: Params<{ id: string }>) => ({
      data: await s.scanSessions.scan(
        { ...(request.body as object), sessionId: request.params.id } as never,
        actorOf(request),
      ),
    }));

    // Quantity override and/or cost for one line.
    priv.patch(
      '/scan-sessions/:id/lines/:variantId',
      async (request: Params<{ id: string; variantId: string }>) => {
        const body = (request.body ?? {}) as { quantity?: unknown; unitCost?: unknown };
        const ref = { sessionId: request.params.id, variantId: request.params.variantId };
        let line;
        if (body.quantity !== undefined) {
          line = await s.scanSessions.setLineQuantity(
            { ...ref, quantity: body.quantity } as never,
            actorOf(request),
          );
        }
        if (body.unitCost !== undefined) {
          line = await s.scanSessions.setLineCost(
            { ...ref, unitCost: body.unitCost } as never,
            actorOf(request),
          );
        }
        return { data: line ?? null };
      },
    );

    priv.delete(
      '/scan-sessions/:id/lines/:variantId',
      async (request: Params<{ id: string; variantId: string }>) => {
        await s.scanSessions.removeLine(
          { sessionId: request.params.id, variantId: request.params.variantId },
          actorOf(request),
        );
        return { data: { ok: true } };
      },
    );

    priv.post('/scan-sessions/:id/commit', async (request: Params<{ id: string }>) => ({
      data: await s.scanSessions.commitSession({ sessionId: request.params.id }, actorOf(request)),
    }));

    priv.post('/scan-sessions/:id/cancel', async (request: Params<{ id: string }>) => {
      await s.scanSessions.cancelSession({ sessionId: request.params.id }, actorOf(request));
      return { data: { ok: true } };
    });

    // ── Stocktakes (docs/inventory.md → Stocktake) ───────────────────────────────────────────
    const st = s.stocktakes;
    type StParams = Params<{ id: string }>;

    priv.get(
      '/stocktakes',
      async (request: FastifyRequest<{ Querystring: { locationId?: string } }>) => ({
        data: await st.listStocktakes({ locationId: request.query.locationId }, actorOf(request)),
      }),
    );

    priv.post('/stocktakes', async (request) => ({
      data: await st.createStocktake(request.body as never, actorOf(request)),
    }));

    priv.get('/stocktakes/:id', async (request: StParams) => ({
      data: await st.getStocktake({ stocktakeId: request.params.id }, actorOf(request)),
    }));

    priv.post('/stocktakes/:id/start', async (request: StParams) => ({
      data: await st.startCounting({ stocktakeId: request.params.id }, actorOf(request)),
    }));

    priv.post('/stocktakes/:id/scans', async (request: StParams) => ({
      data: await st.scanCount(
        { ...(request.body as object), stocktakeId: request.params.id } as never,
        actorOf(request),
      ),
    }));

    priv.patch(
      '/stocktakes/:id/lines/:variantId',
      async (request: Params<{ id: string; variantId: string }>) => ({
        data: await st.setCount(
          {
            ...(request.body as object),
            stocktakeId: request.params.id,
            variantId: request.params.variantId,
          } as never,
          actorOf(request),
        ),
      }),
    );

    priv.post('/stocktakes/:id/review', async (request: StParams) => ({
      data: await st.submitForReview(
        { ...(request.body ?? {}), stocktakeId: request.params.id },
        actorOf(request),
      ),
    }));

    priv.post('/stocktakes/:id/apply', async (request: StParams) => ({
      data: await st.applyStocktake({ stocktakeId: request.params.id }, actorOf(request)),
    }));

    priv.post('/stocktakes/:id/cancel', async (request: StParams) => {
      await st.cancelStocktake({ stocktakeId: request.params.id }, actorOf(request));
      return { data: { ok: true } };
    });

    // ── Accounting (ADR-013). Posting requires Idempotency-Key. ─────────────────────────────
    const acc = s.accounting;
    type Query = FastifyRequest<{ Querystring: Record<string, string> }>;

    priv.get('/accounting/accounts', async (request) => ({
      data: await acc.listAccounts(actorOf(request)),
    }));

    priv.post('/accounting/accounts', async (request) => ({
      data: await acc.createAccount(request.body, actorOf(request)),
    }));

    priv.patch('/accounting/accounts/:id', async (request: Params<{ id: string }>) => ({
      data: await acc.updateAccount(request.params.id, request.body, actorOf(request)),
    }));

    priv.get(
      '/accounting/accounts/:id/statement',
      async (request: FastifyRequest<{ Params: { id: string }; Querystring: object }>) => ({
        data: await acc.statement(request.params.id, request.query, actorOf(request)),
      }),
    );

    priv.get('/accounting/boxes', async (request) => ({
      data: await acc.boxes(actorOf(request)),
    }));

    priv.get('/accounting/entries', async (request: Query) => ({
      data: await acc.entries(request.query, actorOf(request)),
    }));

    priv.post('/accounting/entries', async (request) => ({
      data: await acc.postVoucher(request.body as never, writeContextOf(request)),
    }));

    priv.get('/accounting/entries/:id', async (request: Params<{ id: string }>) => ({
      data: await acc.entry(request.params.id, actorOf(request)),
    }));

    priv.post('/accounting/entries/:id/reverse', async (request: Params<{ id: string }>) => ({
      data: await acc.reverseEntry(request.params.id, request.body, writeContextOf(request)),
    }));

    priv.get('/accounting/reports/trial-balance', async (request: Query) => ({
      data: await acc.trialBalance(request.query, actorOf(request)),
    }));

    priv.get('/accounting/reports/income', async (request: Query) => ({
      data: await acc.incomeStatement(request.query, actorOf(request)),
    }));

    priv.get('/accounting/reports/balance-sheet', async (request: Query) => ({
      data: await acc.balanceSheet(request.query, actorOf(request)),
    }));

    priv.get('/accounting/check', async (request) => ({
      data: await acc.checkBooks(actorOf(request)),
    }));

    priv.get('/accounting/periods', async (request) => ({
      data: await acc.closingStatus(actorOf(request)),
    }));

    priv.post('/accounting/periods/close', async (request) => ({
      data: await acc.closeMonth(request.body, actorOf(request)),
    }));

    // ── What needs the owner (ADR-046) ──────────────────────────────────────────────────────
    priv.get('/alerts', async (request) => ({ data: await s.alerts.list(actorOf(request)) }));
    // { key }: for good, or for a week, as its `hide` says.
    priv.post('/alerts/dismiss', async (request) => ({
      data: await s.alerts.dismiss(request.body, actorOf(request)),
    }));

    // ── Point of sale (ADR-014). Sales and refunds require Idempotency-Key. ─────────────────
    const pos = s.retail;
    type Id = FastifyRequest<{ Params: { id: string } }>;

    priv.get('/retail/shifts/current', async (request: Query) => ({
      data: await pos.currentShift(request.query.locationId ?? '', actorOf(request)),
    }));

    priv.get('/retail/shifts/last-count', async (request: Query) => ({
      data: await pos.lastCount(request.query.locationId ?? '', actorOf(request)),
    }));

    priv.get('/retail/shifts', async (request: Query) => ({
      data: await pos.listShifts(request.query, actorOf(request)),
    }));

    priv.post('/retail/shifts', async (request) => ({
      data: await pos.openShift(request.body, actorOf(request)),
    }));

    priv.get('/retail/shifts/:id', async (request: Id) => ({
      data: await pos.getShift(request.params.id, actorOf(request)),
    }));

    priv.post('/retail/shifts/:id/close', async (request: Id) => ({
      data: await pos.closeShift(request.params.id, request.body, actorOf(request)),
    }));

    // ADR-047: { kind, currency, amount, reason } out of the drawer. Requires Idempotency-Key.
    priv.post('/retail/shifts/:id/expense', async (request: Id) => ({
      data: await pos.drawerExpense(request.params.id, request.body, writeContextOf(request)),
    }));

    // ADR-045: { currency, amount, fee?, note? } out of the wallet, into the drawer. Requires
    // Idempotency-Key.
    priv.post('/retail/shifts/:id/withdraw-wallet', async (request: Id) => ({
      data: await pos.withdrawWallet(request.params.id, request.body, writeContextOf(request)),
    }));

    // ADR-034: a wrong count of a closed shift, or a wrong opening of an open one, put right.
    priv.post('/retail/shifts/:id/correct-count', async (request: Id) => ({
      data: await pos.correctCount(request.params.id, request.body, actorOf(request)),
    }));

    priv.post('/retail/shifts/:id/correct-opening', async (request: Id) => ({
      data: await pos.correctOpening(request.params.id, request.body, actorOf(request)),
    }));

    priv.get('/retail/today', async (request) => ({
      data: await pos.today(actorOf(request)),
    }));

    // ADR-036: the shop's Sham Cash wallet: read by the till, set by the owner.
    priv.get('/retail/wallet', async (request) => ({
      data: await pos.wallet(actorOf(request)),
    }));
    priv.put('/retail/wallet', async (request) => ({
      data: await pos.setWallet(request.body, actorOf(request)),
    }));

    priv.get('/retail/lookup', async (request: Query) => ({
      data: await pos.lookup(
        request.query.barcode ?? '',
        request.query.locationId ?? '',
        actorOf(request),
      ),
    }));

    priv.get('/retail/offline-pack', async (request: Query) => ({
      data: await pos.offlinePack(request.query.locationId ?? '', actorOf(request)),
    }));

    priv.get('/retail/sales', async (request: Query) => ({
      data: await pos.listSales(request.query, actorOf(request)),
    }));

    priv.post('/retail/sales', async (request) => ({
      data: await pos.sell(request.body as never, writeContextOf(request)),
    }));

    priv.get('/retail/sales/:id', async (request: Id) => ({
      data: await pos.getSale(request.params.id, actorOf(request)),
    }));

    // استبدال (ADR-032): { shiftId, lines, reason, items: [{ variantId, quantity }], paid }.
    priv.post('/retail/sales/:id/exchange', async (request: Id) => ({
      data: await s.retail.exchange(
        request.params.id,
        request.body as never,
        writeContextOf(request),
      ),
    }));

    // إلغاء (ADR-041): a sale made by mistake, whole; not a refund.
    priv.post('/retail/sales/:id/cancel', async (request: Id) => ({
      data: await pos.cancelSale(request.params.id, request.body, writeContextOf(request)),
    }));

    priv.post('/retail/sales/:id/refund', async (request: Id) => ({
      data: await pos.refund(request.params.id, request.body as never, writeContextOf(request)),
    }));

    // ── Membership and points (ADR-021) ───────────────────────────────────────────────────
    const loy = s.loyalty;

    priv.get('/loyalty/settings', async (request) => ({
      data: await loy.getSettings(actorOf(request)),
    }));

    priv.put('/loyalty/settings', async (request) => ({
      data: await loy.updateSettings(request.body, actorOf(request)),
    }));

    priv.get('/members', async (request: Query) => ({
      data: await loy.listMembers(request.query, actorOf(request)),
    }));

    priv.post('/members', async (request) => ({
      data: await loy.createMember(request.body, actorOf(request)),
    }));

    // A scanned or typed card: KSH-000127.
    priv.get(
      '/members/card/:code',
      async (request: FastifyRequest<{ Params: { code: string } }>) => ({
        data: await loy.findByCard(request.params.code, actorOf(request)),
      }),
    );

    priv.get('/members/:id', async (request: Id) => ({
      data: await loy.getMember(request.params.id, actorOf(request)),
    }));

    priv.patch('/members/:id', async (request: Id) => ({
      data: await loy.updateMember(request.params.id, request.body, actorOf(request)),
    }));

    priv.post('/members/:id/photo', { bodyLimit: 5_000_000 }, async (request: Id) => ({
      data: await loy.uploadPhoto(request.params.id, request.body, actorOf(request)),
    }));

    // The bytes, not a link to S3: the card is drawn on a canvas in the browser.
    priv.get('/members/:id/photo', async (request: Id, reply) => {
      const { body, type } = await loy.photo(request.params.id, actorOf(request));
      return reply
        .header('content-type', type)
        .header('cache-control', 'private, max-age=300')
        .send(body);
    });

    priv.post('/members/:id/points', async (request: Id) => ({
      data: await loy.adjustPoints(request.params.id, request.body, actorOf(request)),
    }));

    // ── Payroll (ADR-015). Advances, approving, paying and cancelling require Idempotency-Key.
    const pay = s.payroll;
    type LineId = FastifyRequest<{ Params: { id: string; lineId: string } }>;

    priv.get('/payroll/employees', async (request: Query) => ({
      data: await pay.listEmployees(request.query, actorOf(request)),
    }));

    priv.post('/payroll/employees', async (request) => ({
      data: await pay.createEmployee(request.body, actorOf(request)),
    }));

    priv.get('/payroll/employees/:id', async (request: Id) => ({
      data: await pay.getEmployee(request.params.id, actorOf(request)),
    }));

    priv.patch('/payroll/employees/:id', async (request: Id) => ({
      data: await pay.updateEmployee(request.params.id, request.body, actorOf(request)),
    }));

    priv.post('/payroll/employees/:id/advances', async (request: Id) => ({
      data: await pay.giveAdvance(request.params.id, request.body, writeContextOf(request)),
    }));

    priv.post('/payroll/employees/:id/repayments', async (request: Id) => ({
      data: await pay.repayAdvance(request.params.id, request.body, writeContextOf(request)),
    }));

    priv.get('/payroll/summary', async (request) => ({
      data: await pay.summary(actorOf(request)),
    }));

    priv.get('/payroll/runs', async (request) => ({
      data: await pay.listRuns(actorOf(request)),
    }));

    priv.post('/payroll/runs', async (request) => ({
      data: await pay.createRun(request.body, actorOf(request)),
    }));

    priv.get('/payroll/runs/:id', async (request: Id) => ({
      data: await pay.getRun(request.params.id, actorOf(request)),
    }));

    priv.patch('/payroll/runs/:id/lines/:lineId', async (request: LineId) => ({
      data: await pay.updateLine(
        request.params.id,
        request.params.lineId,
        request.body,
        actorOf(request),
      ),
    }));

    priv.delete('/payroll/runs/:id/lines/:lineId', async (request: LineId) => ({
      data: await pay.removeLine(request.params.id, request.params.lineId, actorOf(request)),
    }));

    priv.post('/payroll/runs/:id/approve', async (request: Id) => ({
      data: await pay.approveRun(request.params.id, writeContextOf(request)),
    }));

    priv.post('/payroll/runs/:id/pay', async (request: Id) => ({
      data: await pay.payRun(request.params.id, request.body, writeContextOf(request)),
    }));

    priv.post('/payroll/runs/:id/cancel', async (request: Id) => ({
      data: await pay.cancelRun(request.params.id, writeContextOf(request)),
    }));

    // ── Suppliers and customers (ADR-016). Money moves require Idempotency-Key. ─────────────
    const par = s.parties;

    priv.get('/parties', async (request: Query) => ({
      data: await par.listParties(request.query, actorOf(request)),
    }));

    priv.post('/parties', async (request) => ({
      data: await par.createParty(request.body, actorOf(request)),
    }));

    priv.get('/parties/summary', async (request) => ({
      data: await par.summary(actorOf(request)),
    }));

    priv.post('/parties/unassigned', async (request) => ({
      data: await par.settleUnassigned(request.body, writeContextOf(request)),
    }));

    // Confirming a receipt or goods out with its terms, instead of the plain commit.
    priv.post('/parties/receipts/:id', async (request: Id) => ({
      data: await par.commitReceipt(request.params.id, request.body, actorOf(request)),
    }));

    // تصحيح الاستلام (developer report F-02): { changes: [{ variantId, quantity, toVariantId? }], reason }.
    priv.post('/parties/receipts/:id/correct', async (request: Id) => ({
      data: await par.correctReceipt(request.params.id, request.body, writeContextOf(request)),
    }));

    priv.post('/parties/goods-out/:id', async (request: Id) => ({
      data: await par.commitGoodsOut(request.params.id, request.body, actorOf(request)),
    }));

    // Receipts with no supplier (or counted as opening stock) that a supplier can claim.
    priv.get('/parties/unsourced-receipts', async (request) => ({
      data: await par.unsourcedReceipts(actorOf(request)),
    }));

    // { sessionIds, dryRun? }: those receipts were this supplier's — bills on their account.
    priv.post('/parties/:id/claim-receipts', async (request: Id) => ({
      data: await par.claimReceipts(request.params.id, request.body, writeContextOf(request)),
    }));

    // ADR-030: a supplier's receipts; their bills at the costs put right; receipts to another supplier.
    priv.get('/parties/:id/receipts', async (request: Id) => ({
      data: await par.receiptsOf(request.params.id, actorOf(request)),
    }));

    priv.post('/parties/:id/recost-bills', async (request: Id) => ({
      data: await par.recostBills(request.params.id, request.body, writeContextOf(request)),
    }));

    priv.post('/parties/:id/move-receipts', async (request: Id) => ({
      data: await par.moveReceipts(request.params.id, request.body, writeContextOf(request)),
    }));

    // ADR-040: statements to send, balances agreed on, and a payment written by mistake.
    priv.get('/parties/:id/statement', async (request: Id) => ({
      data: await par.statement(request.params.id, request.query, actorOf(request)),
    }));

    priv.post('/parties/:id/confirmations', async (request: Id) => ({
      data: await par.confirmStatement(request.params.id, request.body, writeContextOf(request)),
    }));

    priv.post(
      '/parties/:id/payments/:entryId/undo',
      async (request: FastifyRequest<{ Params: { id: string; entryId: string } }>) => ({
        data: await par.undoPayment(
          request.params.id,
          request.params.entryId,
          request.body,
          writeContextOf(request),
        ),
      }),
    );

    priv.get('/parties/:id', async (request: Id) => ({
      data: await par.getParty(request.params.id, actorOf(request)),
    }));

    priv.patch('/parties/:id', async (request: Id) => ({
      data: await par.updateParty(request.params.id, request.body, actorOf(request)),
    }));

    priv.post('/parties/:id/settle', async (request: Id) => ({
      data: await par.settle(request.params.id, request.body, writeContextOf(request)),
    }));

    // ── How the platform is used (ADR-031) ─────────────────────────────────────────────────
    // Every screen reports its own use, a batch now and then; several share the shop's address.
    priv.post(
      '/usage/events',
      { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
      async (request) => ({
        data: await s.usage.record(request.body, actorOf(request), request.headers['user-agent']),
      }),
    );

    // ?week=YYYY-MM-DD (a Saturday); this week when absent.
    priv.get('/usage/report', async (request) => ({
      data: await s.usage.report(request.query, actorOf(request)),
    }));
    done();
  });
}
