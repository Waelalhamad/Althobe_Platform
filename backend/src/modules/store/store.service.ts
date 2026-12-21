import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db, type Queryable } from '../../shared/db.js';
import { NotFoundError } from '../../shared/errors.js';
import { divRoundHalfUp, toBaseAmount } from '../../shared/money.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import {
  shopSypPrice,
  type CatalogueService,
  type ProductView,
  type VariantView,
} from '../catalogue/catalogue.service.js';
import type { PhotoService } from '../catalogue/photo.service.js';
import type { RatesService } from '../currency/rates.service.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { LocationsService } from '../locations/locations.service.js';
import { GOVERNORATES, type GovernorateCode } from './governorates.js';
import {
  cartSchema,
  listingInputSchema,
  slugify,
  storeSettingsSchema,
  type ListingInput,
  type StoreSettingsInput,
} from './store.schema.js';

// كشخة's online store in Syria (ADR-024). Owns `store_listings`: which products the store shows,
// under what address and title. Everything else — products, prices, photos, stock — is read
// through the owning modules' services, so the store never disagrees with the till.

/** Why a product is not in the store, for the staff page. */
export type ListingProblem = 'NOT_PUBLISHED' | 'INACTIVE' | 'NO_PRICE';

export interface ListingView {
  productId: string;
  /** Null until first saved. Never changes once set. */
  slug: string | null;
  title: string;
  /** What `title` is when nobody typed one: the category and the design. */
  defaultTitle: string;
  description: string | null;
  isPublished: boolean;
  publishedAt: Date | null;
  /** Empty: the customer sees it. */
  problems: ListingProblem[];
  hasPhoto: boolean;
}

/** «متوفر», «آخر قطعة / قطعتين», «نفد» — never the real count. */
export type Availability = 'IN' | 'FEW' | 'OUT';

/** A price in both currencies the customer may pick; amounts are minor units, as strings. */
export interface StorePrice {
  syp: bigint;
  /** Whole dollars (in cents) at the owner's rate; null while no SYP rate is set. */
  usd: bigint | null;
}

export interface StoreCard {
  slug: string;
  title: string;
  category: { id: string; name: string };
  photoId: string | null;
  /** The lowest size price; `priceFrom` when sizes differ. */
  price: StorePrice;
  priceFrom: boolean;
  available: boolean;
  /** When it was published: the newest first. */
  publishedAt: Date;
}

export interface StoreSize {
  /** The variant, for the cart (phase 2). */
  id: string;
  size: string | null;
  price: StorePrice;
  availability: Availability;
  /** 1 or 2 when `FEW`. */
  left: number | null;
}

export interface StoreProduct extends Omit<
  StoreCard,
  'priceFrom' | 'available' | 'photoId' | 'publishedAt'
> {
  description: string | null;
  /** The design: القماش: جوخ هندي, اللون: أبيض … */
  options: { group: string; value: string }[];
  photos: { id: string; width: number; height: number }[];
  sizes: StoreSize[];
  updatedAt: Date;
}

export interface StoreCatalogue {
  /** The store's WhatsApp number (international, digits only); null hides the order button. */
  whatsapp: string | null;
  /** False while no SYP rate is set: prices in pounds only. */
  dollars: boolean;
  categories: { id: string; name: string; count: number }[];
  products: StoreCard[];
}

/** Where the store delivers, with the owner's fee (SYP; null: told on confirmation). */
export interface DeliveryZoneView {
  code: GovernorateCode;
  name: string;
  fee: StorePrice | null;
  days: string | null;
}

/** The store's own details: how customers reach it, and how it delivers. */
export interface StoreInfo {
  whatsapp: string | null;
  phone: string | null;
  address: string | null;
  hours: string | null;
  instagram: string | null;
  facebook: string | null;
  tiktok: string | null;
  announcement: string | null;
  dollars: boolean;
  pickup: boolean;
  zones: DeliveryZoneView[];
}

/** The settings page: every governorate, offered or not. */
export interface StoreSettingsView extends Omit<StoreInfo, 'zones' | 'dollars'> {
  zones: {
    code: GovernorateCode;
    name: string;
    fee: bigint | null;
    days: string | null;
    isActive: boolean;
  }[];
}

/** A piece the store sells, priced: a cart line, and what an order is made of. */
export interface PricedPiece {
  variantId: string;
  productId: string;
  slug: string;
  title: string;
  size: string | null;
  photoId: string | null;
  price: StorePrice;
}

export interface CartLine extends PricedPiece {
  quantity: number;
  /** How many may be ordered now: free stock, at most MAX_PER_LINE. 0: sold out. */
  maxQuantity: number;
}

/** No more than this many of one piece per order: the store sells to people, not resellers. */
export const MAX_PER_LINE = 5;

export interface StoreDeps {
  catalogue: CatalogueService;
  photos: PhotoService;
  inventory: InventoryService;
  locations: LocationsService;
  rates: RatesService;
}

export interface StoreOptions {
  whatsapp?: string | null;
}

/** Fewer than this many free pieces shows «آخر …». */
const FEW = 3;

/** A pound price and its dollars at `rate`, rounded to the nearest whole dollar. */
export function storePrice(syp: bigint, rate: string | null): StorePrice {
  if (!rate) return { syp, usd: null };
  const cents = toBaseAmount(syp, 'SYP', rate);
  return { syp, usd: divRoundHalfUp(cents, 100n) * 100n };
}

export function defaultTitle(product: ProductView): string {
  return `${product.category.nameAr} ${product.options.map((o) => o.value).join(' ')}`.trim();
}

export function createStoreService(db: Db, deps: StoreDeps, options: StoreOptions = {}) {
  const whatsapp = options.whatsapp?.replace(/\D/g, '') || null;

  /** The SYP rate as the owner set it, or null. */
  async function sypRate(): Promise<string | null> {
    return (await deps.rates.listRates()).find((r) => r.currency === 'SYP')?.rate ?? null;
  }

  const priceOf = storePrice;

  /** The Syrian store and warehouses: where online orders are filled from. */
  async function syrianLocationIds(q: Queryable): Promise<string[]> {
    return (await deps.locations.allLocations(q))
      .filter((l) => l.branch === 'SY' && l.isActive && l.kind !== 'TRANSIT')
      .map((l) => l.id);
  }

  /** ADR-027: sizes with a pound price, typed or converted from the dollar price. */
  const sellableSizes = (variants: VariantView[], rate: string | null) =>
    variants.filter((v) => v.isActive && shopSypPrice(v.prices, rate) !== null);

  function problemsOf(
    product: ProductView,
    variants: VariantView[],
    isPublished: boolean,
    rate: string | null,
  ): ListingProblem[] {
    const problems: ListingProblem[] = [];
    if (!isPublished) problems.push('NOT_PUBLISHED');
    if (!product.isActive || !product.category.isActive) problems.push('INACTIVE');
    if (sellableSizes(variants, rate).length === 0) problems.push('NO_PRICE');
    return problems;
  }

  /**
   * Everything the customer may see, built fresh: published listings whose product can be sold,
   * with their sellable sizes, free stock and prices.
   */
  async function shown(filter?: { slug?: string; productId?: string }) {
    const listings = await db.storeListing.findMany({
      where: {
        isPublished: true,
        ...(filter?.slug ? { slug: filter.slug } : {}),
        ...(filter?.productId ? { productId: filter.productId } : {}),
      },
    });
    const products = await deps.catalogue.productsWithVariants(
      db,
      listings.map((l) => l.productId),
    );
    const listingOf = new Map(listings.map((l) => [l.productId, l]));
    const [rate, locationIds] = await Promise.all([sypRate(), syrianLocationIds(db)]);
    const visible = products.filter(
      ({ product, variants }) => problemsOf(product, variants, true, rate).length === 0,
    );

    const sizes = visible.flatMap(({ variants }) => sellableSizes(variants, rate));
    const free = await deps.inventory.freeQuantities(
      db,
      sizes.map((v) => v.id),
      locationIds,
    );

    return {
      rate,
      items: visible.map(({ product, variants }) => {
        const listing = listingOf.get(product.id)!;
        const offered: StoreSize[] = sellableSizes(variants, rate).map((v) => {
          const n = free.get(v.id) ?? 0;
          return {
            id: v.id,
            size: v.size,
            price: priceOf(shopSypPrice(v.prices, rate)!, rate),
            availability: n === 0 ? 'OUT' : n < FEW ? 'FEW' : 'IN',
            left: n > 0 && n < FEW ? n : null,
          };
        });
        return { product, listing, sizes: offered };
      }),
    };
  }

  async function settingsRow(q: Queryable) {
    return q.storeSettings.findUnique({ where: { id: 1 } });
  }

  /** Every sellable piece among these variants, with its price; others are absent. */
  async function pricedPieces(variantIds: string[]): Promise<Map<string, PricedPiece>> {
    const pieces = new Map<string, PricedPiece>();
    if (variantIds.length === 0) return pieces;
    const { items } = await shown();
    const wanted = new Set(variantIds);
    const products = items.filter((i) => i.sizes.some((sz) => wanted.has(sz.id)));
    const photos = await deps.photos.photosOfProducts(products.map((i) => i.product.id));
    for (const { product, listing, sizes } of products) {
      const photoId = photos.find((p) => p.productId === product.id)?.id ?? null;
      for (const sz of sizes) {
        if (!wanted.has(sz.id)) continue;
        pieces.set(sz.id, {
          variantId: sz.id,
          productId: product.id,
          slug: listing.slug,
          title: listing.title,
          size: sz.size,
          photoId,
          price: sz.price,
        });
      }
    }
    return pieces;
  }

  return {
    // ── Staff: what the store shows of a product ─────────────────────────────────────────────

    async getListing(productId: string, ctx: ActorContext): Promise<ListingView> {
      assertPermission(ctx, PERMISSIONS.products.read);
      return viewOf(db, productId);
    },

    /** Publishes or hides a product, and sets its title and text. The address is set once. */
    async setListing(productId: string, input: ListingInput, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.store.publish);
      const data = parse(listingInputSchema, input);

      await inTransaction(db, async (tx) => {
        const [found] = await deps.catalogue.productsWithVariants(tx, [productId]);
        if (!found) throw new NotFoundError('product', productId);
        const before = await tx.storeListing.findUnique({ where: { productId } });
        const title = data.title ?? before?.title ?? defaultTitle(found.product);
        const description =
          data.description === undefined ? (before?.description ?? null) : data.description || null;
        const publishedAt = data.published ? (before?.publishedAt ?? new Date()) : null;

        const row = before
          ? await tx.storeListing.update({
              where: { productId },
              data: {
                title,
                description,
                isPublished: data.published,
                publishedAt,
                updatedById: ctx.userId,
              },
            })
          : await tx.storeListing.create({
              data: {
                productId,
                slug: await freeSlug(tx, slugify(title)),
                title,
                description,
                isPublished: data.published,
                publishedAt,
                updatedById: ctx.userId,
              },
            });

        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'store.listing.set',
          entityType: 'product',
          entityId: productId,
          before: before
            ? {
                title: before.title,
                description: before.description,
                published: before.isPublished,
              }
            : null,
          after: { slug: row.slug, title, description, published: data.published },
        });
      });
      return viewOf(db, productId);
    },

    // ── Public: the store's pages (no session) ───────────────────────────────────────────────

    async catalogue(): Promise<StoreCatalogue> {
      const { rate, items } = await shown();
      const photos = await deps.photos.photosOfProducts(items.map((i) => i.product.id));
      const mainPhoto = new Map<string, string>();
      for (const p of photos) if (!mainPhoto.has(p.productId)) mainPhoto.set(p.productId, p.id);

      const categories = new Map<string, { id: string; name: string; count: number }>();
      const products = items.map(({ product, listing, sizes }): StoreCard => {
        const category = { id: product.category.id, name: product.category.nameAr };
        const c = categories.get(category.id) ?? { ...category, count: 0 };
        c.count += 1;
        categories.set(category.id, c);

        const lowest = sizes.reduce((a, b) => (b.price.syp < a.price.syp ? b : a));
        return {
          slug: listing.slug,
          title: listing.title,
          category,
          photoId: mainPhoto.get(product.id) ?? null,
          price: lowest.price,
          priceFrom: sizes.some((s) => s.price.syp !== lowest.price.syp),
          available: sizes.some((s) => s.availability !== 'OUT'),
          publishedAt: listing.publishedAt ?? listing.createdAt,
        };
      });
      const settings = await settingsRow(db);
      return {
        whatsapp: settings?.whatsapp ?? whatsapp,
        dollars: rate !== null,
        categories: [...categories.values()],
        products,
      };
    },

    async product(slug: string): Promise<StoreProduct> {
      const { items } = await shown({ slug });
      const item = items[0];
      if (!item) throw new NotFoundError('product', slug);
      const { product, listing, sizes } = item;
      const photos = await deps.photos.photosOfProducts([product.id]);
      return {
        slug: listing.slug,
        title: listing.title,
        description: listing.description,
        category: { id: product.category.id, name: product.category.nameAr },
        options: product.options.map((o) => ({ group: o.group, value: o.value })),
        photos: photos.map((p) => ({ id: p.id, width: p.width, height: p.height })),
        price: sizes.reduce((a, b) => (b.price.syp < a.price.syp ? b : a)).price,
        sizes,
        updatedAt: listing.updatedAt,
      };
    },

    /** A link to a photo of a product the store shows; null for any other photo. */
    async photoUrl(id: string, size: 'full' | 'thumb'): Promise<string | null> {
      if (!deps.photos.enabled) return null;
      const link = await deps.photos.publicPhotoLink(id, size);
      if (!link) return null;
      const { items } = await shown({ productId: link.productId });
      return items.length ? link.url : null;
    },

    /** Every product address, for sitemap.xml. */
    async addresses(): Promise<{ slug: string; updatedAt: Date }[]> {
      const { items } = await shown();
      return items.map((i) => ({ slug: i.listing.slug, updatedAt: i.listing.updatedAt }));
    },

    /** The store's details and delivery zones, for its pages and checkout. */
    async info(): Promise<StoreInfo> {
      const [row, zones, rate] = await Promise.all([
        settingsRow(db),
        db.deliveryZone.findMany(),
        sypRate(),
      ]);
      const zoneOf = new Map(zones.map((z) => [z.code, z]));
      return {
        whatsapp: row?.whatsapp ?? whatsapp,
        phone: row?.phone ?? null,
        address: row?.address ?? null,
        hours: row?.hours ?? null,
        instagram: row?.instagram ?? null,
        facebook: row?.facebook ?? null,
        tiktok: row?.tiktok ?? null,
        announcement: row?.announcement ?? null,
        dollars: rate !== null,
        pickup: row?.pickup ?? true,
        zones: GOVERNORATES.filter((g) => zoneOf.get(g.code)?.isActive ?? true).map((g) => {
          const z = zoneOf.get(g.code);
          return {
            code: g.code,
            name: g.name,
            fee: z?.fee === null || z?.fee === undefined ? null : priceOf(z.fee, rate),
            days: z?.days ?? null,
          };
        }),
      };
    },

    /** A cart priced now: pieces no longer sold are dropped; each says how many may be had. */
    async cart(input: unknown): Promise<{ lines: CartLine[]; dollars: boolean }> {
      const data = parse(cartSchema, input);
      const ids = [...new Set(data.lines.map((l) => l.variantId))];
      const [pieces, locationIds, rate] = await Promise.all([
        pricedPieces(ids),
        syrianLocationIds(db),
        sypRate(),
      ]);
      const free = await deps.inventory.freeQuantities(db, [...pieces.keys()], locationIds);
      const lines = ids.flatMap((id) => {
        const piece = pieces.get(id);
        if (!piece) return [];
        const quantity = data.lines
          .filter((l) => l.variantId === id)
          .reduce((n, l) => n + l.quantity, 0);
        return [
          {
            ...piece,
            quantity,
            maxQuantity: Math.min(free.get(id) ?? 0, MAX_PER_LINE),
          },
        ];
      });
      return { lines, dollars: rate !== null };
    },

    /** Trusted call for orders: the pieces as the store sells them now. */
    pricedPieces,

    /** Trusted call for orders: a governorate the store delivers to, with its fee; else null. */
    async deliveryZone(q: Queryable, code: string): Promise<DeliveryZoneView | null> {
      const g = GOVERNORATES.find((x) => x.code === code);
      if (!g) return null;
      const z = await q.deliveryZone.findUnique({ where: { code } });
      if (z && !z.isActive) return null;
      const rate = await sypRate();
      return {
        code: g.code,
        name: g.name,
        fee: z?.fee === null || z?.fee === undefined ? null : priceOf(z.fee, rate),
        days: z?.days ?? null,
      };
    },

    /** Trusted call for orders: whether customers may collect at the branch. */
    async pickupOffered(q: Queryable): Promise<boolean> {
      return (await settingsRow(q))?.pickup ?? true;
    },

    /** Trusted call for orders: the SYP rate, for an order's dollar figures. */
    sypRate,

    // ── Staff: the store's settings ──────────────────────────────────────────────────────────

    async getSettings(ctx: ActorContext): Promise<StoreSettingsView> {
      assertPermission(ctx, PERMISSIONS.store.publish);
      return settingsView(db);
    },

    async setSettings(input: StoreSettingsInput, ctx: ActorContext): Promise<StoreSettingsView> {
      assertPermission(ctx, PERMISSIONS.store.publish);
      const data = parse(storeSettingsSchema, input);
      await inTransaction(db, async (tx) => {
        const before = await settingsView(tx);
        const { zones, ...fields } = data;
        await tx.storeSettings.upsert({
          where: { id: 1 },
          create: { id: 1, ...fields, updatedById: ctx.userId },
          update: { ...fields, updatedById: ctx.userId },
        });
        for (const z of zones) {
          const row = { fee: z.fee, days: z.days, isActive: z.isActive };
          await tx.deliveryZone.upsert({
            where: { code: z.code },
            create: { code: z.code, ...row },
            update: row,
          });
        }
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'store.settings.set',
          entityType: 'store_settings',
          before,
          after: data,
        });
      });
      return settingsView(db);
    },

    whatsapp,
  };

  async function settingsView(q: Queryable): Promise<StoreSettingsView> {
    // One after the other: q may be a transaction, which is one connection.
    const row = await settingsRow(q);
    const zones = await q.deliveryZone.findMany();
    const zoneOf = new Map(zones.map((z) => [z.code, z]));
    return {
      whatsapp: row?.whatsapp ?? whatsapp,
      phone: row?.phone ?? null,
      address: row?.address ?? null,
      hours: row?.hours ?? null,
      instagram: row?.instagram ?? null,
      facebook: row?.facebook ?? null,
      tiktok: row?.tiktok ?? null,
      announcement: row?.announcement ?? null,
      pickup: row?.pickup ?? true,
      zones: GOVERNORATES.map((g) => {
        const z = zoneOf.get(g.code);
        return {
          code: g.code,
          name: g.name,
          fee: z?.fee ?? null,
          days: z?.days ?? null,
          isActive: z?.isActive ?? true,
        };
      }),
    };
  }

  async function viewOf(q: Queryable, productId: string): Promise<ListingView> {
    const [found] = await deps.catalogue.productsWithVariants(q, [productId]);
    if (!found) throw new NotFoundError('product', productId);
    const listing = await q.storeListing.findUnique({ where: { productId } });
    const fallback = defaultTitle(found.product);
    return {
      productId,
      slug: listing?.slug ?? null,
      title: listing?.title ?? fallback,
      defaultTitle: fallback,
      description: listing?.description ?? null,
      isPublished: listing?.isPublished ?? false,
      publishedAt: listing?.publishedAt ?? null,
      problems: problemsOf(
        found.product,
        found.variants,
        listing?.isPublished ?? false,
        await sypRate(),
      ),
      hasPhoto: found.product.mainPhotoId !== null,
    };
  }
}

/** `base`, or `base-2`, `base-3` … whichever no other product has. */
async function freeSlug(q: Queryable, base: string): Promise<string> {
  const taken = new Set(
    (
      await q.storeListing.findMany({
        where: { slug: { startsWith: base } },
        select: { slug: true },
      })
    ).map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export type StoreService = ReturnType<typeof createStoreService>;
