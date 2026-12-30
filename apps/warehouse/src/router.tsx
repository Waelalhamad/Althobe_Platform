import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { AppLayout } from './layout';
import { AccountPage } from './pages/Account';
import { BalancesPage } from './pages/Balances';
import { StockHomePage } from './pages/Home';
import { SettingsPage } from './pages/Settings';
import { HomePage } from './pages/Today';
import { LoginPage } from './pages/Login';
import { MovementsPage } from './pages/Movements';
import { OptionsPage } from './pages/Options';
import { ProductDetailPage } from './pages/ProductDetail';
import { CategoriesPage } from './pages/Categories';
import { CategoryPage } from './pages/Category';
import { HelpPage } from './pages/Help';
import { ReportsPage } from './pages/Reports';
import { ScanSessionPage } from './pages/ScanSession';
import { StocktakePage } from './pages/Stocktake';
import { StocktakesPage } from './pages/Stocktakes';
import { LocationsPage } from './pages/Locations';
import { ShelvesPage } from './pages/Shelves';
import { RatesPage } from './pages/Rates';
import { UsagePage } from './pages/Usage';
import { UsersPage } from './pages/Users';
import { AccountsPage, StatementPage } from './pages/Accounts';
import { ClosePage } from './pages/Close';
import { EntriesPage, EntryPage } from './pages/Entries';
import { FinancePage } from './pages/Finance';
import { FinanceReportsPage, type ReportTab } from './pages/FinanceReports';
import { VoucherPage, type VoucherKind } from './pages/Voucher';
import { AdjustmentsPage } from './pages/Adjustments';
import { GiftsPage } from './pages/Gifts';
import { ApplicationPage, HiringPage } from './pages/Hiring';
import { ShipmentsPage } from './pages/Shipments';
import { PartiesPage, PartyPage } from './pages/Parties';
import { EmployeePage, PayrollPage, PayrollRunPage } from './pages/Payroll';
import { LoyaltySettingsPage, MemberPage, MembersPage } from './pages/Members';
import { PhotoImportPage } from './pages/PhotoImport';
import { PosPage } from './pages/Pos';
import { CostsPage } from './pages/Costs';
import { PricingPage } from './pages/Pricing';
import { PrintersPage } from './pages/Printers';
import { WaybillPage } from './pages/Waybill';
import { PosShiftPage, PosShiftsPage } from './pages/PosShifts';
import { ReceiptPage } from './pages/Receipt';
import { RecodePage } from './pages/Recode';
import { ReturnPage } from './pages/Return';
import { OrderPage, OrdersPage } from './pages/Orders';
import { ShamCashPage } from './pages/ShamCash';
import { StoreSettingsPage } from './pages/StoreSettings';
import { meQuery } from './queries';

interface RouterContext {
  queryClient: QueryClient;
}

const optionalString = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

const rootRoute = createRootRouteWithContext<RouterContext>()({ component: Outlet });

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
});

// Every other page requires a session; without one, go to login.
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ context }) => {
    try {
      await context.queryClient.ensureQueryData(meQuery);
    } catch {
      // TanStack Router's documented control flow: redirect() is a special object, not an Error.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw redirect({ to: '/login' });
    }
  },
  component: AppLayout,
});

const routes = [
  // «اليوم» for the owner; the till for a cashier; stock work for the warehouse.
  createRoute({ getParentRoute: () => appRoute, path: '/', component: HomePage }),
  createRoute({ getParentRoute: () => appRoute, path: '/stock', component: StockHomePage }),
  createRoute({ getParentRoute: () => appRoute, path: '/settings', component: SettingsPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/settings/printers',
    component: PrintersPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/settings/loyalty',
    component: LoyaltySettingsPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/settings/store',
    component: StoreSettingsPage,
  }),
  // The shop's wallet (ADR-036)
  createRoute({
    getParentRoute: () => appRoute,
    path: '/settings/sham-cash',
    component: ShamCashPage,
  }),
  createRoute({ getParentRoute: () => appRoute, path: '/members', component: MembersPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/members/$memberId',
    component: MemberPage,
  }),
  createRoute({ getParentRoute: () => appRoute, path: '/products', component: CategoriesPage }),
  // A folder of photos at once (ADR-033)
  createRoute({ getParentRoute: () => appRoute, path: '/photos', component: PhotoImportPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/categories/$categoryId',
    validateSearch: (search: Record<string, unknown>): { edit?: boolean } =>
      search.edit === true || search.edit === 'true' ? { edit: true } : {},
    component: CategoryPage,
  }),
  createRoute({ getParentRoute: () => appRoute, path: '/options', component: OptionsPage }),
  createRoute({ getParentRoute: () => appRoute, path: '/adjustments', component: AdjustmentsPage }),
  createRoute({ getParentRoute: () => appRoute, path: '/gifts', component: GiftsPage }),
  // Hiring for كشخة (ADR-023)
  createRoute({ getParentRoute: () => appRoute, path: '/hiring', component: HiringPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/hiring/applications/$applicationId',
    component: ApplicationPage,
  }),
  createRoute({ getParentRoute: () => appRoute, path: '/shipments', component: ShipmentsPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/products/$productId',
    component: ProductDetailPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/labels',
    validateSearch: (
      search: Record<string, unknown>,
    ): {
      categoryId?: string | undefined;
      productIds?: string | undefined;
      sessionId?: string | undefined;
    } => ({
      categoryId: optionalString(search.categoryId),
      // Comma-separated: the products ticked; none = all of the category.
      productIds: optionalString(search.productIds),
      // A confirmed receipt: its pieces, as many labels as came.
      sessionId: optionalString(search.sessionId),
    }),
    // Loaded on demand: the barcode renderer is ~1 MB and only this page needs it.
    component: lazyRouteComponent(async () => import('./pages/Labels'), 'LabelsPage'),
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/balances',
    validateSearch: (search: Record<string, unknown>) => ({
      locationId: optionalString(search.locationId),
    }),
    component: BalancesPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/sessions/$sessionId',
    component: ScanSessionPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/sessions/$sessionId/waybill',
    component: WaybillPage,
  }),
  createRoute({ getParentRoute: () => appRoute, path: '/stocktakes', component: StocktakesPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/movements',
    validateSearch: (search: Record<string, unknown>) => ({
      variantId: optionalString(search.variantId),
      locationId: optionalString(search.locationId),
    }),
    component: MovementsPage,
  }),
  // «بدّل الكود» (ADR-032)
  createRoute({
    getParentRoute: () => appRoute,
    path: '/recode',
    validateSearch: (
      search: Record<string, unknown>,
    ): { locationId?: string | undefined; variantId?: string | undefined } => ({
      locationId: optionalString(search.locationId),
      variantId: optionalString(search.variantId),
    }),
    component: RecodePage,
  }),
  createRoute({ getParentRoute: () => appRoute, path: '/reports', component: ReportsPage }),
  createRoute({ getParentRoute: () => appRoute, path: '/users', component: UsersPage }),
  // How the platform is used (ADR-031), for the owner
  createRoute({
    getParentRoute: () => appRoute,
    path: '/usage',
    validateSearch: (search: Record<string, unknown>): { week?: string | undefined } => ({
      week: optionalString(search.week),
    }),
    component: UsagePage,
  }),
  createRoute({ getParentRoute: () => appRoute, path: '/locations', component: LocationsPage }),
  createRoute({ getParentRoute: () => appRoute, path: '/shelves', component: ShelvesPage }),
  createRoute({ getParentRoute: () => appRoute, path: '/pricing', component: PricingPage }),
  createRoute({ getParentRoute: () => appRoute, path: '/costs', component: CostsPage }),
  createRoute({ getParentRoute: () => appRoute, path: '/rates', component: RatesPage }),
  createRoute({ getParentRoute: () => appRoute, path: '/account', component: AccountPage }),
  createRoute({ getParentRoute: () => appRoute, path: '/help', component: HelpPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/stocktakes/$stocktakeId',
    component: StocktakePage,
  }),
  // Accounting (ADR-013)
  createRoute({ getParentRoute: () => appRoute, path: '/finance', component: FinancePage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/finance/new',
    validateSearch: (search: Record<string, unknown>): { kind: VoucherKind } => ({
      kind: (['RECEIPT', 'PAYMENT', 'TRANSFER', 'EXCHANGE', 'JOURNAL'] as const).includes(
        search.kind as VoucherKind,
      )
        ? (search.kind as VoucherKind)
        : 'RECEIPT',
    }),
    component: VoucherPage,
  }),
  createRoute({ getParentRoute: () => appRoute, path: '/finance/entries', component: EntriesPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/finance/entries/$entryId',
    component: EntryPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/finance/accounts',
    component: AccountsPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/finance/accounts/$accountId',
    component: StatementPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/finance/reports',
    validateSearch: (search: Record<string, unknown>): { tab: ReportTab } => ({
      tab: (['income', 'trial', 'balance', 'book'] as const).includes(search.tab as ReportTab)
        ? (search.tab as ReportTab)
        : 'income',
    }),
    component: FinanceReportsPage,
  }),
  createRoute({ getParentRoute: () => appRoute, path: '/finance/close', component: ClosePage }),
  // Suppliers and customers (ADR-016)
  createRoute({ getParentRoute: () => appRoute, path: '/finance/parties', component: PartiesPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/finance/parties/$partyId',
    component: PartyPage,
  }),
  // Payroll (ADR-015)
  createRoute({ getParentRoute: () => appRoute, path: '/finance/payroll', component: PayrollPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/finance/payroll/$runId',
    component: PayrollRunPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/finance/employees/$employeeId',
    component: EmployeePage,
  }),
  // Point of sale (ADR-014)
  createRoute({
    getParentRoute: () => appRoute,
    path: '/pos',
    // edit: a wrong sale put right on the till (ADR-041), and why.
    validateSearch: (
      search: Record<string, unknown>,
    ): { edit?: string | undefined; reason?: string | undefined } => ({
      edit: optionalString(search.edit),
      reason: optionalString(search.reason),
    }),
    component: PosPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/pos/receipts/$saleId',
    // print=true: straight from the till, the receipt prints at once.
    // pdf=true: the invoice to send opens at once (ADR-039).
    validateSearch: (search: Record<string, unknown>): { print: boolean; pdf?: boolean } => ({
      print: search.print === true || search.print === 'true',
      ...(search.pdf === true || search.pdf === 'true' ? { pdf: true } : {}),
    }),
    component: ReceiptPage,
  }),
  // إرجاع أو استبدال (ADR-032): with a sale already chosen, or to be found.
  createRoute({
    getParentRoute: () => appRoute,
    path: '/pos/return',
    validateSearch: (search: Record<string, unknown>): { saleId?: string | undefined } => ({
      saleId: optionalString(search.saleId),
    }),
    component: ReturnPage,
  }),
  createRoute({ getParentRoute: () => appRoute, path: '/pos/shifts', component: PosShiftsPage }),
  // كشخة's online orders (ADR-024)
  createRoute({ getParentRoute: () => appRoute, path: '/orders', component: OrdersPage }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/orders/$orderId',
    component: OrderPage,
  }),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/pos/shifts/$shiftId',
    component: PosShiftPage,
  }),
];

const routeTree = rootRoute.addChildren([loginRoute, appRoute.addChildren(routes)]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent' });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
