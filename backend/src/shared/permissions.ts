import { PermissionDeniedError } from './errors.js';

// The permission set from docs/security.md and docs/inventory.md. Code checks permissions,
// never role names.
export const PERMISSIONS = {
  inventory: {
    view: 'inventory.view',
    receive: 'inventory.receive',
    issue: 'inventory.issue',
    transfer: 'inventory.transfer',
    damage: 'inventory.damage',
    adjust: 'inventory.adjust',
    reserve: 'inventory.reserve',
    release: 'inventory.release',
    return: 'inventory.return',
    stocktakeCount: 'inventory.stocktake.count',
    stocktakeApply: 'inventory.stocktake.apply',
    costView: 'inventory.cost.view',
    // Developer report F-03: an adjustment past the limit waits for someone else to accept it.
    adjustApprove: 'inventory.adjust.approve',
  },
  products: {
    read: 'products.read',
    write: 'products.write',
  },
  // Selling prices (ADR-009, ADR-012). Everyone with products.read sees them; few may change them.
  prices: {
    write: 'prices.write',
  },
  // The books (ADR-013): read the ledger and reports; post vouchers and reversals; close a month
  // and edit the chart of accounts.
  accounting: {
    view: 'accounting.view',
    post: 'accounting.post',
    close: 'accounting.close',
  },
  // The store's point of sale (ADR-014): ring up sales and run one's own shift; refunds,
  // discounts and closing someone else's shift are for a manager. Putting a count or an opening
  // right afterwards (ADR-034) is for the owner and the accountant.
  retail: {
    sell: 'retail.sell',
    manage: 'retail.manage',
    correct: 'retail.correct',
  },
  // Payroll (ADR-015). employees.read sees who works here, not what they earn; payroll.manage
  // sees salaries and advances, keeps the employee list, and pays.
  employees: {
    read: 'employees.read',
  },
  payroll: {
    manage: 'payroll.manage',
  },
  // Suppliers and customers (ADR-016): read balances and statements; add them, pay and collect.
  parties: {
    read: 'parties.read',
    manage: 'parties.manage',
  },
  // Membership (ADR-021): register and look up members at the till; set the points rules and
  // adjust a member's points by hand.
  members: {
    manage: 'members.manage',
  },
  loyalty: {
    settings: 'loyalty.settings',
  },
  // Hiring for كشخة (ADR-023): write and publish jobs, read applications (personal data).
  hiring: {
    manage: 'hiring.manage',
  },
  // كشخة's online store (ADR-024): publish a product to the store, with its title and text.
  store: {
    publish: 'store.publish',
  },
  // Its orders: confirm, send, hand over and cancel them; the customer's name, phone and address.
  orders: {
    manage: 'orders.manage',
  },
  admin: {
    users: 'admin.users.write',
    // Renaming warehouses and the store.
    locations: 'admin.locations.write',
    // The exchange rates (ADR-012).
    rates: 'admin.rates.write',
    // «تراجع»: undo a manual adjustment or a damage write-off, exactly.
    undo: 'admin.undo',
    // Gifts (developer report F-06): only the owner gives them.
    gifts: 'admin.gifts',
    // The wallet customers' money goes to (ADR-036).
    wallet: 'admin.wallet.write',
    // «استخدام المنصة»: how the platform is used (ADR-031).
    usage: 'admin.usage',
  },
} as const;

type ValuesOf<T> = T[keyof T];
export type Permission = ValuesOf<{
  [K in keyof typeof PERMISSIONS]: ValuesOf<(typeof PERMISSIONS)[K]>;
}>;

export const ALL_PERMISSIONS: readonly Permission[] = Object.values(PERMISSIONS).flatMap(
  (group) => Object.values(group) as Permission[],
);

// Who is acting. Until authentication exists (Phase 2) callers build this directly; afterwards
// it comes from the session. How it is checked does not change.
export interface ActorContext {
  userId: string;
  permissions: ReadonlySet<Permission>;
  /** F-04: kept to one branch's stock (a Libya warehouse keeper); absent or null: every branch. */
  branch?: BranchCode | null;
}

/** Syria and Libya (F-04). Accounting's Branch is the same two codes. */
export type BranchCode = 'SY' | 'LY';

// Stock writes additionally carry an idempotency key, so a retried request never acts twice.
export interface WriteContext extends ActorContext {
  idempotencyKey: string;
}

/** Any one of these is enough; the first is the one named when none is held. */
export function assertAnyPermission(ctx: ActorContext, ...anyOf: [Permission, ...Permission[]]) {
  if (!anyOf.some((p) => ctx.permissions.has(p))) throw new PermissionDeniedError(anyOf[0]);
}

export function assertPermission(ctx: ActorContext, permission: Permission): void {
  if (!ctx.permissions.has(permission)) throw new PermissionDeniedError(permission);
}
