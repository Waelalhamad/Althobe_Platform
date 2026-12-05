import { Card, PageTitle } from '@althobe/ui/components';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { PAGES } from '../help';
import { can, meQuery } from '../queries';

type To =
  | '/options'
  | '/locations'
  | '/rates'
  | '/users'
  | '/finance/accounts'
  | '/settings/loyalty'
  | '/settings/printers'
  | '/account'
  | '/help';

const ITEMS: { to: To; title: string; hint: string; anyOf?: string[] }[] = [
  {
    to: '/options',
    title: 'الخيارات',
    hint: 'القصّات والأقمشة والألوان والمقاسات',
    anyOf: ['products.write'],
  },
  {
    to: '/rates',
    title: 'أسعار الصرف',
    hint: 'الليرة السورية والتركية والدينار مقابل الدولار',
    anyOf: ['admin.rates.write'],
  },
  {
    to: '/locations',
    title: 'المواقع',
    hint: 'أسماء المخازن والمتجر',
    anyOf: ['admin.locations.write'],
  },
  {
    to: '/users',
    title: 'المستخدمون',
    hint: 'من يدخل النظام وما دوره',
    anyOf: ['admin.users.write'],
  },
  {
    to: '/settings/loyalty',
    title: 'العضوية والنقاط',
    hint: 'كم نقطة على كل دولار، وقديش بتسوى النقطة',
    anyOf: ['loyalty.settings'],
  },
  {
    to: '/finance/accounts',
    title: 'دليل الحسابات',
    hint: 'للمحاسب: أنواع المصاريف والصناديق',
    anyOf: ['accounting.close'],
  },
  {
    to: '/settings/printers',
    title: 'الطابعات',
    hint: 'تجهيز اللابتوب: الفواتير والملصقات والبوالص والكروت',
  },
  { to: '/account', title: 'حسابي', hint: 'كلمة المرور' },
  { to: '/help', title: 'المساعدة', hint: 'شرح الكلمات والصفحات' },
];

/** الإعدادات: everything set once and rarely touched, in one place, away from daily work. */
export function SettingsPage() {
  const { data: user } = useQuery(meQuery);
  return (
    <>
      <PageTitle intro={PAGES.settings}>الإعدادات</PageTitle>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ITEMS.filter((i) => !i.anyOf || i.anyOf.some((p) => can(user, p))).map((i) => (
          <Link key={i.to} to={i.to}>
            <Card className="flex min-h-24 flex-col justify-center hover:border-brand">
              <span className="text-lg font-bold">{i.title}</span>
              <span className="text-sm text-ink-muted">{i.hint}</span>
            </Card>
          </Link>
        ))}
      </div>
      <Card className="mt-6 max-w-3xl">
        <h2 className="mb-2 text-lg font-bold">خلفية سطح المكتب</h2>
        <p className="mb-3 text-ink-muted">
          خلفيتين بهوية الثوب العربي، بدقة 4K. نزّل وحدة ← كبسة يمين عليها ← «تعيين كخلفية لسطح
          المكتب».
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            ['/wallpapers/althobe-wallpaper-light.png', 'الفاتحة'],
            ['/wallpapers/althobe-wallpaper-red.png', 'الحمرا'],
          ].map(([src, name]) => (
            <a key={src} href={src} download className="block text-center text-brand underline">
              <img
                src={src}
                alt={`الخلفية ${name}`}
                className="mb-1 w-full rounded-lg border border-stone"
                loading="lazy"
              />
              تنزيل الخلفية {name}
            </a>
          ))}
        </div>
      </Card>
      <Card className="mt-6 max-w-3xl">
        <h2 className="mb-2 text-lg font-bold">السيستم كتطبيق على سطح المكتب</h2>
        <p className="mb-3 text-ink-muted">
          أيقونة الثوب العربي على سطح مكتب اللابتوب، بتفتح السيستم بنافذة لحاله متل أي برنامج.
        </p>
        <ol className="list-inside list-decimal space-y-1">
          <li>
            نزّل{' '}
            <a className="text-brand underline" href="/icons/althobe-desktop.bat" download>
              ملف أيقونة سطح المكتب
            </a>{' '}
            وشغّله مرة وحدة على اللابتوب (إذا حذّر ويندوز: «مزيد من المعلومات» ← «تشغيل على أي
            حال»).
          </li>
          <li>
            بتطلع أيقونة «الثوب العربي» على سطح المكتب. لتثبيتها بشريط المهام: افتحها، وكبسة يمين
            على أيقونتها تحت ← «تثبيت على شريط المهام».
          </li>
        </ol>
        <p className="mt-3 text-sm text-ink-muted">
          أو من Chrome أو Edge: القائمة ⋮ ← «تثبيت الثوب العربي» (أو «التطبيقات» ← «تثبيت هذا الموقع
          كتطبيق»). للأيقونة لحالها:{' '}
          <a className="text-brand underline" href="/icons/althobe.ico" download>
            althobe.ico
          </a>
          .
        </p>
      </Card>
    </>
  );
}
