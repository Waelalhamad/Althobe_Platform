// The store's whole API (ADR-024): public, no session, under /api/v1/store. Results arrive as
// {data}; errors as {error:{code,message,details}}. Money arrives as minor units in strings.

export interface Price {
  /** Syrian pounds, minor units. The truth: every order is in pounds. */
  syp: string;
  /** Whole dollars in cents; null while the owner has set no rate. */
  usd: string | null;
}

export interface Category {
  id: string;
  name: string;
}

export interface Card {
  slug: string;
  title: string;
  category: Category;
  photoId: string | null;
  price: Price;
  priceFrom: boolean;
  available: boolean;
  publishedAt: string;
}

export interface Catalogue {
  whatsapp: string | null;
  dollars: boolean;
  categories: (Category & { count: number })[];
  products: Card[];
}

export type Availability = 'IN' | 'FEW' | 'OUT';

export interface Size {
  /** The variant: what the cart holds. */
  id: string;
  size: string | null;
  price: Price;
  availability: Availability;
  left: number | null;
}

export interface Product {
  slug: string;
  title: string;
  description: string | null;
  category: Category;
  options: { group: string; value: string }[];
  photos: { id: string; width: number; height: number }[];
  price: Price;
  sizes: Size[];
}

export interface Zone {
  code: string;
  name: string;
  /** Null: the fee is told when the order is confirmed. */
  fee: Price | null;
  days: string | null;
}

export interface Info {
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
  zones: Zone[];
}

export interface CartLine {
  variantId: string;
  productId: string;
  slug: string;
  title: string;
  size: string | null;
  photoId: string | null;
  price: Price;
  quantity: number;
  /** Free now, at most 5. 0: sold out. */
  maxQuantity: number;
}

export type Fulfilment = 'DELIVERY' | 'PICKUP';
export type Currency = 'SYP' | 'USD';
export type OrderStatus = 'NEW' | 'CONFIRMED' | 'SHIPPED' | 'READY' | 'DELIVERED' | 'CANCELLED';

export interface PlaceOrder {
  name: string;
  phone: string;
  fulfilment: Fulfilment;
  zone?: string;
  address?: string;
  notes?: string;
  currency: Currency;
  lines: { variantId: string; quantity: number }[];
  website: string;
}

export interface Order {
  number: number;
  token: string;
  status: OrderStatus;
  fulfilment: Fulfilment;
  zone: { code: string; name: string } | null;
  name: string;
  phone: string;
  address: string | null;
  notes: string | null;
  currency: Currency;
  lines: { title: string; size: string | null; quantity: number; unitPrice: Price; total: Price }[];
  subtotal: Price;
  deliveryFee: Price | null;
  total: Price;
  createdAt: string;
  events: { status: OrderStatus; at: string }[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1/store${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK');
  }
  const json = (await response.json().catch(() => ({}))) as {
    data?: T;
    error?: { code: string; details?: Record<string, unknown> };
  };
  if (!response.ok) {
    throw new ApiError(response.status, json.error?.code ?? 'NETWORK', json.error?.details ?? {});
  }
  return json.data as T;
}

export const api = {
  catalogue: async () => call<Catalogue>('/catalogue'),
  info: async () => call<Info>('/info'),
  product: async (slug: string) => call<Product>(`/products/${encodeURIComponent(slug)}`),
  cart: async (lines: { variantId: string; quantity: number }[]) =>
    call<{ lines: CartLine[]; dollars: boolean }>('/cart', { lines }),
  placeOrder: async (order: PlaceOrder) =>
    call<{ number: number; token: string }>('/orders', order),
  order: async (token: string) => call<Order>(`/orders/${encodeURIComponent(token)}`),
  track: async (number: string, phone: string) =>
    call<{ token: string }>('/orders/track', { number, phone }),
};

export const photoSrc = (id: string, size: 'full' | 'thumb' = 'thumb') =>
  `/api/v1/store/photos/${id}?size=${size}`;

// ─── Money: strings and BigInt, never a float ──────────────────────────────────────────────

/** Digits grouped by thousands, from the string itself. */
function grouped(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** "6,100 ل.س" or "50 $"; the pound shows its decimals only when it has them. */
export function formatPrice(price: Price, currency: Currency): string {
  if (currency === 'USD' && price.usd !== null) {
    return `${grouped(price.usd.slice(0, -2) || '0')} $`;
  }
  const minor = price.syp.padStart(3, '0');
  const whole = grouped(minor.slice(0, -2).replace(/^0+(?=\d)/, ''));
  const cents = minor.slice(-2).replace(/0+$/, '');
  return `${whole}${cents ? `.${cents}` : ''} ل.س`;
}

export const ZERO: Price = { syp: '0', usd: '0' };

/** a + b, in both currencies; the dollar side is lost if either has none. */
export function addPrices(a: Price, b: Price): Price {
  return {
    syp: (BigInt(a.syp) + BigInt(b.syp)).toString(),
    usd: a.usd === null || b.usd === null ? null : (BigInt(a.usd) + BigInt(b.usd)).toString(),
  };
}

export function timesPrice(p: Price, n: number): Price {
  return {
    syp: (BigInt(p.syp) * BigInt(n)).toString(),
    usd: p.usd === null ? null : (BigInt(p.usd) * BigInt(n)).toString(),
  };
}

// ─── Phones ────────────────────────────────────────────────────────────────────────────────

/** Arabic and Persian digits as 0–9. */
export function westernDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/** The server's rule (orders.schema.ts): 09…, +963 9…, 00963 9… are all one Syrian mobile. */
export function isSyrianMobile(text: string): boolean {
  const local = westernDigits(text)
    .replace(/\D/g, '')
    .replace(/^(00963|963|0)/, '');
  return /^9\d{8}$/.test(local);
}

/** 963933000000 → 0933 000 000, for showing a number the server stored. */
export function localPhone(international: string): string {
  const local = `0${international.replace(/^963/, '')}`;
  return local.length === 10
    ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`
    : local;
}

// ─── Errors, in words ──────────────────────────────────────────────────────────────────────

export function errorText(error: unknown): string {
  if (!(error instanceof ApiError) || error.code === 'NETWORK') {
    return 'تعذّر الاتصال. تأكّد من اتصالك بالإنترنت وحاول مرة أخرى.';
  }
  switch (error.code) {
    case 'PRODUCT_NOT_FOUND':
      return 'هذه القطعة لم تعد معروضة في المتجر.';
    case 'ORDER_NOT_FOUND':
      return 'لم نجد هذا الطلب. تأكّد من الرابط أو من رقم الطلب ورقم الموبايل.';
    case 'RATE_LIMITED':
      return 'طلبات كثيرة متتالية. انتظر دقيقة ثم حاول مرة أخرى.';
    case 'OUT_OF_STOCK':
      return 'نفدت بعض القطع في سلتك قبل إتمام الطلب. راجع السلة ثم أعد المحاولة.';
    case 'PIECE_NOT_SOLD':
      return 'بعض القطع في سلتك لم تعد معروضة للبيع. راجع السلة ثم أعد المحاولة.';
    case 'ZONE_NOT_SERVED':
      return 'لا نوصل إلى هذه المحافظة حالياً. اختر محافظة أخرى أو الاستلام من الفرع.';
    case 'PICKUP_NOT_OFFERED':
      return 'الاستلام من الفرع غير متاح حالياً. اختر التوصيل إلى العنوان.';
    default:
      return 'حدث خطأ غير متوقع. حاول مرة أخرى بعد قليل.';
  }
}
