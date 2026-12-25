// API entry point. `pnpm dev` (watch) or `node dist/main.js` (production).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildServer } from './http/server.js';
import { createServices } from './services.js';
import { createDb, pingDb } from './shared/db.js';
import { createS3Storage } from './shared/storage.js';

const envFile = join(import.meta.dirname, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

// --practice: run against the separate practice database, so people can learn the scanner and
// printer without touching real stock (the ledger is append-only).
const practice = process.argv.includes('--practice');
if (practice) {
  if (!process.env.PRACTICE_DATABASE_URL) throw new Error('PRACTICE_DATABASE_URL is not set');
  process.env.DATABASE_URL = process.env.PRACTICE_DATABASE_URL;
  console.log('*** PRACTICE MODE: using the practice database, not real stock ***');
}

const production = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT ?? 3000);

const db = createDb();
// Practice photos go under practice/ in the same bucket, apart from the real ones.
const services = createServices(db, {
  storage: createS3Storage(process.env, practice ? 'practice/' : undefined),
  // كشخة's online store (ADR-024): «اطلب عبر واتساب» goes to this number; unset hides it.
  storeWhatsapp: process.env.STORE_WHATSAPP || null,
});
// The default chart of accounts (ADR-013): adds only what is missing, so it is safe every start.
const installed = await services.accounting.installChart();
if (installed) console.log(`accounting: installed ${installed} accounts`);

const app = await buildServer({
  services,
  staticDir: join(import.meta.dirname, '..', '..', 'apps', 'warehouse', 'dist'),
  careersDir: join(import.meta.dirname, '..', '..', 'apps', 'careers', 'dist'),
  // The careers page's own domain(s), comma-separated; until set it lives at /jobs/.
  careersHosts: (process.env.CAREERS_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean),
  careersUrl: process.env.CAREERS_URL || undefined,
  // The online store (ADR-024): /shop/ here, and / on its own domain(s) once set (kashkha.sy).
  storeDir: join(import.meta.dirname, '..', '..', 'apps', 'store', 'dist'),
  storeHosts: (process.env.STORE_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean),
  storeUrl: process.env.STORE_URL || undefined,
  secureCookies: production,
  practice,
  checkHealth: async () => pingDb(db),
  logger: true,
});

const shutdown = async () => {
  await app.close();
  await db.$disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

await app.listen({ port, host: production ? '0.0.0.0' : '127.0.0.1' });

// Membership (ADR-021, phase 3): expired points and birthday gifts, every few hours. Each run is
// idempotent, so a restart or a second instance does no harm.
const loyaltyDaily = async () => {
  try {
    const r = await services.loyalty.runDaily();
    if (r.expired.points || r.birthdays.points) app.log.info({ loyalty: r }, 'loyalty daily run');
  } catch (error) {
    app.log.error({ err: error }, 'loyalty daily run failed');
  }
};
setTimeout(() => void loyaltyDaily(), 60_000).unref();
setInterval(() => void loyaltyDaily(), 6 * 3_600_000).unref();

// How the platform is used (ADR-031): each finished week's numbers are kept, then events older than
// 90 days are deleted. Idempotent, like the run above.
const usageDaily = async () => {
  try {
    const r = await services.usage.runDaily();
    if (r.weeks || r.deleted) app.log.info({ usage: r }, 'usage daily run');
  } catch (error) {
    app.log.error({ err: error }, 'usage daily run failed');
  }
};
setTimeout(() => void usageDaily(), 90_000).unref();
setInterval(() => void usageDaily(), 6 * 3_600_000).unref();
