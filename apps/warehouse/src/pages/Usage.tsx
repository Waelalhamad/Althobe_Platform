import { Alert, Card, EmptyState, Field, PageTitle, Select } from '@althobe/ui/components';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { api, type UsageReport, type UsageSuggestion, type UsageSummary } from '../api';
import { errorCodeText, errorText, formatQuantity, SESSION_KIND } from '../format';
import { PAGES } from '../help';
import { AGENT_ERRORS } from '../print-agent';

const route = getRouteApi('/app/usage');

/** What people call each page; a new page without a name here shows its address. */
const PAGE_NAME: Record<string, string> = {
  '/': 'الرئيسية',
  '/stock': 'عمل المخزون',
  '/settings': 'الإعدادات',
  '/settings/printers': 'الطابعات',
  '/settings/loyalty': 'العضوية والنقاط',
  '/settings/store': 'المتجر الإلكتروني',
  '/settings/sham-cash': 'شام كاش',
  '/members': 'الأعضاء',
  '/members/$memberId': 'صفحة عضو',
  '/products': 'التصنيفات والمنتجات',
  '/products/$productId': 'صفحة منتج',
  '/categories/$categoryId': 'صفحة تصنيف',
  '/options': 'الخيارات',
  '/photos': 'صور المنتجات',
  '/adjustments': 'طلبات التعديل',
  '/gifts': 'الهدايا',
  '/hiring': 'التوظيف',
  '/hiring/applications/$applicationId': 'طلب توظيف',
  '/shipments': 'الشحنات',
  '/labels': 'الملصقات',
  '/balances': 'الأرصدة',
  '/sessions/$sessionId': 'المسح (استلام ونقل)',
  '/sessions/$sessionId/waybill': 'البوليصة',
  '/stocktakes': 'الجرد',
  '/stocktakes/$stocktakeId': 'عدّ الجرد',
  '/movements': 'السجل',
  '/reports': 'تقرير المخزون',
  '/users': 'المستخدمون',
  '/usage': 'استخدام المنصة',
  '/locations': 'المواقع',
  '/shelves': 'الرفوف',
  '/pricing': 'تسعير المحل',
  '/costs': 'تعديل الكلفة',
  '/rates': 'أسعار الصرف',
  '/account': 'حسابي',
  '/help': 'المساعدة',
  '/finance': 'الصناديق',
  '/finance/new': 'سند جديد',
  '/finance/entries': 'القيود',
  '/finance/entries/$entryId': 'قيد',
  '/finance/accounts': 'دليل الحسابات',
  '/finance/accounts/$accountId': 'كشف حساب',
  '/finance/reports': 'الأرباح والتقارير',
  '/finance/close': 'إقفال الشهر',
  '/finance/parties': 'الموردون والزبائن',
  '/finance/parties/$partyId': 'صفحة مورد أو زبون',
  '/finance/payroll': 'الرواتب والسلف',
  '/finance/payroll/$runId': 'كشف رواتب',
  '/finance/employees/$employeeId': 'صفحة موظف',
  '/pos': 'نقطة البيع',
  '/pos/return': 'آخر الفواتير: إلغاء، تعديل، إرجاع',
  '/recode': 'بدّل الكود',
  '/pos/receipts/$saleId': 'فاتورة',
  '/pos/shifts': 'الورديات والفواتير',
  '/pos/shifts/$shiftId': 'وردية',
  '/orders': 'الطلبات',
  '/orders/$orderId': 'طلب',
};
const pageName = (page: string) => PAGE_NAME[page] ?? page;

const printText = (code: string) =>
  code === 'NOT_SET_UP'
    ? 'جهاز ما عليه طابعة جاهزة — انفتحت طباعة المتصفح'
    : (AGENT_ERRORS[code] ?? AGENT_ERRORS.PRINT_FAILED!);
const codeText = (code: string) =>
  code === 'APP_CRASH' ? 'عطل بالصفحة نفسها' : errorCodeText(code);

/** What was seen, and what to do about it. */
function advice(s: UsageSuggestion): { title: string; text: string } {
  const n = formatQuantity(s.count);
  switch (s.key) {
    case 'SHARED_ACCOUNT':
      return {
        title: `حساب «${s.about}» مستخدم على ${n} أجهزة`,
        text: 'اعمل حساب لكل موظف من «المستخدمون»، لنعرف مين محتاج مساعدة ومين عمل شو.',
      };
    case 'LEFT_OPEN':
      return {
        title: `${n} من ${formatQuantity(s.of ?? 0)} عملية انفتحت وما اكتملت`,
        text: 'يلي فيها قطع لازم تتأكد أو تنلغى من «عمل المخزون»، لأن قطعها مو محسوبة. الفاضية ما بتأثر.',
      };
    case 'CORRECTIONS':
      return {
        title: `${n} تصحيح «فرق جرد» بالإيد`,
        text: 'كل تصحيح بينحسب خسارة أو ربح. إذا السبب كود غلط، استعملوا «بدّل الكود» من «عمل المخزون».',
      };
    case 'TYPED':
      return {
        title: `${n} كمية انكتبت بالإيد بدل المسح`,
        text: 'اسأل ليش: ملصق ما بينقرا، ولا كميات كبيرة من نفس القطعة؟',
      };
    case 'ERROR':
      return {
        title: `رسالة طلعت ${n} مرات`,
        text: `«${codeText(s.about ?? '')}»`,
      };
    case 'PRINT':
      return {
        title: `الطباعة ما مشيت ${n} مرات`,
        text: `أكتر سبب: ${printText(s.about ?? '')}`,
      };
    case 'NO_RESULT':
      return {
        title: `${n} مرات بحث بدون نتيجة`,
        text: `بصفحة «${pageName(s.about ?? '')}». اسأل الموظفين شو كانوا عم يدوّروا.`,
      };
  }
}

const dayMonth = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'numeric',
  timeZone: 'UTC',
});
function weekName(week: string): string {
  const from = new Date(`${week}T00:00:00Z`);
  const to = new Date(from.getTime() + 6 * 86_400_000);
  return `${dayMonth.format(from)} – ${dayMonth.format(to)}`;
}
const lastSeen = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Damascus',
});

/** One row per message and page; the requests behind it only on hover. */
function byMessage(errors: UsageSummary['errors']) {
  const rows = new Map<string, { text: string; page: string; count: number; actions: string[] }>();
  for (const e of errors) {
    const text = codeText(e.code);
    const row = rows.get(`${text} ${e.page}`) ?? { text, page: e.page, count: 0, actions: [] };
    row.count += e.count;
    if (e.action) row.actions.push(e.action);
    rows.set(`${text} ${e.page}`, row);
  }
  return [...rows.values()].sort((a, b) => b.count - a.count);
}

const total = (rows: { count: number }[]) => rows.reduce((n, r) => n + r.count, 0);
const leftOpen = (s: UsageSummary) => s.sessions.reduce((n, k) => n + k.left, 0);

function Figure({ label, now, before }: { label: string; now: number; before: number | null }) {
  return (
    <Card>
      <div className="text-sm text-ink-muted">{label}</div>
      <div className="tabular text-2xl font-bold">{formatQuantity(now)}</div>
      <div className="tabular text-sm text-ink-muted">
        {before === null
          ? 'ما في أسبوع قبله للمقارنة'
          : `الأسبوع يلي قبله: ${formatQuantity(before)}`}
      </div>
    </Card>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead className="bg-blush text-sm text-ink-muted">
          <tr>
            {head.map((h) => (
              <th key={h} className="p-3 text-start">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="mb-4 p-0">
      <h2 className="p-3 text-lg font-bold">{title}</h2>
      {children}
    </Card>
  );
}
const Nothing = ({ children }: { children: ReactNode }) => (
  <p className="p-3 pt-0 text-ink-muted">{children}</p>
);

/** استخدام المنصة (ADR-031): which pages are used, where work gets stuck, what to improve first. */
export function UsagePage() {
  const { week } = route.useSearch();
  const navigate = useNavigate();
  const { data, error } = useQuery({
    queryKey: ['usage', week ?? 'now'],
    queryFn: async () => api.usageReport(week),
    placeholderData: (before) => before,
  });

  return (
    <>
      <PageTitle intro={PAGES.usage}>استخدام المنصة</PageTitle>
      {error && <Alert>{errorText(error)}</Alert>}
      {!data && !error && <p className="text-ink-muted">جارٍ التحميل…</p>}
      {data && (
        <>
          <div className="mb-4 max-w-xs">
            <Field label="الأسبوع (سبت لجمعة)">
              <Select
                value={data.current.week}
                onChange={(e) => void navigate({ to: '/usage', search: { week: e.target.value } })}
              >
                {data.weeks.map((w, i) => (
                  <option key={w} value={w}>
                    {weekName(w)}
                    {i === 0 ? ' (هالأسبوع، لسا ما خلص)' : ''}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Report report={data} />
        </>
      )}
    </>
  );
}

function Report({ report }: { report: UsageReport }) {
  const { current: now, previous, suggestions } = report;
  const most = Math.max(1, ...now.pages.map((p) => p.views));
  const recordedBefore = (n: number) => (previous.recorded ? n : null);
  const stuck = now.errors.length + now.prints.length + now.noResults.length > 0;

  return (
    <>
      {!now.recorded && (
        <div className="mb-4">
          <Alert tone="warn">
            بهالأسبوع ما كان التسجيل شغّال، فبيظهر شغل المخزون بس: الاستلام والنقل والتصحيحات.
          </Alert>
        </div>
      )}

      <h2 className="mb-2 text-lg font-bold">أهم شي نحسّنه</h2>
      {suggestions.length === 0 ? (
        <Card className="mb-6 text-ink-muted">ما في شي لافت بهالأسبوع.</Card>
      ) : (
        <ol className="mb-6 grid gap-3 md:grid-cols-3">
          {suggestions.map((s, i) => {
            const { title, text } = advice(s);
            return (
              <li key={`${s.key}-${s.about ?? ''}`}>
                <Card className="h-full border-brand">
                  <div className="tabular mb-1 font-bold">
                    {i + 1}. {title}
                  </div>
                  <p className="text-ink-muted">{text}</p>
                </Card>
              </li>
            );
          })}
        </ol>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure label="صفحات انفتحت" now={now.views} before={recordedBefore(previous.views)} />
        <Figure
          label="دقايق استخدام فعلي"
          now={now.minutes}
          before={recordedBefore(previous.minutes)}
        />
        <Figure
          label="رسائل خطأ"
          now={total(now.errors)}
          before={recordedBefore(total(previous.errors))}
        />
        <Figure label="عمليات ما اكتملت" now={leftOpen(now)} before={leftOpen(previous)} />
      </div>

      {now.recorded && (
        <Section title="الصفحات">
          <Table head={['الصفحة', 'مرات الفتح', 'دقايق', 'أجهزة']}>
            {now.pages.map((p) => (
              <tr key={p.page} className="border-t border-stone">
                <td className="p-3 font-medium">{pageName(p.page)}</td>
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <span className="tabular w-10 font-bold">{formatQuantity(p.views)}</span>
                    <span
                      aria-hidden
                      className="h-3 rounded-e bg-brand"
                      style={{ width: `${(p.views / most) * 10}rem` }}
                    />
                  </div>
                </td>
                <td className="tabular p-3">{formatQuantity(p.minutes)}</td>
                <td className="tabular p-3">{formatQuantity(p.devices)}</td>
              </tr>
            ))}
          </Table>
        </Section>
      )}

      {now.recorded && (
        <Section title="وين الشغل بيعلق">
          {!stuck ? (
            <Nothing>ولا رسالة خطأ، ولا مشكلة طباعة.</Nothing>
          ) : (
            <Table head={['شو صار', 'وين', 'مرات']}>
              {byMessage(now.errors).map((e) => (
                <tr
                  key={`${e.text}-${e.page}`}
                  className="border-t border-stone"
                  title={e.actions.join('\n') || undefined}
                >
                  <td className="p-3">{e.text}</td>
                  <td className="p-3">{pageName(e.page)}</td>
                  <td className="tabular p-3 font-bold">{formatQuantity(e.count)}</td>
                </tr>
              ))}
              {now.prints.map((p) => (
                <tr key={`print-${p.code}`} className="border-t border-stone">
                  <td className="p-3">{printText(p.code)}</td>
                  <td className="p-3">الطباعة</td>
                  <td className="tabular p-3 font-bold">{formatQuantity(p.count)}</td>
                </tr>
              ))}
              {now.noResults.map((r) => (
                <tr key={`search-${r.page}`} className="border-t border-stone">
                  <td className="p-3">بحث ما طلّع نتيجة</td>
                  <td className="p-3">{pageName(r.page)}</td>
                  <td className="tabular p-3 font-bold">{formatQuantity(r.count)}</td>
                </tr>
              ))}
            </Table>
          )}
        </Section>
      )}

      <Section title="عمليات المسح">
        {now.sessions.length === 0 ? (
          <EmptyState title="ما في عمليات بهالأسبوع">
            الاستلام والنقل والمرتجع والهدايا بيظهروا هون بس ينفتحوا.
          </EmptyState>
        ) : (
          <Table head={['العملية', 'انفتحت', 'اكتملت', 'انلغت', 'انتركت مفتوحة']}>
            {now.sessions.map((s) => (
              <tr key={s.kind} className="border-t border-stone">
                <td className="p-3 font-medium">{SESSION_KIND[s.kind]}</td>
                <td className="tabular p-3">{formatQuantity(s.opened)}</td>
                <td className="tabular p-3">{formatQuantity(s.done)}</td>
                <td className="tabular p-3">{formatQuantity(s.cancelled)}</td>
                <td className="tabular p-3 font-bold">
                  {formatQuantity(s.left)}
                  {s.leftEmpty > 0 && (
                    <span className="font-normal text-ink-muted">
                      {' '}
                      (منها {formatQuantity(s.leftEmpty)} فاضية)
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
        <p className="tabular border-t border-stone p-3 text-ink-muted">
          قطع انمسحت: {formatQuantity(now.scans)} · كميات انكتبت بالإيد: {formatQuantity(now.typed)}{' '}
          · تصحيحات «فرق جرد»: {formatQuantity(now.corrections)}
        </p>
      </Section>

      {now.recorded && (
        <Section title="الحسابات والأجهزة">
          <Table head={['الحساب', 'صفحات', 'دقايق', 'رسائل خطأ', 'أجهزة']}>
            {now.people.map((p, i) => (
              <tr key={i} className="border-t border-stone">
                <td className="p-3 font-medium">{p.name}</td>
                <td className="tabular p-3">{formatQuantity(p.views)}</td>
                <td className="tabular p-3">{formatQuantity(p.minutes)}</td>
                <td className="tabular p-3">{formatQuantity(p.errors)}</td>
                <td className="tabular p-3">{formatQuantity(p.devices)}</td>
              </tr>
            ))}
          </Table>
          <div className="mt-4">
            <Table head={['الجهاز', 'الحساب', 'دقايق', 'آخر استخدام']}>
              {now.devices.map((d, i) => (
                <tr key={i} className="border-t border-stone">
                  <td className="p-3 font-medium">
                    <span dir="ltr">{d.device}</span>
                  </td>
                  <td className="p-3">{d.name}</td>
                  <td className="tabular p-3">{formatQuantity(d.minutes)}</td>
                  <td className="tabular p-3">
                    <span dir="ltr">{lastSeen.format(new Date(d.lastAt))}</span>
                  </td>
                </tr>
              ))}
            </Table>
          </div>
        </Section>
      )}
    </>
  );
}
