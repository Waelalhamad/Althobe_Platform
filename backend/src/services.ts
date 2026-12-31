import type { Db } from './shared/db.js';
import type { PhotoStorage } from './shared/storage.js';
import { createAlertsService } from './modules/alerts/alerts.service.js';
import { createAccountingService } from './modules/accounting/accounting.service.js';
import { createHiringService } from './modules/hiring/hiring.service.js';
import { createGiftsService } from './modules/gifts/gifts.service.js';
import { createLoyaltyService } from './modules/loyalty/loyalty.service.js';
import { createPartiesService } from './modules/parties/parties.service.js';
import { createPayrollService } from './modules/payroll/payroll.service.js';
import { createOrdersService } from './modules/orders/orders.service.js';
import { createPricingService } from './modules/retail/pricing.service.js';
import { createRetailService } from './modules/retail/retail.service.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createCatalogueService } from './modules/catalogue/catalogue.service.js';
import { createPhotoService } from './modules/catalogue/photo.service.js';
import { createRatesService } from './modules/currency/rates.service.js';
import { createLocationsService } from './modules/locations/locations.service.js';
import { createCostsService } from './modules/inventory/costs.service.js';
import { createMissingPiecesService } from './modules/inventory/missing-pieces.service.js';
import { createInventoryService } from './modules/inventory/inventory.service.js';
import { createScanSessionService } from './modules/inventory/scan-session.service.js';
import { createShelvesService } from './modules/inventory/shelves.service.js';
import { createShipmentsService } from './modules/inventory/shipments.service.js';
import { createStocktakeService } from './modules/inventory/stocktake.service.js';
import { createStoreService } from './modules/store/store.service.js';
import { createUsageService } from './modules/usage/usage.service.js';

/** Composition root: the only place modules are wired together. No DI container needed. */
export function createServices(
  db: Db,
  options: {
    storage?: PhotoStorage | null;
    /** كشخة's online store (ADR-024): its WhatsApp number for «اطلب عبر واتساب». */
    storeWhatsapp?: string | null;
  } = {},
) {
  const catalogue = createCatalogueService(db);
  const locations = createLocationsService(db);
  const ledgerDeps = { catalogue, locations };
  const rates = createRatesService(db);
  const inventory = createInventoryService(db, ledgerDeps);
  const accounting = createAccountingService(db, { inventory, locations, rates });
  const scanSessions = createScanSessionService(db, ledgerDeps);
  const parties = createPartiesService(db, { accounting, scanSessions });
  const loyalty = createLoyaltyService(db, { accounting, storage: options.storage ?? null });
  const photos = createPhotoService(db, options.storage ?? null);

  const retail = createRetailService(db, {
    inventory,
    catalogue,
    locations,
    rates,
    accounting,
    parties,
    loyalty,
  });
  const store = createStoreService(
    db,
    { catalogue, photos, inventory, locations, rates },
    { whatsapp: options.storeWhatsapp ?? null },
  );

  const payroll = createPayrollService(db, { accounting });
  const shipments = createShipmentsService(db, ledgerDeps);

  return {
    auth: createAuthService(db),
    alerts: createAlertsService(db, {
      accounting,
      inventory,
      locations,
      parties,
      payroll,
      rates,
      retail,
      scanSessions,
      shipments,
    }),
    catalogue,
    photos,
    locations,
    rates,
    inventory,
    accounting,
    retail,
    pricing: createPricingService(db, { inventory, locations, rates }),
    parties,
    loyalty,
    gifts: createGiftsService(db, {
      scanSessions,
      inventory,
      catalogue,
      storage: options.storage ?? null,
    }),
    payroll,
    hiring: createHiringService(db, { storage: options.storage ?? null }),
    store,
    orders: createOrdersService(db, { store, inventory, retail, locations, catalogue }),
    scanSessions,
    shipments,
    shelves: createShelvesService(db, { locations }),
    missingPieces: createMissingPiecesService(db, { locations }),
    costs: createCostsService(db, ledgerDeps),
    stocktakes: createStocktakeService(db, ledgerDeps),
    usage: createUsageService(db, { scanSessions, inventory }),
  };
}

export type Services = ReturnType<typeof createServices>;
