import { ALL_PERMISSIONS, PERMISSIONS, type Permission } from '../../shared/permissions.js';

// docs/security.md → starting roles. A role is only a bundle of permissions; code never checks a
// role name. Role management in the UI arrives in Phase 3; until then roles are defined here.

const P = PERMISSIONS;
const inventoryAll = Object.values(P.inventory);

export const ROLES = {
  owner: ALL_PERMISSIONS,
  // docs/security.md: everything except admin.* — only the owner manages accounts — the salaries,
  // which only the owner and the accountant see (ADR-015), and correcting a drawer (ADR-034).
  manager: ALL_PERMISSIONS.filter(
    (p) => !p.startsWith('admin.') && !p.startsWith('payroll.') && p !== P.retail.correct,
  ),
  inventory_manager: [...inventoryAll, P.products.read, P.products.write],
  warehouse_keeper: [
    P.inventory.view,
    P.inventory.receive,
    P.inventory.issue,
    P.inventory.transfer,
    P.inventory.damage,
    P.inventory.return,
    P.inventory.stocktakeCount,
    P.products.read,
  ],
  // The store sells at the POS (ADR-014); scan sessions for sales and returns remain.
  store_staff: [
    P.inventory.view,
    P.inventory.issue,
    P.inventory.return,
    P.products.read,
    P.retail.sell,
    P.members.manage,
    P.orders.manage,
  ],
  accountant: [
    P.inventory.view,
    P.inventory.costView,
    P.products.read,
    P.accounting.view,
    P.accounting.post,
    P.employees.read,
    P.payroll.manage,
    P.parties.read,
    P.parties.manage,
    P.retail.correct,
  ],
} satisfies Record<string, readonly Permission[]>;

export type RoleName = keyof typeof ROLES;
export const ROLE_NAMES = Object.keys(ROLES) as RoleName[];

export function isRoleName(name: string): name is RoleName {
  return Object.hasOwn(ROLES, name);
}

export function permissionsFor(roles: readonly string[]): Set<Permission> {
  const permissions = new Set<Permission>();
  for (const role of roles) {
    if (isRoleName(role)) for (const p of ROLES[role]) permissions.add(p);
  }
  return permissions;
}
