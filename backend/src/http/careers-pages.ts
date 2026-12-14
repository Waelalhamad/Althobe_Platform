import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { HiringService, PublicJobView } from '../modules/hiring/hiring.service.js';

// The careers page (ADR-023) is a single-page app, but WhatsApp, Facebook and Telegram read the
// HTML as sent when someone shares a link. So the server writes each address's title,
// description and share image between the <!--seo--> markers of the page's shell.

const SEO = /<!--seo-->[\s\S]*?<!--\/seo-->/;
const SITE = 'وظائف كشخة';
const HOME_TITLE = 'وظائف كشخة — انضمّ إلى فريقنا';
const HOME_DESCRIPTION = 'تصفّح الوظائف المتاحة في كشخة وقدّم طلبك عبر الإنترنت خلال دقائق.';
const WORK_TYPE = { FULL_TIME: 'دوام كامل', PART_TIME: 'دوام جزئي' } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/i;

export interface CareersPagesOptions {
  dir: string;
  /** Domains that show the careers page at their root (jobs.kashkha.sy). */
  hosts: Set<string>;
  /** The page's own address when it has one, e.g. https://jobs.kashkha.sy/. */
  url?: string | undefined;
}

export function registerCareersPages(
  app: FastifyInstance,
  hiring: HiringService,
  options: CareersPagesOptions,
) {
  const shell = readFileSync(join(options.dir, 'index.html'), 'utf8');

  /** The careers home, without a trailing slash: its own domain, else /jobs on this one. */
  const homeOf = (request: FastifyRequest) => {
    if (options.url && /^https?:\/\//.test(options.url)) return options.url.replace(/\/$/, '');
    const host = request.host.split(':')[0]!.toLowerCase();
    const root = `${request.protocol}://${request.host}`;
    return options.hosts.has(host) ? root : `${root}/jobs`;
  };

  // The home and job pages by name: a bare folder is refused by the static files plugin.
  app.get('/jobs', async (request, reply) => sendCareersPage(request, reply));
  app.get('/jobs/', async (request, reply) => sendCareersPage(request, reply));

  return sendCareersPage;

  /** The page for any careers address, with its own head. */
  async function sendCareersPage(request: FastifyRequest, reply: FastifyReply) {
    const home = homeOf(request);
    const image = `${home}/og.jpg`;
    const id = request.url
      .split('?')[0]!
      .replace(/^\/jobs\/?/, '')
      .replace(/\/$/, '');
    let head: string;
    let status = 200;
    if (!id) {
      head = tags({ title: HOME_TITLE, description: HOME_DESCRIPTION, url: `${home}/`, image });
    } else {
      // By id, or by the job's own address: jobs.kashkha.sy/model.
      const job =
        UUID.test(id) || SLUG.test(id) ? await hiring.openJob(id).catch(() => null) : null;
      if (job) {
        head = tags({
          title: `${job.title} | ${SITE}`,
          description: describe(job),
          url: `${home}/${job.slug ?? job.id}`,
          image,
        });
      } else {
        // A closed or unknown job: the app says so; the preview still looks like the brand.
        status = 404;
        head = tags({ title: HOME_TITLE, description: HOME_DESCRIPTION, image, noindex: true });
      }
    }
    return reply
      .code(status)
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-cache')
      .send(shell.replace(SEO, head));
  }
}

function describe(job: PublicJobView): string {
  return `${job.place} · ${WORK_TYPE[job.workType]}. قدّم طلبك الآن عبر صفحة وظائف كشخة.`;
}

interface HeadTags {
  title: string;
  description: string;
  image: string;
  url?: string;
  noindex?: boolean;
}

function tags(t: HeadTags): string {
  const lines = [
    `<title>${html(t.title)}</title>`,
    `<meta name="description" content="${html(t.description)}" />`,
    `<meta property="og:site_name" content="${SITE}" />`,
    `<meta property="og:locale" content="ar_SY" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${html(t.title)}" />`,
    `<meta property="og:description" content="${html(t.description)}" />`,
    `<meta property="og:image" content="${html(t.image)}" />`,
    `<meta property="og:image:type" content="image/jpeg" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${html(HOME_TITLE)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ];
  if (t.url) {
    lines.push(`<link rel="canonical" href="${html(t.url)}" />`);
    lines.push(`<meta property="og:url" content="${html(t.url)}" />`);
  }
  if (t.noindex) lines.push('<meta name="robots" content="noindex" />');
  return lines.join('\n    ');
}

function html(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
