import { CashIcon, PhoneIcon, StoreIcon, TruckIcon } from '../components/icons';
import { Link, Money, PageHeader, Skeleton } from '../components/ui';
import { useTitle } from '../hooks';
import { useShop } from '../shop';

export function DeliveryPage() {
  useTitle('الشحن والتوصيل');
  const { info } = useShop();
  return (
    <div className="shell max-w-5xl pt-10 sm:pt-14">
      <PageHeader
        eyebrow="الشحن والتوصيل"
        title="كيف يصلك طلبك"
        intro="نوصل الطلبات إلى كل المحافظات السورية، والدفع دائماً عند الاستلام."
      />

      <ol className="grid gap-4 md:grid-cols-3">
        {[
          {
            Icon: PhoneIcon,
            title: 'نؤكّد طلبك',
            text: 'بعد أن ترسل طلبك نتصل بك أو نراسلك عبر واتساب لتأكيده وتأكيد العنوان.',
          },
          {
            Icon: TruckIcon,
            title: 'نرسله إليك',
            text: 'نجهّز الطلب ونرسله إلى عنوانك في المحافظة التي اخترتها.',
          },
          {
            Icon: CashIcon,
            title: 'تدفع عند الاستلام',
            text: 'تدفع ثمن الطلب ورسم التوصيل نقداً حين يصلك. لا دفع مسبق.',
          },
        ].map(({ Icon, title, text }, i) => (
          <li key={title} className="card p-6">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-sand text-2xl text-bronze-dark">
                <Icon />
              </span>
              <span className="tabular text-sm font-semibold text-bronze">0{i + 1}</span>
            </div>
            <h2 className="mt-4 text-lg font-bold text-charcoal-dark">{title}</h2>
            <p className="mt-1.5 leading-8 text-ink-muted">{text}</p>
          </li>
        ))}
      </ol>

      <section className="mt-12">
        <h2 className="text-2xl font-bold text-charcoal-dark">رسوم التوصيل ومدّته</h2>
        <p className="mt-2 leading-8 text-ink-muted">
          حيث لا يظهر رسم، نخبرك به حين نتصل بك لتأكيد الطلب، قبل أن نرسله.
        </p>
        <div className="card mt-5 overflow-hidden">
          <table className="w-full text-start">
            <thead className="bg-sand-deep/60 text-sm text-ink-muted">
              <tr>
                <th scope="col" className="px-5 py-3 text-start font-semibold">
                  المحافظة
                </th>
                <th scope="col" className="px-5 py-3 text-start font-semibold">
                  رسم التوصيل
                </th>
                <th scope="col" className="px-5 py-3 text-start font-semibold">
                  المدة
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {!info
                ? [0, 1, 2, 3, 4].map((i) => (
                    <tr key={i}>
                      <td className="px-5 py-4" colSpan={3}>
                        <Skeleton className="h-5 w-full" />
                      </td>
                    </tr>
                  ))
                : info.zones.map((z) => (
                    <tr key={z.code}>
                      <th
                        scope="row"
                        className="px-5 py-3.5 text-start font-semibold text-charcoal-dark"
                      >
                        {z.name}
                      </th>
                      <td className="px-5 py-3.5">
                        {z.fee ? (
                          <Money price={z.fee} className="font-semibold" />
                        ) : (
                          <span className="text-sm text-ink-muted">عند التأكيد</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-ink-muted">{z.days ?? '—'}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      </section>

      {info?.pickup && (
        <section className="mt-12 flex flex-col gap-5 rounded-[2rem] bg-charcoal-dark p-8 text-white sm:flex-row sm:items-center sm:p-10">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white/10 text-3xl text-bronze-light">
            <StoreIcon />
          </span>
          <div className="flex-1">
            <h2 className="text-xl font-bold">الاستلام من الفرع</h2>
            <p className="mt-2 leading-8 text-white/75">
              اختر «استلام من الفرع» عند إتمام الطلب، بلا رسوم توصيل. نخبرك حين يصبح طلبك جاهزاً.
            </p>
            {info.address && <p className="mt-2 text-white/90">العنوان: {info.address}</p>}
            {info.hours && <p className="text-white/90">أوقات العمل: {info.hours}</p>}
          </div>
        </section>
      )}

      <section className="mt-12 card p-7">
        <h2 className="text-lg font-bold text-charcoal-dark">الاستبدال والاسترجاع</h2>
        <p className="mt-2 leading-8 text-ink-muted">
          إن كان لديك سؤال عن قياس أو استبدال، فتواصل معنا قبل الطلب أو بعده وسنساعدك.{' '}
          <Link to="/contact" className="font-semibold text-bronze-dark hover:underline">
            تواصل معنا
          </Link>
        </p>
      </section>
    </div>
  );
}
