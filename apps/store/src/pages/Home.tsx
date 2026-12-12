import type { ReactNode } from 'react';
import type { Card } from '../api';
import { ArrowIcon, CashIcon, RulerIcon, StoreIcon, TruckIcon } from '../components/icons';
import { ProductGrid, ProductGridSkeleton } from '../components/ProductCard';
import { Link, Notice, Photo, Skeleton } from '../components/ui';
import { errorText } from '../api';
import { useTitle } from '../hooks';
import { BASE } from '../router';
import { useShop } from '../shop';
import { productsCount } from '../words';

export const newestFirst = (cards: Card[]) =>
  [...cards].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

export function HomePage() {
  useTitle('');
  const { catalogue, catalogueError, info } = useShop();
  const newest = catalogue ? newestFirst(catalogue.products) : [];
  // The hero shows real pieces: the newest with a photo, those in stock first.
  const showcase = [...newest]
    .filter((c) => c.photoId)
    .sort((a, b) => Number(b.available) - Number(a.available))
    .slice(0, 2);

  return (
    <>
      <Hero showcase={showcase} loading={!catalogue && !catalogueError} />

      <TrustStrip pickup={info?.pickup ?? true} />

      {catalogueError !== undefined && (
        <div className="shell mt-10">
          <Notice>{errorText(catalogueError)}</Notice>
        </div>
      )}

      {(!catalogue || catalogue.categories.length > 0) && (
        <Section
          eyebrow="تسوّق حسب الصنف"
          title="الأصناف"
          more={{ to: '/products', label: 'كل المنتجات' }}
        >
          <CategoryTiles />
        </Section>
      )}

      <Section eyebrow="جديد كشخة" title="وصل حديثاً" more={{ to: '/products', label: 'عرض الكل' }}>
        {!catalogue ? (
          catalogueError === undefined && <ProductGridSkeleton count={4} />
        ) : newest.length ? (
          <ProductGrid cards={newest.slice(0, 8)} />
        ) : (
          <Notice tone="calm">نجهّز التشكيلة الأولى الآن. عُد إلينا قريباً.</Notice>
        )}
      </Section>

      <BrandStory />
      <DeliveryBand />
    </>
  );
}

function Hero({ showcase, loading }: { showcase: Card[]; loading: boolean }) {
  return (
    <section className="relative overflow-hidden bg-charcoal-dark text-white">
      <img
        src={`${BASE}kashkha-emblem.svg`}
        alt=""
        className="pointer-events-none absolute -bottom-24 -start-24 w-[26rem] opacity-[0.06] sm:w-[34rem]"
      />
      <div className="shell relative grid items-center gap-10 py-12 sm:py-16 lg:grid-cols-[1.1fr_1fr] lg:py-24">
        <div className="animate-rise">
          <p className="inline-flex items-center gap-2 text-sm font-semibold text-bronze-light">
            <span className="h-px w-8 bg-bronze" />
            كشخة · من الثوب العربي
          </p>
          <h1 className="mt-5 text-[2.35rem] leading-[1.35] font-bold sm:text-5xl sm:leading-[1.3] lg:text-6xl lg:leading-[1.25]">
            أناقة الثوب العربي،
            <br />
            <span className="text-bronze-light">تصلك إلى بابك.</span>
          </h1>
          <p className="mt-6 max-w-lg text-lg leading-8 text-white/75">
            ثياب وأطقم عربية بقصّات أصيلة وخياطة متقنة. اختر الموديل والقياس، ونوصل طلبك إلى أي
            محافظة سورية، وتدفع عند الاستلام.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link to="/products" className="btn-bronze px-8 py-3.5 text-lg">
              تسوّق الآن
              <ArrowIcon />
            </Link>
            <Link
              to="/delivery"
              className="btn border border-white/25 px-7 py-3.5 text-white hover:border-white/60"
            >
              الشحن والتوصيل
            </Link>
          </div>
        </div>

        <div className="relative mx-auto grid w-full max-w-md grid-cols-2 gap-3 sm:gap-4 lg:max-w-none">
          {loading
            ? [0, 1].map((i) => (
                <Skeleton
                  key={i}
                  className={`aspect-[3/4] rounded-[1.75rem] opacity-20 ${i ? 'mt-10' : ''}`}
                />
              ))
            : showcase.map((c, i) => (
                <Link
                  key={c.slug}
                  to={`/p/${encodeURIComponent(c.slug)}`}
                  className={`group relative block aspect-[3/4] overflow-hidden rounded-[1.75rem] bg-charcoal shadow-lift ring-1 ring-white/10 ${
                    i ? 'mt-10 sm:mt-14' : ''
                  }`}
                >
                  <Photo id={c.photoId} alt={c.title} eager className="group-hover:scale-[1.04]" />
                  <span className="absolute inset-x-3 bottom-3 rounded-full bg-night/70 px-3 py-1.5 text-center text-sm text-white backdrop-blur">
                    {c.title}
                  </span>
                </Link>
              ))}
        </div>
      </div>
    </section>
  );
}

function TrustStrip({ pickup }: { pickup: boolean }) {
  const items = [
    { Icon: CashIcon, title: 'الدفع عند الاستلام', text: 'لا دفع مسبق، تدفع حين تستلم' },
    { Icon: TruckIcon, title: 'التوصيل لكل المحافظات', text: 'إلى باب بيتك في أي محافظة سورية' },
    pickup
      ? { Icon: StoreIcon, title: 'الاستلام من الفرع', text: 'اطلب أونلاين واستلم من فرعنا' }
      : null,
    { Icon: RulerIcon, title: 'قياسات متوفرة', text: 'اختر قياسك وترى المتوفر منه فوراً' },
  ].filter((x) => x !== null);
  return (
    <section className="border-b border-line bg-white">
      <ul
        className={`shell grid grid-cols-2 gap-x-4 gap-y-6 py-8 sm:py-10 ${
          items.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
        }`}
      >
        {items.map(({ Icon, title, text }) => (
          <li key={title} className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-sand text-2xl text-bronze-dark">
              <Icon />
            </span>
            <span>
              <span className="block font-bold text-charcoal-dark">{title}</span>
              <span className="mt-0.5 block text-sm leading-6 text-ink-muted">{text}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Section({
  eyebrow,
  title,
  more,
  children,
}: {
  eyebrow: string;
  title: string;
  more?: { to: string; label: string };
  children: ReactNode;
}) {
  return (
    <section className="shell mt-16 sm:mt-20">
      <div className="mb-7 flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2 className="mt-1 text-2xl font-bold text-charcoal-dark sm:text-3xl">{title}</h2>
        </div>
        {more && (
          <Link
            to={more.to}
            className="group inline-flex shrink-0 items-center gap-1.5 font-semibold text-bronze-dark hover:text-charcoal-dark"
          >
            {more.label}
            <ArrowIcon className="transition group-hover:-translate-x-1" />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function CategoryTiles() {
  const { catalogue } = useShop();
  if (!catalogue) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="aspect-[4/3] rounded-3xl" />
        ))}
      </div>
    );
  }
  const newest = newestFirst(catalogue.products);
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3">
      {catalogue.categories.map((c, i) => {
        const cover =
          newest.find((p) => p.category.id === c.id && p.photoId && p.available) ??
          newest.find((p) => p.category.id === c.id && p.photoId);
        return (
          <Link
            key={c.id}
            to={`/products?category=${c.id}`}
            className={`group relative block overflow-hidden rounded-3xl bg-charcoal ${
              i === 0 && catalogue.categories.length % 2 === 1
                ? 'col-span-2 aspect-[16/9] lg:col-span-1 lg:aspect-[4/5]'
                : 'aspect-[4/5]'
            }`}
          >
            <Photo id={cover?.photoId ?? null} alt="" className="group-hover:scale-[1.04]" />
            <span className="absolute inset-0 bg-gradient-to-t from-night/85 via-night/20 to-transparent" />
            <span className="absolute inset-x-4 bottom-4 text-white sm:inset-x-6 sm:bottom-6">
              <span className="block text-xl font-bold sm:text-2xl">{c.name}</span>
              <span className="mt-1 flex items-center gap-1.5 text-sm text-white/75">
                {productsCount(c.count)}
                <ArrowIcon className="transition group-hover:-translate-x-1" />
              </span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}

function BrandStory() {
  return (
    <section className="shell mt-20 sm:mt-24">
      <div className="relative grid overflow-hidden rounded-[2rem] bg-sand-deep md:grid-cols-[1fr_1.3fr]">
        <div className="flex items-center justify-center bg-charcoal-dark p-8 sm:p-14">
          <img src={`${BASE}kashkha-emblem.svg`} alt="" loading="lazy" className="w-28 sm:w-52" />
        </div>
        <div className="p-8 sm:p-12 lg:p-16">
          <p className="eyebrow">قصتنا</p>
          <h2 className="mt-2 text-2xl font-bold leading-[1.5] text-charcoal-dark sm:text-3xl">
            الثوب العربي كما يليق به
          </h2>
          <div className="prose-store mt-5 max-w-xl text-lg leading-8 text-ink-muted">
            <p>
              كشخة علامة من «الثوب العربي»، تقدّم الثوب والطقم العربي بروح اليوم: قصّات أصيلة،
              وأقمشة مختارة، وخياطة تعتني بالتفاصيل.
            </p>
            <p>نريد أن يكون اختيار ثوبك سهلاً: تختاره من هاتفك، ويصلك إلى بابك.</p>
          </div>
          <Link to="/about" className="btn-outline mt-8">
            تعرّف إلينا
          </Link>
        </div>
      </div>
    </section>
  );
}

function DeliveryBand() {
  const { info } = useShop();
  return (
    <section className="shell mt-16 sm:mt-20">
      <div className="flex flex-col items-start justify-between gap-6 rounded-[2rem] border border-line bg-white p-8 shadow-soft sm:p-10 md:flex-row md:items-center">
        <div className="flex items-start gap-5">
          <span className="hidden h-14 w-14 shrink-0 items-center justify-center rounded-full bg-sand text-3xl text-bronze-dark sm:flex">
            <TruckIcon />
          </span>
          <div>
            <h2 className="text-xl font-bold text-charcoal-dark sm:text-2xl">
              نوصل إلى كل المحافظات السورية
            </h2>
            <p className="mt-2 max-w-xl leading-8 text-ink-muted">
              اطّلع على رسوم التوصيل ومدّته لمحافظتك
              {info?.pickup ? '، أو استلم طلبك من فرعنا' : ''}. والدفع دائماً عند الاستلام.
            </p>
          </div>
        </div>
        <Link to="/delivery" className="btn-primary shrink-0">
          تفاصيل التوصيل
          <ArrowIcon />
        </Link>
      </div>
    </section>
  );
}
