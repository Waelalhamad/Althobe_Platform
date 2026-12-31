import { Alert as Note, Button, Card, ConfirmButton, useToast } from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { api, type OwnerAlert } from '../api';
import { errorText, formatMoney, formatQuantity } from '../format';
import { alertsQuery, can, meQuery } from '../queries';
import { Sheet } from './PayWays';

// «تنبيهات» (ADR-046): what needs the owner, said the moment they open the system, counted in the
// header everywhere, and listed on top of «اليوم». The server finds them; the words are here.

/** Serious ones are red: money or books that are surely wrong. */
const SERIOUS: OwnerAlert['kind'][] = [
  'WALLET_MONEY_ON_DRAWER',
  'BOX_NEGATIVE',
  'SHIFT_DIFFERENCE',
  'BOOKS_OFF',
  'PAYROLL_BOOKS_OFF',
];

const daysText = (n: number) =>
  n === 1 ? 'يوم' : n === 2 ? 'يومين' : n <= 10 ? `${n} أيام` : `${n} يوم`;

/** The problem in a line, what to do about it in another, and where that is done. */
function words(a: OwnerAlert): { title: ReactNode; todo: ReactNode; go: ReactNode } {
  const link = 'font-bold text-brand underline';
  switch (a.kind) {
    case 'WALLET_MONEY_ON_DRAWER':
      return {
        title: `${formatMoney(a.amount, a.currency)} مكتوب عليهم «شام كاش»، بس انسجّلوا بدرج المتجر`,
        todo: `${a.memo} (${a.date}). وين المصاري هلق؟`,
        go: (
          <Link to="/finance/entries/$entryId" params={{ entryId: a.entryId }} className={link}>
            شوف السند
          </Link>
        ),
      };
    case 'BOX_NEGATIVE':
      return {
        title: `${a.name} طالع بالناقص: ${formatMoney(a.amount, a.currency)}`,
        todo: 'ما في صندوق فيه أقل من صفر. في سند ناقص، أو انكتب على صندوق غلط.',
        go: (
          <Link to="/finance" className={link}>
            افتح الصناديق
          </Link>
        ),
      };
    case 'SHIFT_OLD':
      return {
        title: `وردية المتجر مفتوحة من ${daysText(a.days)}`,
        todo: 'عدّ الدرج وسكّرها. كل ما طوّلت، بيصعب تعرف الفرق من أي يوم.',
        go: (
          <Link to="/pos/shifts/$shiftId" params={{ shiftId: a.shiftId }} className={link}>
            افتح الوردية
          </Link>
        ),
      };
    case 'SHIFT_DIFFERENCE':
      return {
        title: `وردية تسكّرت وفيها فرق: ${a.cash
          .map(
            (c) =>
              `${c.difference.startsWith('-') ? 'ناقص' : 'زايد'} ${formatMoney(c.difference.replace('-', ''), c.currency)}`,
          )
          .join('، ')}`,
        todo: `تسكّرت ${new Date(a.closedAt).toLocaleString('ar-SY-u-nu-latn')}. إذا العدّ انكتب غلط، صحّحه من صفحتها.`,
        go: (
          <Link to="/pos/shifts/$shiftId" params={{ shiftId: a.shiftId }} className={link}>
            افتح الوردية
          </Link>
        ),
      };
    case 'BOOKS_OFF':
      return {
        title: 'قيمة المخزون بالدفاتر ما بتطابق المستودع',
        todo: 'هاد خطأ بالسيستم مو شغلك. خبّر المطوّر.',
        go: (
          <Link to="/finance" className={link}>
            شوف الفرق
          </Link>
        ),
      };
    case 'PAYROLL_BOOKS_OFF':
      return {
        title: 'السلف أو الرواتب بالدفاتر ما بتطابق صفحات الموظفين',
        todo: 'هاد خطأ بالسيستم مو شغلك. خبّر المطوّر.',
        go: (
          <Link to="/finance/payroll" className={link}>
            افتح الرواتب
          </Link>
        ),
      };
    case 'COST_UNKNOWN':
      return {
        title: `${formatQuantity(a.pieces)} قطعة داخلة بكلفة 1 $ تقريباً`,
        todo: `${a.products
          .slice(0, 4)
          .map((p) => `${p.name} (${p.pieces})`)
          .join(
            '، ',
          )}${a.products.length > 4 ? '…' : ''}. حط كلفتها الصح، وإلا الربح بيطلع أكبر من الحقيقة.`,
        go: (
          <Link to="/costs" className={link}>
            عدّل الكلفة
          </Link>
        ),
      };
    case 'SHIPMENT_LATE':
      return {
        title: `شحنة رقم ${a.number} لـ${a.to} بالطريق من ${daysText(a.days)}`,
        todo: `${formatQuantity(a.pieces)} قطعة${a.valueBase ? ` بـ ${formatMoney(a.valueBase)}` : ''}. إذا وصلت، لازم تتسجّل هونيك.`,
        go: (
          <Link to="/shipments" className={link}>
            افتح الشحنات
          </Link>
        ),
      };
    case 'SCANS_LEFT':
      return {
        title: `${a.sessions} استلام أو نقل فيهن قطع وما تأكّدوا`,
        todo: `${formatQuantity(a.pieces)} قطعة ما دخلت بالمخزون منهن. افتح كل واحد: أكّده، أو الغيه إذا انعاد مسحه.`,
        go: (
          <Link to="/stock" className={link}>
            افتح عمل المخزون
          </Link>
        ),
      };
    case 'UNPRICED':
      return {
        title: `${formatQuantity(a.variants)} صنف بالمتجر بلا سعر`,
        todo: 'الكاشير ما بيبيعهن لحتى ينحط السعر.',
        go: (
          <Link to="/products" className={link}>
            حط الأسعار
          </Link>
        ),
      };
    case 'RATE_MISSING':
      return {
        title: `سعر الصرف مو محطوط (${a.currencies.join('، ')})`,
        todo: 'بلاه ما بينحسب شي بهالعملة.',
        go: (
          <Link to="/rates" className={link}>
            حط السعر
          </Link>
        ),
      };
    case 'ADJUSTMENTS_WAITING':
      return {
        title: `${a.count} طلب تعديل مخزون ناطر موافقتك`,
        todo: 'ما بيتغيّر شي بالمخزون قبل ما تقرر.',
        go: (
          <Link to="/adjustments" className={link}>
            شوف الطلبات
          </Link>
        ),
      };
    case 'GOODS_WITHOUT_SUPPLIER':
      return {
        title: `بضاعة مستلمة بلا مورد: ${formatMoney(a.valueBase)}`,
        todo: 'سكّرها أو حدد مين المورد.',
        go: (
          <Link to="/finance/parties" className={link}>
            افتح الموردين
          </Link>
        ),
      };
    case 'PAY_UNPAID':
      return {
        title: `رواتب معتمدة وما اندفعت (${a.employees} موظف)`,
        todo: 'ادفعها من الصندوق، أو الغِ الكشف.',
        go: (
          <Link to="/finance/payroll" className={link}>
            افتح الرواتب
          </Link>
        ),
      };
    case 'PAY_SHEET_MISSING':
      return {
        title: `كشف رواتب شهر ${a.month} لسا ما انعمل`,
        todo: 'اعمله وراجعه قبل الدفع.',
        go: (
          <Link to="/finance/payroll" className={link}>
            افتح الرواتب
          </Link>
        ),
      };
  }
}

function AlertRow({ alert: a }: { alert: OwnerAlert }) {
  const { data: user } = useQuery(meQuery);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [key] = useState(() => crypto.randomUUID());
  const again = async () =>
    Promise.all(
      ['alerts', 'books', 'pos'].map(async (k) => queryClient.invalidateQueries({ queryKey: [k] })),
    );
  const dismiss = useMutation({
    mutationFn: async () => api.dismissAlert(a.key),
    onSuccess: again,
  });
  const move = useMutation({
    mutationFn: async () => {
      if (a.kind !== 'WALLET_MONEY_ON_DRAWER') return;
      await api.postVoucher(
        {
          kind: 'TRANSFER',
          fromBoxId: a.drawerId,
          toBoxId: a.walletId,
          amount: a.amount,
          memo: `تصحيح: انسجّل بالدرج وهو بشام كاش — ${a.memo}`,
        },
        key,
      );
    },
    onSuccess: async () => {
      toast('انتقل من الدرج لمحفظة شام كاش');
      await again();
    },
  });
  const { title, todo, go } = words(a);
  const serious = SERIOUS.includes(a.kind);
  const mayAnswer = can(user, 'accounting.post');
  const error = dismiss.error ?? move.error;
  return (
    <li
      className={`rounded-xl border-s-4 p-3 ${serious ? 'border-bad bg-bad-soft' : 'border-warn bg-warn-soft'}`}
    >
      <div className={`tabular text-lg font-bold ${serious ? 'text-bad' : 'text-ink'}`}>
        {title}
      </div>
      <div className="tabular">{todo}</div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {go}
        {mayAnswer && !a.until && a.kind === 'WALLET_MONEY_ON_DRAWER' && (
          <ConfirmButton
            variant="secondary"
            disabled={move.isPending}
            onConfirm={() => move.mutate()}
          >
            لسا بشام كاش — انقلها للمحفظة
          </ConfirmButton>
        )}
        {mayAnswer && !a.until && a.hide && (
          <Button variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
            {a.kind === 'WALLET_MONEY_ON_DRAWER'
              ? 'المصاري بالدرج، صح'
              : a.hide === 'FOREVER'
                ? 'شفتها، تمام'
                : 'ذكّرني بعد أسبوع'}
          </Button>
        )}
      </div>
      {error && (
        <div className="mt-2">
          <Note>{errorText(error)}</Note>
        </div>
      )}
    </li>
  );
}

const standing = (alerts: OwnerAlert[] | undefined) => (alerts ?? []).filter((a) => !a.until);

/** On top of «اليوم»: all of them, and those put off, folded. */
export function AlertsPanel() {
  const { data: alerts, isError } = useQuery(alertsQuery);
  if (isError) return <Note>ما قدرنا نفحص التنبيهات. حدّث الصفحة.</Note>;
  if (!alerts) return <p className="mb-6 text-ink-muted">عم نفحص إذا في شي بدو انتباهك…</p>;
  const now = standing(alerts);
  const later = alerts.filter((a) => a.until);
  return (
    <Card className="mb-6">
      <h2 className="mb-3 text-lg font-bold">
        {now.length > 0 ? `⚠ شو بدو انتباهك؟ (${now.length})` : 'شو بدو انتباهك؟'}
      </h2>
      {now.length === 0 ? (
        <p className="font-medium text-ok">✓ ولا شي، كله تمام</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {now.map((a) => (
            <AlertRow key={a.key} alert={a} />
          ))}
        </ul>
      )}
      {later.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-ink-muted">مأجّلة ({later.length})</summary>
          <ul className="mt-2 flex flex-col gap-2">
            {later.map((a) => (
              <AlertRow key={a.key} alert={a} />
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

/** «⚠ 5» in the header, on every page and at the till: it leads to «اليوم». */
export function AlertsBadge() {
  const { data: user } = useQuery(meQuery);
  const { data: alerts } = useQuery({ ...alertsQuery, enabled: can(user, 'accounting.view') });
  const count = standing(alerts).length;
  if (count === 0) return null;
  return (
    <Link
      to="/"
      aria-label={`${count} تنبيه`}
      className="tabular rounded-full bg-bad px-3 py-1.5 font-bold text-white ring-1 ring-white"
    >
      ⚠ {count}
    </Link>
  );
}

const SEEN = 'althobe.alertsSeen';
const today = () => new Date().toDateString();

/**
 * The warnings over the page, the first time the system is opened each day, and again when there is a
 * new one. Never over the till: the cashier has a customer in front of them, and the same account.
 */
export function AlertsAtOpening() {
  const { data: user } = useQuery(meQuery);
  const { data: alerts } = useQuery({ ...alertsQuery, enabled: can(user, 'accounting.view') });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const loaded = alerts !== undefined;
  const now = standing(alerts);
  // On opening a page, never in the middle of the work on one.
  useEffect(() => {
    if (pathname.startsWith('/pos')) setOpen(false);
    if (!user || !loaded || now.length === 0 || pathname.startsWith('/pos')) return;
    const seen = JSON.parse(localStorage.getItem(SEEN) ?? '{}') as {
      day?: string;
      user?: string;
      keys?: string[];
    };
    const known = seen.day === today() && seen.user === user.id ? (seen.keys ?? []) : [];
    if (now.some((a) => !known.includes(a.key))) setOpen(true);
  }, [pathname, loaded, user?.id]);
  const close = () => {
    localStorage.setItem(
      SEEN,
      JSON.stringify({ day: today(), user: user?.id, keys: now.map((a) => a.key) }),
    );
    setOpen(false);
  };
  if (!open) return null;
  return (
    <Sheet
      title={
        now.length > 0
          ? `⚠ ${now.length === 1 ? 'شغلة وحدة' : now.length === 2 ? 'شغلتين' : now.length <= 10 ? `${now.length} شغلات` : `${now.length} شغلة`} بدها انتباهك`
          : 'خلصت التنبيهات'
      }
    >
      {now.length === 0 && <p className="font-medium text-ok">✓ كله تمام</p>}
      {/* A link inside leads away: the warnings have been seen. */}
      <ul
        className="flex max-h-[65vh] flex-col gap-2 overflow-y-auto"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a')) close();
        }}
      >
        {now.map((a) => (
          <AlertRow key={a.key} alert={a} />
        ))}
      </ul>
      <Button size="lg" onClick={close}>
        شفتهن
      </Button>
    </Sheet>
  );
}
