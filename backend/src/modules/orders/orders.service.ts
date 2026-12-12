import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db, type Queryable, type Tx } from '../../shared/db.js';
import { NotFoundError, ValidationError } from '../../shared/errors.js';
import { uuidv7 } from '../../shared/ids.js';
import { assertPermission, PERMISSIONS, type ActorContext } from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import type { CatalogueService } from '../catalogue/catalogue.service.js';
import { InsufficientAvailableStockError } from '../inventory/inventory.errors.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { LocationsService } from '../locations/locations.service.js';
import type { RetailService } from '../retail/retail.service.js';
import { GOVERNORATES } from '../store/governorates.js';
import { storePrice, type StorePrice, type StoreService } from '../store/store.service.js';
import {
  OrderStateError,
  OutOfStockError,
  PickupNotOfferedError,
  PieceNotSoldError,
  ZoneNotServedError,
} from './orders.errors.js';
import {
  cancelSchema,
  confirmSchema,
  noteSchema,
  ordersQuerySchema,
  placeOrderSchema,
  trackSchema,
  type OrderStatus,
  type PlaceOrderInput,
} from './orders.schema.js';

// كشخة's online orders (ADR-024), cash on delivery. Placing an order holds its pieces in the
// Syrian warehouses and store; delivering it sells them through the store's till, so the cash
// is counted with the drawer and the books get it when the shift closes. Cancelling lets go.

export interface OrdersDeps {
  store: StoreService;
  inventory: InventoryService;
  retail: RetailService;
  locations: LocationsService;
  catalogue: CatalogueService;
}

type Fulfilment = 'DELIVERY' | 'PICKUP';

/** The customer's page of their order: no internal notes, nothing about stock. */
export interface PublicOrderView {
  number: number;
  token: string;
  status: OrderStatus;
  fulfilment: Fulfilment;
  zone: { code: string; name: string } | null;
  name: string;
  phone: string;
  address: string | null;
  notes: string | null;
  currency: 'SYP' | 'USD';
  lines: {
    title: string;
    size: string | null;
    quantity: number;
    unitPrice: StorePrice;
    total: StorePrice;
  }[];
  subtotal: StorePrice;
  /** Null: told when the order is confirmed (a delivery), or none (a pickup). */
  deliveryFee: StorePrice | null;
  total: StorePrice;
  createdAt: Date;
  events: { status: OrderStatus; at: Date }[];
}

export interface OrderSummary {
  id: string;
  number: number;
  status: OrderStatus;
  fulfilment: Fulfilment;
  name: string;
  phone: string;
  zone: { code: string; name: string } | null;
  /** SYP minor units. */
  total: bigint;
  pieces: number;
  createdAt: Date;
}

export interface OrderView extends Omit<OrderSummary, 'pieces'> {
  token: string;
  address: string | null;
  notes: string | null;
  currency: 'SYP' | 'USD';
  sypRate: string | null;
  subtotal: bigint;
  deliveryFee: bigint | null;
  saleId: string | null;
  cancelReason: string | null;
  lines: {
    lineNo: number;
    variantId: string;
    title: string;
    size: string | null;
    sku: string | null;
    barcode: string | null;
    quantity: number;
    unitPrice: bigint;
    total: bigint;
    /** Where its pieces are held now; empty once delivered or cancelled. */
    holds: { locationId: string; locationName: string; quantity: number }[];
  }[];
  events: {
    status: OrderStatus;
    note: string | null;
    by: { id: string; nameAr: string } | null;
    at: Date;
  }[];
}

/** An order placed again within this time, same phone and same pieces, is the first one. */
const REPEAT_WINDOW_MS = 15 * 60_000;

const NEXT: Record<'confirm' | 'dispatch' | 'deliver' | 'cancel', OrderStatus[]> = {
  confirm: ['NEW'],
  dispatch: ['CONFIRMED'],
  deliver: ['CONFIRMED', 'SHIPPED', 'READY'],
  cancel: ['NEW', 'CONFIRMED', 'SHIPPED', 'READY'],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function assertId(id: string) {
  if (!UUID.test(id)) throw new NotFoundError('order', id);
}

const zoneOf = (code: string | null) => {
  const g = code ? GOVERNORATES.find((x) => x.code === code) : undefined;
  return g ? { code: g.code, name: g.name } : null;
};

export function createOrdersService(db: Db, deps: OrdersDeps) {
  /** The Syrian locations an order may be held at, in the order they are tried. */
  async function holdOrder(q: Queryable, fulfilment: Fulfilment) {
    const syrian = (await deps.locations.allLocations(q)).filter(
      (l) => l.branch === 'SY' && l.isActive && l.kind !== 'TRANSIT',
    );
    const stores = syrian.filter((l) => l.kind === 'STORE').map((l) => l.id);
    const warehouses = syrian.filter((l) => l.kind === 'WAREHOUSE').map((l) => l.id);
    // A delivery leaves from a warehouse first, so the shop keeps its shelves; a pickup is
    // collected at the shop, so it is held there first.
    return fulfilment === 'PICKUP' ? [...stores, ...warehouses] : [...warehouses, ...stores];
  }

  /**
   * Who a customer's own actions are recorded as: the system's machine user, else the first
   * owner. created_by is required and the customer has no account.
   */
  async function customerActor(tx: Tx): Promise<string> {
    const system = await tx.user.findFirst({
      where: { email: 'system@althobe.local' },
      select: { id: true },
    });
    if (system) return system.id;
    const owner = await tx.user.findFirst({
      where: { roles: { has: 'owner' }, isActive: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!owner) throw new Error('No user to record online orders as');
    return owner.id;
  }

  /** The order row, locked: two people pressing «تسليم» at once sell it once. */
  async function lockOrder(tx: Tx, id: string) {
    assertId(id);
    const [row] = await tx.$queryRaw<{ id: string; status: OrderStatus }[]>(Prisma.sql`
      SELECT "id", "status" FROM "online_orders" WHERE "id" = ${id}::uuid FOR UPDATE`);
    if (!row) throw new NotFoundError('order', id);
    return row;
  }

  async function move(
    id: string,
    action: keyof typeof NEXT,
    to: OrderStatus | ((fulfilment: Fulfilment) => OrderStatus),
    note: string | null,
    ctx: ActorContext,
    extra?: (
      tx: Tx,
      order: { id: string; number: number; fulfilment: Fulfilment },
    ) => Promise<Prisma.OnlineOrderUpdateInput | undefined>,
  ): Promise<OrderView> {
    assertPermission(ctx, PERMISSIONS.orders.manage);
    await inTransaction(db, async (tx) => {
      const locked = await lockOrder(tx, id);
      if (!NEXT[action].includes(locked.status)) {
        throw new OrderStateError(id, locked.status, action);
      }
      const order = await tx.onlineOrder.findUniqueOrThrow({ where: { id } });
      const fulfilment = order.fulfilment as Fulfilment;
      const status = typeof to === 'function' ? to(fulfilment) : to;
      const more = (await extra?.(tx, { id, number: order.number, fulfilment })) ?? {};
      await tx.onlineOrder.update({ where: { id }, data: { ...more, status } });
      await tx.onlineOrderEvent.create({
        data: { orderId: id, status, note, actorId: ctx.userId },
      });
      await writeAudit(tx, {
        actorId: ctx.userId,
        action: `orders.${action}`,
        entityType: 'online_order',
        entityId: id,
        before: { status: locked.status },
        after: { status, note },
      });
    });
    return view(db, id);
  }

  async function view(q: Queryable, id: string): Promise<OrderView> {
    assertId(id);
    const order = await q.onlineOrder.findUnique({
      where: { id },
      include: {
        lines: { orderBy: { lineNo: 'asc' } },
        events: {
          orderBy: { createdAt: 'asc' },
          include: { actor: { select: { id: true, nameAr: true } } },
        },
      },
    });
    if (!order) throw new NotFoundError('order', id);
    const variants = await deps.catalogue.variantsByIds(
      q,
      order.lines.map((l) => l.variantId),
    );
    const holds = await deps.inventory.orderHolds(q, [id]);
    const locations = await deps.locations.allLocations(q);
    const nameOf = new Map(locations.map((l) => [l.id, l.nameAr]));
    // Holds are per piece, not per line; a piece on two lines shows its holds on the first.
    const shown = new Set<string>();
    return {
      ...summaryOf(order),
      token: order.token,
      address: order.address,
      notes: order.notes,
      currency: order.currency as 'SYP' | 'USD',
      sypRate: order.sypRate,
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      saleId: order.saleId,
      cancelReason: order.cancelReason,
      lines: order.lines.map((l) => {
        const v = variants.find((x) => x.id === l.variantId);
        const first = !shown.has(l.variantId);
        shown.add(l.variantId);
        return {
          lineNo: l.lineNo,
          variantId: l.variantId,
          title: l.title,
          size: l.size,
          sku: v?.sku ?? null,
          barcode: v?.barcode ?? null,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          total: l.unitPrice * BigInt(l.quantity),
          holds: first
            ? holds
                .filter((h) => h.variantId === l.variantId)
                .map((h) => ({
                  locationId: h.locationId,
                  locationName: nameOf.get(h.locationId) ?? '',
                  quantity: h.quantity,
                }))
            : [],
        };
      }),
      events: order.events.map((e) => ({
        status: e.status as OrderStatus,
        note: e.note,
        by: e.actor,
        at: e.createdAt,
      })),
    };
  }

  function summaryOf(order: {
    id: string;
    number: number;
    status: string;
    fulfilment: string;
    customerName: string;
    phone: string;
    zoneCode: string | null;
    total: bigint;
    createdAt: Date;
    lines?: { quantity: number }[];
  }): OrderSummary {
    return {
      id: order.id,
      number: order.number,
      status: order.status as OrderStatus,
      fulfilment: order.fulfilment as Fulfilment,
      name: order.customerName,
      phone: order.phone,
      zone: zoneOf(order.zoneCode),
      total: order.total,
      pieces: (order.lines ?? []).reduce((n, l) => n + l.quantity, 0),
      createdAt: order.createdAt,
    };
  }

  async function publicView(token: string): Promise<PublicOrderView> {
    const order = await db.onlineOrder.findUnique({
      where: { token },
      include: {
        lines: { orderBy: { lineNo: 'asc' } },
        events: { orderBy: { createdAt: 'asc' }, select: { status: true, createdAt: true } },
      },
    });
    if (!order) throw new NotFoundError('order', token);
    const price = (syp: bigint) => storePrice(syp, order.sypRate);
    return {
      number: order.number,
      token: order.token,
      status: order.status as OrderStatus,
      fulfilment: order.fulfilment as Fulfilment,
      zone: zoneOf(order.zoneCode),
      name: order.customerName,
      phone: order.phone,
      address: order.address,
      notes: order.notes,
      currency: order.currency as 'SYP' | 'USD',
      lines: order.lines.map((l) => ({
        title: l.title,
        size: l.size,
        quantity: l.quantity,
        unitPrice: price(l.unitPrice),
        total: price(l.unitPrice * BigInt(l.quantity)),
      })),
      subtotal: price(order.subtotal),
      deliveryFee: order.deliveryFee === null ? null : price(order.deliveryFee),
      total: price(order.total),
      createdAt: order.createdAt,
      events: order.events.map((e) => ({ status: e.status as OrderStatus, at: e.createdAt })),
    };
  }

  return {
    // ── Public: the customer (no session) ────────────────────────────────────────────────────

    /** Places an order and holds its pieces. The same order sent twice is the first one. */
    async place(input: PlaceOrderInput): Promise<{ number: number; token: string }> {
      const data = parse(placeOrderSchema, input);
      if (data.website) {
        throw new ValidationError([{ path: 'website', message: 'Leave this field empty' }]);
      }

      const quantities = new Map<string, number>();
      for (const l of data.lines) {
        quantities.set(l.variantId, (quantities.get(l.variantId) ?? 0) + l.quantity);
      }
      const ids = [...quantities.keys()];
      const pieces = await deps.store.pricedPieces(ids);
      const missing = ids.filter((id) => !pieces.has(id));
      if (missing.length) throw new PieceNotSoldError(missing);

      let fee: bigint | null = null;
      if (data.fulfilment === 'PICKUP') {
        if (!(await deps.store.pickupOffered(db))) throw new PickupNotOfferedError();
      } else {
        const zone = await deps.store.deliveryZone(db, data.zone!);
        if (!zone) throw new ZoneNotServedError(data.zone!);
        fee = zone.fee?.syp ?? null;
      }

      const repeat = await db.onlineOrder.findFirst({
        where: {
          phone: data.phone,
          status: 'NEW',
          createdAt: { gte: new Date(Date.now() - REPEAT_WINDOW_MS) },
        },
        orderBy: { createdAt: 'desc' },
        include: { lines: true },
      });
      if (repeat) {
        const same =
          repeat.lines.length === ids.length &&
          repeat.lines.every((l) => quantities.get(l.variantId) === l.quantity);
        if (same) return { number: repeat.number, token: repeat.token };
      }

      const lines = ids.map((id, i) => {
        const piece = pieces.get(id)!;
        return {
          lineNo: i + 1,
          variantId: id,
          title: piece.title,
          size: piece.size,
          quantity: quantities.get(id)!,
          unitPrice: piece.price.syp,
        };
      });
      const subtotal = lines.reduce((s, l) => s + l.unitPrice * BigInt(l.quantity), 0n);
      const rate = await deps.store.sypRate();
      const locationIds = await holdOrder(db, data.fulfilment);

      const order = await inTransaction(db, async (tx) => {
        const actorId = await customerActor(tx);
        const created = await tx.onlineOrder.create({
          data: {
            id: uuidv7(),
            token: randomBytes(18).toString('base64url'),
            fulfilment: data.fulfilment,
            customerName: data.name,
            phone: data.phone,
            zoneCode: data.fulfilment === 'DELIVERY' ? data.zone! : null,
            address: data.fulfilment === 'DELIVERY' ? data.address : null,
            notes: data.notes,
            currency: data.currency,
            sypRate: rate,
            subtotal,
            deliveryFee: fee,
            total: subtotal + (fee ?? 0n),
            lines: { create: lines },
            events: { create: { status: 'NEW' } },
          },
        });
        try {
          await deps.inventory.holdOrder(
            tx,
            {
              orderId: created.id,
              lines: ids.map((id) => ({ variantId: id, quantity: quantities.get(id)! })),
              locationIds,
            },
            actorId,
          );
        } catch (error) {
          if (error instanceof InsufficientAvailableStockError) {
            throw new OutOfStockError([String(error.details.variantId)]);
          }
          throw error;
        }
        return created;
      });
      return { number: order.number, token: order.token };
    },

    /** The customer's page of their order, by its secret link. */
    order: publicView,

    /** «تتبّع طلبك»: the number and the phone it was placed with give its link. */
    async track(input: unknown): Promise<{ token: string }> {
      const data = parse(trackSchema, input);
      const order = await db.onlineOrder.findUnique({
        where: { number: data.number },
        select: { token: true, phone: true },
      });
      if (!order || order.phone !== data.phone) {
        throw new NotFoundError('order', String(data.number));
      }
      return { token: order.token };
    },

    // ── Staff ────────────────────────────────────────────────────────────────────────────────

    async list(
      input: unknown,
      ctx: ActorContext,
    ): Promise<{ orders: OrderSummary[]; counts: Record<OrderStatus, number> }> {
      assertPermission(ctx, PERMISSIONS.orders.manage);
      const data = parse(ordersQuerySchema, input);
      const q = data.q;
      const digits = q?.replace(/\D/g, '') ?? '';
      const search: Prisma.OnlineOrderWhereInput | undefined = q
        ? {
            OR: [
              { customerName: { contains: q, mode: 'insensitive' } },
              ...(digits ? [{ phone: { contains: digits.replace(/^(00963|963|0)/, '') } }] : []),
              ...(digits && digits.length <= 9 ? [{ number: Number(digits) }] : []),
            ],
          }
        : undefined;
      const [rows, grouped] = await Promise.all([
        db.onlineOrder.findMany({
          where: { ...(data.status ? { status: data.status } : {}), ...search },
          orderBy: { createdAt: 'desc' },
          take: 200,
          include: { lines: { select: { quantity: true } } },
        }),
        db.onlineOrder.groupBy({ by: ['status'], _count: { _all: true } }),
      ]);
      const counts = {
        NEW: 0,
        CONFIRMED: 0,
        SHIPPED: 0,
        READY: 0,
        DELIVERED: 0,
        CANCELLED: 0,
      } satisfies Record<OrderStatus, number>;
      for (const g of grouped) counts[g.status as OrderStatus] = g._count._all;
      return { orders: rows.map(summaryOf), counts };
    },

    /** New orders waiting for someone: the badge on «الطلبات». */
    async newCount(ctx: ActorContext): Promise<{ count: number }> {
      assertPermission(ctx, PERMISSIONS.orders.manage);
      return { count: await db.onlineOrder.count({ where: { status: 'NEW' } }) };
    },

    async get(id: string, ctx: ActorContext): Promise<OrderView> {
      assertPermission(ctx, PERMISSIONS.orders.manage);
      return view(db, id);
    },

    /**
     * Staff spoke to the customer: the order goes ahead. A delivery's fee may be set here, as
     * agreed with the customer (the governorate had none, or it differs); the total follows.
     */
    async confirm(id: string, input: unknown, ctx: ActorContext) {
      const { note, deliveryFee } = parse(confirmSchema, input ?? {});
      return move(id, 'confirm', 'CONFIRMED', note, ctx, async (tx) => {
        if (deliveryFee === undefined) return undefined;
        const order = await tx.onlineOrder.findUniqueOrThrow({ where: { id } });
        if (order.fulfilment !== 'DELIVERY') {
          throw new ValidationError([
            { path: 'deliveryFee', message: 'A pickup has no delivery fee' },
          ]);
        }
        return { deliveryFee, total: order.subtotal + deliveryFee };
      });
    },

    /** Handed to the courier (a delivery), or ready at the branch (a pickup). */
    async dispatch(id: string, input: unknown, ctx: ActorContext) {
      const { note } = parse(noteSchema, input ?? {});
      return move(id, 'dispatch', (f) => (f === 'PICKUP' ? 'READY' : 'SHIPPED'), note, ctx);
    },

    /**
     * Delivered and paid: the held pieces are sold, a receipt of the store's open shift records
     * the cash. Without an open shift at the store, nothing happens (NO_OPEN_SHIFT).
     */
    async deliver(id: string, input: unknown, ctx: ActorContext) {
      const { note } = parse(noteSchema, input ?? {});
      return move(id, 'deliver', 'DELIVERED', note, ctx, async (tx, order) => {
        const store = (await deps.locations.allLocations(tx)).find(
          (l) => l.branch === 'SY' && l.kind === 'STORE' && l.isActive,
        );
        if (!store) throw new NotFoundError('location', 'SY store');
        const lines = await tx.onlineOrderLine.findMany({
          where: { orderId: id },
          orderBy: { lineNo: 'asc' },
        });
        const saleId = uuidv7();
        const label = `طلب أونلاين ${order.number}`;
        const movements = await deps.inventory.sellOrder(
          tx,
          { orderId: id, saleId, note: label },
          ctx.userId,
        );
        // A piece taken from two places left at two costs: the line keeps their average.
        const cost = new Map<string, { value: bigint; pieces: number }>();
        for (const m of movements) {
          const c = cost.get(m.variantId) ?? { value: 0n, pieces: 0 };
          const n = Math.abs(m.quantity);
          c.value += (m.unitCostBaseAmount ?? 0n) * BigInt(n);
          c.pieces += n;
          cost.set(m.variantId, c);
        }
        const unitCost = (variantId: string) => {
          const c = cost.get(variantId);
          return c && c.pieces > 0 ? c.value / BigInt(c.pieces) : 0n;
        };
        await deps.retail.recordOrderSale(
          tx,
          {
            saleId,
            locationId: store.id,
            lines: lines.map((l) => ({
              variantId: l.variantId,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              unitCostBase: unitCost(l.variantId),
            })),
            note: label,
          },
          ctx,
        );
        return { saleId };
      });
    },

    /** Cancelled: its pieces are free again. */
    async cancel(id: string, input: unknown, ctx: ActorContext) {
      const { reason } = parse(cancelSchema, input);
      return move(id, 'cancel', 'CANCELLED', reason, ctx, async (tx) => {
        await deps.inventory.releaseOrder(tx, id, ctx.userId);
        return { cancelReason: reason };
      });
    },
  };
}

export type OrdersService = ReturnType<typeof createOrdersService>;
