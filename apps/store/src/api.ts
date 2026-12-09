// The store's whole API (ADR-024): the catalogue, one product, and photos. Public, no session.
// Money arrives as minor units in strings (docs/api.md).

export interface Price {
  /** Syrian pounds, minor units. */
  syp: string;
  /** Whole dollars in cents; null while the owner has set no rate. */
  usd: string | null;
}

export interface Card {
  slug: string;
  title: string;
  category: { id: string; name: string };
  photoId: string | null;
  price: Price;
  priceFrom: boolean;
  available: boolean;
}

export interface Catalogue {
  whatsapp: string | null;
  dollars: boolean;
  categories: { id: string; name: string; count: number }[];
  products: Card[];
}

export type Availability = 'IN' | 'FEW' | 'OUT';

export interface Size {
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
  category: { id: string; name: string };
  options: { group: string; value: string }[];
  photos: { id: string; width: number; height: number }[];
  price: Price;
  sizes: Size[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`/api/v1/store${path}`);
  const json = (await response.json().catch(() => ({}))) as { data?: T; error?: { code: string } };
  if (!response.ok) throw new ApiError(response.status, json.error?.code ?? 'NETWORK');
  return json.data as T;
}

export const api = {
  catalogue: async () => get<Catalogue>('/catalogue'),
  product: async (slug: string) => get<Product>(`/products/${encodeURIComponent(slug)}`),
};

export const photoSrc = (id: string, size: 'full' | 'thumb' = 'thumb') =>
  `/api/v1/store/photos/${id}?size=${size}`;

export type Currency = 'SYP' | 'USD';

/** Digits grouped by thousands, from the string itself: money never passes through a float. */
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

export function errorText(error: unknown): string {
  if (!(error instanceof ApiError)) return 'ما قدرنا نوصل. تأكد من الإنترنت وجرّب مرة تانية.';
  if (error.code === 'PRODUCT_NOT_FOUND') return 'هالقطعة ما عادت موجودة بالمتجر.';
  if (error.code === 'RATE_LIMITED') return 'طلبات كتير ورا بعض. استنى دقيقة وجرّب.';
  return 'صار خطأ. جرّب مرة تانية بعد شوي.';
}
