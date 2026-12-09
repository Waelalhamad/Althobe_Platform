import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db, type Queryable } from '../../shared/db.js';
import { NotFoundError } from '../../shared/errors.js';
import { divRoundHalfUp, toBaseAmount } from '../../shared/money.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import type { CatalogueService, ProductView, VariantView } from '../catalogue/catalogue.service.js';
import type { PhotoService } from '../catalogue/photo.service.js';
import type { RatesService } from '../currency/rates.service.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { LocationsService } from '../locations/locations.service.js';
import { listingInputSchema, slugify, type ListingInput } from './store.schema.js';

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

export interface StoreProduct extends Omit<StoreCard, 'priceFrom' | 'available' | 'photoId'> {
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

export function defaultTitle(product: ProductView): string {
  return `${product.category.nameAr} ${product.options.map((o) => o.value).join(' ')}`.trim();
}

export function createStoreService(db: Db, deps: StoreDeps, options: StoreOptions = {}) {
  const whatsapp = options.whatsapp?.replace(/\D/g, '') || null;

  /** The SYP rate as the owner set it, or null. */
  async function sypRate(): Promise<string | null> {
    return (await deps.rates.listRates()).find((r) => r.currency === 'SYP')?.rate ?? null;
  }

  function priceOf(syp: bigint, rate: string | null): StorePrice {
    if (!rate) return { syp, usd: null };
    const cents = toBaseAmount(syp, 'SYP', rate);
    return { syp, usd: divRoundHalfUp(cents, 100n) * 100n };
  }

  /** The Syrian store and warehouses: where online orders are filled from. */
  async function syrianLocationIds(q: Queryable): Promise<string[]> {
    return (await deps.locations.allLocations(q))
      .filter((l) => l.branch === 'SY' && l.isActive && l.kind !== 'TRANSIT')
      .map((l) => l.id);
  }

  const sellableSizes = (variants: VariantView[]) =>
    variants.filter((v) => v.isActive && v.prices.retailSyp !== null);

  function problemsOf(
    product: ProductView,
    variants: VariantView[],
    isPublished: boolean,
  ): ListingProblem[] {
    const problems: ListingProblem[] = [];
    if (!isPublished) problems.push('NOT_PUBLISHED');
    if (!product.isActive || !product.category.isActive) problems.push('INACTIVE');
    if (sellableSizes(variants).length === 0) problems.push('NO_PRICE');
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
    const visible = products.filter(
      ({ product, variants }) => problemsOf(product, variants, true).length === 0,
    );

    const sizes = visible.flatMap(({ variants }) => sellableSizes(variants));
    const [rate, locationIds] = await Promise.all([sypRate(), syrianLocationIds(db)]);
    const free = await deps.inventory.freeQuantities(
      db,
      sizes.map((v) => v.id),
      locationIds,
    );

    return {
      rate,
      items: visible.map(({ product, variants }) => {
        const listing = listingOf.get(product.id)!;
        const offered: StoreSize[] = sellableSizes(variants).map((v) => {
          const n = free.get(v.id) ?? 0;
          return {
            id: v.id,
            size: v.size,
            price: priceOf(v.prices.retailSyp!.amount, rate),
            availability: n === 0 ? 'OUT' : n < FEW ? 'FEW' : 'IN',
            left: n > 0 && n < FEW ? n : null,
          };
        });
        return { product, listing, sizes: offered };
      }),
    };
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
        };
      });
      return { whatsapp, dollars: rate !== null, categories: [...categories.values()], products };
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

    whatsapp,
  };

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
      problems: problemsOf(found.product, found.variants, listing?.isPublished ?? false),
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
