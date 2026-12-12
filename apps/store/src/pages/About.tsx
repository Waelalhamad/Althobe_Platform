import { ArrowIcon, CashIcon, RulerIcon, TruckIcon } from '../components/icons';
import { Link, PageHeader } from '../components/ui';
import { useTitle } from '../hooks';
import { BASE } from '../router';

export function AboutPage() {
  useTitle('من نحن');
  const values = [
    {
      Icon: RulerIcon,
      title: 'القصّة والقياس',
      text: 'نعرض لكل موديل قياساته المتوفرة الآن، فتعرف قبل أن تطلب ما الذي يصلك.',
    },
    {
      Icon: TruckIcon,
      title: 'إلى كل المحافظات',
      text: 'نوصل الطلبات إلى المحافظات السورية كلها، ويمكنك الاستلام من فرعنا أيضاً.',
    },
    {
      Icon: CashIcon,
      title: 'الدفع عند الاستلام',
      text: 'لا دفع مسبق. نتصل بك لتأكيد الطلب، وتدفع حين تستلمه.',
    },
  ];
  return (
    <div className="shell pt-10 sm:pt-14">
      <div className="grid items-center gap-10 lg:grid-cols-[1.3fr_1fr]">
        <div>
          <PageHeader
            eyebrow="من نحن"
            title="كشخة: الثوب العربي بروح اليوم"
            intro="كشخة علامة من «الثوب العربي» للأزياء الرجالية التقليدية، تقدّم الثياب والأطقم العربية بقصّات أصيلة وأقمشة مختارة وخياطة تعتني بالتفاصيل."
          />
          <div className="prose-store -mt-2 max-w-2xl text-lg leading-9 text-ink-muted">
            <p>
              نؤمن أن الثوب العربي ليس لباساً فحسب، بل حضور وهيبة. لذلك نختار كل موديل بعناية،
              ونعرضه كما هو: بصوره، وقياساته المتوفرة، وسعره الواضح.
            </p>
            <p>
              وأنشأنا هذا المتجر لنجعل الطريق إلى ثوبك أقصر: تختار من هاتفك، ونتصل بك لنؤكّد الطلب،
              ثم يصلك إلى بابك أو تستلمه من فرعنا.
            </p>
          </div>
        </div>
        <div className="flex aspect-square items-center justify-center rounded-[2rem] bg-charcoal-dark p-12">
          <img src={`${BASE}kashkha-logo.svg`} alt="كشخة" className="w-full max-w-xs" />
        </div>
      </div>

      <ul className="mt-16 grid gap-5 md:grid-cols-3">
        {values.map(({ Icon, title, text }) => (
          <li key={title} className="card p-7">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-sand text-2xl text-bronze-dark">
              <Icon />
            </span>
            <h2 className="mt-5 text-lg font-bold text-charcoal-dark">{title}</h2>
            <p className="mt-2 leading-8 text-ink-muted">{text}</p>
          </li>
        ))}
      </ul>

      <div className="mt-14 text-center">
        <Link to="/products" className="btn-bronze px-8 py-3.5 text-lg">
          تصفّح التشكيلة
          <ArrowIcon />
        </Link>
      </div>
    </div>
  );
}
