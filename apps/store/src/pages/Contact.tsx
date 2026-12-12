import type { ReactNode } from 'react';
import { localPhone } from '../api';
import { ClockIcon, PhoneIcon, PinIcon, WhatsAppIcon } from '../components/icons';
import { Socials } from '../components/Layout';
import { Link, PageHeader, Skeleton } from '../components/ui';
import { useTitle } from '../hooks';
import { useShop, whatsappLink } from '../shop';

export function ContactPage() {
  useTitle('تواصل معنا');
  const { info, whatsapp } = useShop();
  return (
    <div className="shell max-w-5xl pt-10 sm:pt-14">
      <PageHeader
        eyebrow="تواصل معنا"
        title="يسعدنا أن نسمع منك"
        intro="لسؤال عن موديل أو قياس أو طلب، راسلنا عبر واتساب أو اتصل بنا."
      />
      {!info ? (
        <div className="grid gap-5 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-36 rounded-3xl" />
          ))}
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2">
          {whatsapp && (
            <a
              href={whatsappLink(whatsapp, 'مرحباً، لدي سؤال عن كشخة.')}
              target="_blank"
              rel="noopener"
              className="group rounded-3xl bg-whatsapp p-7 text-white shadow-soft transition hover:bg-whatsapp-dark"
            >
              <WhatsAppIcon className="text-4xl" />
              <h2 className="mt-4 text-xl font-bold">واتساب</h2>
              <p className="mt-1 text-white/85">أسرع طريقة للوصول إلينا</p>
              <p className="mt-3 text-lg font-semibold" dir="ltr">
                {localPhone(whatsapp)}
              </p>
            </a>
          )}
          {info.phone && (
            <ContactCard icon={<PhoneIcon />} title="الهاتف">
              <a
                href={`tel:${info.phone.replace(/\s/g, '')}`}
                dir="ltr"
                className="text-lg font-semibold hover:text-bronze-dark"
              >
                {info.phone}
              </a>
            </ContactCard>
          )}
          {info.address && (
            <ContactCard icon={<PinIcon />} title="الفرع">
              {info.address}
            </ContactCard>
          )}
          {info.hours && (
            <ContactCard icon={<ClockIcon />} title="أوقات العمل">
              {info.hours}
            </ContactCard>
          )}
        </div>
      )}
      {(info?.instagram || info?.facebook || info?.tiktok) && (
        <section className="mt-10 text-center">
          <h2 className="font-bold text-charcoal-dark">تابعنا</h2>
          <Socials tone="light" className="mt-4 justify-center" />
        </section>
      )}
      <p className="mt-12 text-center text-ink-muted">
        تبحث عن طلب أرسلته؟{' '}
        <Link to="/track" className="font-bold text-bronze-dark hover:underline">
          تتبّع طلبك
        </Link>
      </p>
    </div>
  );
}

function ContactCard({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="card p-7">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-sand text-2xl text-bronze-dark">
        {icon}
      </span>
      <h2 className="mt-4 text-lg font-bold text-charcoal-dark">{title}</h2>
      <div className="mt-1.5 leading-8 text-ink-muted">{children}</div>
    </div>
  );
}
