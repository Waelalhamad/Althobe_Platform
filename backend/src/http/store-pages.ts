import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { StoreProduct, StoreService } from '../modules/store/store.service.js';

// كشخة's online store (ADR-024) is a single-page app, but search engines and WhatsApp previews
// read the HTML as sent. So the server writes each address's title, description, image and
// product data into the page between the <!--seo--> markers, and serves sitemap.xml and
// robots.txt. Everything else is the app's.

const SEO = /<!--seo-->[\s\S]*?<!--\/seo-->/;
const NAME = 'كشخة';
const HOME_TITLE = 'كشخة — الثوب العربي الأصيل في سوريا';
const HOME_DESCRIPTION =
  'تسوّق ثياب وأطقم كشخة أونلاين: اختر القياس، والتوصيل لكل المحافظات السورية، والدفع عند الاستلام.';

export interface StorePagesOptions {
  dir: string;
  /** Domains that show the store at their root (kashkha.sy). */
  hosts: Set<string>;
  /** The canonical address of the store's home, e.g. https://kashkha.sy. */
  url?: string | undefined;
}

export function registerStorePages(
  app: FastifyInstance,
  store: StoreService,
  options: StorePagesOptions,
) {
  const shell = readFileSync(join(options.dir, 'index.html'), 'utf8');

  /** The store's home, without a trailing slash: its own domain, else /shop on this one. */
  const homeOf = (request: FastifyRequest) => {
    if (options.url) return options.url.replace(/\/$/, '');
    const host = request.host.split(':')[0]!.toLowerCase();
    const root = `${request.protocol}://${request.host}`;
    return options.hosts.has(host) ? root : `${root}/shop`;
  };
  const originOf = (home: string) => new URL(home).origin;

  app.get('/shop/robots.txt', async (request, reply) =>
    reply
      .type('text/plain; charset=utf-8')
      .send(`User-agent: *\nAllow: /\nSitemap: ${homeOf(request)}/sitemap.xml\n`),
  );

  app.get('/shop/sitemap.xml', async (request, reply) => {
    const home = homeOf(request);
    const urls = [
      `<url><loc>${xml(home)}/</loc></url>`,
      ...(await store.addresses()).map(
        (a) =>
          `<url><loc>${xml(`${home}/p/${encodeURIComponent(a.slug)}`)}</loc>` +
          `<lastmod>${a.updatedAt.toISOString()}</lastmod></url>`,
      ),
    ];
    return reply
      .type('application/xml; charset=utf-8')
      .header('cache-control', 'public, max-age=600')
      .send(
        `<?xml version="1.0" encoding="UTF-8"?>\n` +
          `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>\n`,
      );
  });

  // The home and product pages by name: a bare folder is refused by the static files plugin.
  app.get('/shop', async (request, reply) => sendStorePage(request, reply));
  app.get('/shop/', async (request, reply) => sendStorePage(request, reply));
  app.get('/shop/p/:slug', async (request, reply) => sendStorePage(request, reply));

  return sendStorePage;

  /** The page for any store address, with its own head. */
  async function sendStorePage(request: FastifyRequest, reply: FastifyReply) {
    const home = homeOf(request);
    const path = request.url.split('?')[0]!.replace(/^\/shop/, '') || '/';
    const match = /^\/p\/([^/]+)\/?$/.exec(path);
    let head: string;
    let status = 200;

    if (match) {
      const slug = safeDecode(match[1]!);
      const product = slug ? await store.product(slug).catch(() => null) : null;
      if (product) {
        head = productHead(product, home);
      } else {
        status = 404;
        head = tags({ title: `غير موجود | ${NAME}`, description: HOME_DESCRIPTION, noindex: true });
      }
    } else if (path === '/' || path === '') {
      head = tags({
        title: HOME_TITLE,
        description: HOME_DESCRIPTION,
        canonical: `${home}/`,
        image: `${home}/og.png`,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'Store',
          name: NAME,
          url: `${home}/`,
          logo: `${home}/kashkha-logo.svg`,
          areaServed: 'SY',
          paymentAccepted: 'Cash',
          ...(store.whatsapp ? { telephone: `+${store.whatsapp}` } : {}),
        },
      });
    } else {
      status = 404;
      head = tags({ title: `غير موجود | ${NAME}`, description: HOME_DESCRIPTION, noindex: true });
    }

    function productHead(p: StoreProduct, base: string) {
      const url = `${base}/p/${encodeURIComponent(p.slug)}`;
      const image = p.photos[0]
        ? `${originOf(base)}/api/v1/store/photos/${p.photos[0].id}`
        : `${base}/og.png`;
      const price = pounds(p.price.syp);
      const anyLeft = p.sizes.some((s) => s.availability !== 'OUT');
      return tags({
        title: `${p.title} | ${NAME}`,
        description: (
          p.description ??
          `${p.title} من ${NAME} بسعر ${price} ل.س. توصيل لكل المحافظات السورية والدفع عند الاستلام.`
        ).slice(0, 200),
        canonical: url,
        image,
        type: 'product',
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: p.title,
          ...(p.description ? { description: p.description } : {}),
          image: p.photos.map((ph) => `${originOf(base)}/api/v1/store/photos/${ph.id}`),
          brand: { '@type': 'Brand', name: NAME },
          category: p.category.name,
          offers: {
            '@type': 'Offer',
            url,
            priceCurrency: 'SYP',
            price: decimal(p.price.syp),
            availability: `https://schema.org/${anyLeft ? 'InStock' : 'OutOfStock'}`,
          },
        },
      });
    }

    return reply
      .code(status)
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-cache')
      .send(shell.replace(SEO, head));
  }
}

interface HeadTags {
  title: string;
  description: string;
  canonical?: string;
  image?: string;
  type?: string;
  noindex?: boolean;
  jsonLd?: object;
}

function tags(t: HeadTags): string {
  const lines = [
    `<title>${html(t.title)}</title>`,
    `<meta name="description" content="${html(t.description)}" />`,
    `<meta property="og:site_name" content="${NAME}" />`,
    `<meta property="og:locale" content="ar_SY" />`,
    `<meta property="og:title" content="${html(t.title)}" />`,
    `<meta property="og:description" content="${html(t.description)}" />`,
    `<meta property="og:type" content="${t.type ?? 'website'}" />`,
  ];
  if (t.canonical) {
    lines.push(`<link rel="canonical" href="${html(t.canonical)}" />`);
    lines.push(`<meta property="og:url" content="${html(t.canonical)}" />`);
  }
  if (t.image) lines.push(`<meta property="og:image" content="${html(t.image)}" />`);
  if (t.noindex) lines.push('<meta name="robots" content="noindex" />');
  if (t.jsonLd) {
    // "<" escaped, so no text inside the data can close the script element.
    const json = JSON.stringify(t.jsonLd).replace(/</g, '\\u003c');
    lines.push(`<script type="application/ld+json">${json}</script>`);
  }
  return lines.join('\n    ');
}

function html(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const xml = html;

function safeDecode(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/** Minor units as a plain decimal: 1250050 → "12500.5". */
function decimal(minor: bigint): string {
  const whole = minor / 100n;
  const cents = minor % 100n;
  return cents === 0n
    ? whole.toString()
    : `${whole}.${cents.toString().padStart(2, '0')}`.replace(/0$/, '');
}

/** "12,500" or "12,500.5" for a description; never through a float. */
function pounds(minor: bigint): string {
  const [whole, cents] = decimal(minor).split('.');
  return BigInt(whole!).toLocaleString('en-US') + (cents ? `.${cents}` : '');
}
