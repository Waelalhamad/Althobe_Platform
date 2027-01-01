import { Card, Hint, PageTitle } from '@althobe/ui/components';
import { Link } from '@tanstack/react-router';
import { PAGES, TERMS, type TermKey } from '../help';

// Everything the "؟" hints say, plus what each page is for, in one place.

const PAGE_LIST = [
  { to: '/', name: 'اليوم', text: PAGES.today },
  { to: '/stock', name: 'عمل المخزون', text: PAGES.home },
  { to: '/pos', name: 'نقطة البيع', text: PAGES.posOpen },
  { to: '/orders', name: 'الطلبات', text: PAGES.orders },
  { to: '/finance', name: 'المالية', text: PAGES.finance },
  { to: '/settings', name: 'الإعدادات', text: PAGES.settings },
  { to: '/options', name: 'الخيارات', text: PAGES.options },
  { to: '/products', name: 'التصنيفات والمنتجات', text: PAGES.categories },
  { to: '/labels', name: 'طباعة الملصقات', text: PAGES.labels },
  { to: '/locations', name: 'المواقع', text: PAGES.locations },
  { to: '/rates', name: 'أسعار الصرف', text: PAGES.rates },
  { to: '/balances', name: 'الأرصدة', text: PAGES.balances },
  { to: '/stocktakes', name: 'الجرد', text: PAGES.stocktakes },
  { to: '/movements', name: 'السجل', text: PAGES.movements },
  { to: '/reports', name: 'التقارير', text: PAGES.reports },
] as const;

export function HelpPage() {
  return (
    <>
      <PageTitle intro={PAGES.help}>المساعدة</PageTitle>

      <Card className="mb-6">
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
      <Card className="mb-6">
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

      <Card className="mb-6">
        <h2 className="mb-2 text-lg font-bold">ترتيب العمل</h2>
        <ol className="list-inside list-decimal space-y-1">
          <li>الخيارات: جهّز القوائم (القصة، القماش، اللون، المقاسات…).</li>
          <li>التصنيفات: أنشئ ثوب، طقم…</li>
          <li>المنتجات: داخل التصنيف اختر القيم، فيُنشأ كل تصميم بمقاساته.</li>
          <li>الأسعار والصور: لكل منتج.</li>
          <li>الملصقات: اطبع والصق على كل قطعة.</li>
          <li>الجرد الافتتاحي: امسح القطع الموجودة في كل موقع.</li>
          <li>العمل اليومي: استلام، بيع، نقل، مرتجع، تالف، جرد — كله بالمسح من الرئيسية.</li>
        </ol>
        <p className="mt-2 text-sm text-ink-muted">
          الصفحة الرئيسية تعرض هذه الخطوات وتأخذك إلى الخطوة التالية بزر واحد.
        </p>
      </Card>

      <Card className="mb-6">
        <h2 className="mb-2 text-lg font-bold">الكاشير وطابعة الفواتير</h2>
        <h3 className="font-bold">كل يوم</h3>
        <ol className="mb-3 list-inside list-decimal space-y-1">
          <li>شغّل الطابعة، وافتح «Althobe Cashier» من سطح المكتب.</li>
          <li>امسح القطع واختر طريقة الدفع: تُطبع الفاتورة وحدها، ويفرغ الكاشير للزبون التالي.</li>
          <li>
            الزبون بيدفع شوي دولار وشوي ليرة، أو قسم شام كاش؟ «🔀 أكتر من طريقة»: حط كل مبلغ عند
            طريقته، والشاشة بتقلك شو ضل أو شو ترجّعله، دولار أو ليرة.
          </li>
          <li>
            طلعت مصاري من الدرج؟ «المزيد» ← «💸 مصروف من الدرج»: كم، وعلى شو، وليش. بتنحسب بالوردية
            وبالدفاتر لحالها.
          </li>
          <li>
            لم تُطبع؟ تأكد أن الطابعة مشغّلة وفيها ورق، ثم «آخر فاتورة» ← «طباعة مرة أخرى». الفواتير
            الأقدم من «فواتير الوردية».
          </li>
          <li>انتهى الورق؟ افتح الغطاء، ضع رولاً 80 ملم كما في الرسم داخله، أخرج طرفه وأغلق.</li>
        </ol>
        <h3 className="font-bold">إذا انقطع النت</h3>
        <ol className="mb-3 list-inside list-decimal space-y-1">
          <li>
            كمّل بيع عادي: بيطلع فوق «ما في نت»، والكاشير بيبيع من نسخة الأسعار والكميات يلي
            عالجهاز. حتى لو سكّرت الصفحة بتنفتح من جديد.
          </li>
          <li>كاش بس: البيع بالدين والعضوية بدهن نت.</li>
          <li>
            الفاتورة بتنطبع برقم مؤقت متل «م-3». لما يرجع النت بتنبعت البيعات لحالها وبتاخد رقمها،
            وما في شي بيضيع.
          </li>
          <li>ما بتسكّر الوردية قبل ما تنبعت كل البيعات.</li>
          <li>
            إذا طلع بالأحمر «ما انقبلت» (مثلاً القطعة انحجزت لطلب أونلاين): نادِ المدير، بيصلّح
            السبب وبيكبس «جرّب مرة تانية».
          </li>
        </ol>
        <h3 className="font-bold">تجهيز جهاز الكاشير — مرة واحدة</h3>
        <ol className="list-inside list-decimal space-y-1">
          <li>
            صِل الطابعة XP-T80Q بالـUSB، ونزّل تعريف ويندوز من xprinter.net، واجعلها «الطابعة
            الافتراضية».
          </li>
          <li>
            على جهاز الكاشير شغّل{' '}
            <a className="text-brand underline" href="/cashier-setup.bat" download>
              ملف التجهيز
            </a>{' '}
            (إن حذّر ويندوز: «مزيد من المعلومات» ← «تشغيل على أي حال»). يضع على سطح المكتب «Althobe
            Cashier» الذي يطبع دون نافذة الطباعة.
          </li>
          <li>افتحه وسجّل دخولك مرة واحدة، ثم جرّب بيعاً وتأكد من الورقة.</li>
        </ol>
        <p className="mt-2 text-sm text-ink-muted">
          دون الملف: اختصار على سطح المكتب يفتح
          <span dir="ltr" className="mx-1 font-mono text-xs">
            chrome.exe --kiosk-printing --user-data-dir=%LocalAppData%\AlthobeCashier
            --app=https://system.arabthob.com/pos
          </span>
        </p>
      </Card>

      <Card className="mb-6">
        <h2 className="mb-2 text-lg font-bold">الطابعات: الملصقات والبوالص والكروت والفواتير</h2>
        <ol className="list-inside list-decimal space-y-1">
          <li>
            على كل لابتوب بيطبع: «الإعدادات» ← «الطابعات» ← نزّل ملف التجهيز وشغّله مرة وحدة، والصق
            «رمز الطابعات».
          </li>
          <li>
            بعدها كل ورقة بتروح لطابعتها لحالها: الفاتورة لـ XP-T80Q، والملصقات لـ XP-365B،
            والبوليصة لـ XP-480B، والكرت لـ Evolis.
          </li>
          <li>كرت العضوية: صفحة العضو ← «📷 صورة للكرت» ← راجع الوجه والظهر ← «🖨 اطبع الكرت».</li>
        </ol>
        <p className="mt-2 text-sm text-ink-muted">
          الكرت عليه رقم العضوية كباركود وكـ QR، والماسح بنقطة البيع بيقرا الاتنين.
        </p>
      </Card>

      <h2 className="mb-3 text-lg font-bold">الكلمات</h2>
      <div className="mb-6 grid gap-3 md:grid-cols-2">
        {Object.values(TERMS).map((t) => (
          <Card key={t.term}>
            <h3 className="font-bold">{t.term}</h3>
            <p className="text-ink-muted">{t.text}</p>
          </Card>
        ))}
      </div>

      <h2 className="mb-3 text-lg font-bold">الصفحات</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {PAGE_LIST.map((p) => (
          <Link key={p.to} to={p.to}>
            <Card className="h-full hover:border-brand">
              <h3 className="font-bold text-brand">{p.name}</h3>
              <p className="text-ink-muted">{p.text}</p>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}

/** "؟" beside a word, with its explanation from the glossary. */
export function TermHint({ term }: { term: TermKey }) {
  return <Hint label={`ما معنى ${TERMS[term].term}؟`}>{TERMS[term].text}</Hint>;
}
