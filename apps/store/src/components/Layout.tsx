import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { localPhone } from '../api';
import { cartCount, lastOrder, useCart } from '../cart';
import { BASE, navigate, useLocation } from '../router';
import { useShop, whatsappLink } from '../shop';
import {
  BagIcon,
  CashIcon,
  ClockIcon,
  CloseIcon,
  FacebookIcon,
  InstagramIcon,
  MenuIcon,
  PhoneIcon,
  PinIcon,
  SearchIcon,
  TikTokIcon,
  WhatsAppIcon,
} from './icons';
import { Link } from './ui';

export function Layout({ children }: { children: ReactNode }) {
  const { info } = useShop();
  const [menu, setMenu] = useState(false);
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only z-50 rounded-full bg-white px-4 py-2 focus:not-sr-only focus:fixed focus:start-3 focus:top-3"
      >
        انتقل إلى المحتوى
      </a>
      {info?.announcement && (
        <div className="bg-bronze px-4 py-2 text-center text-sm font-semibold text-white">
          {info.announcement}
        </div>
      )}
      <Header onMenu={() => setMenu(true)} />
      {menu && <MobileMenu onClose={() => setMenu(false)} />}
      <main id="main" className="flex-1">
        {children}
      </main>
      <Footer />
      <WhatsAppButton />
    </div>
  );
}

// ─── Header ────────────────────────────────────────────────────────────────────────────────

function Header({ onMenu }: { onMenu: () => void }) {
  const { catalogue } = useShop();
  const items = useCart();
  const count = cartCount(items);
  const { route, query } = useLocation();
  const [searching, setSearching] = useState(false);
  const category = route.name === 'products' ? query.get('category') : null;

  const navClass = (active: boolean) =>
    `relative py-2 text-[0.95rem] transition hover:text-white ${
      active
        ? 'text-white after:absolute after:inset-x-0 after:-bottom-0.5 after:h-0.5 after:rounded-full after:bg-bronze'
        : 'text-white/70'
    }`;

  return (
    <header className="sticky top-0 z-30 bg-charcoal-dark text-white shadow-[0_1px_0_rgb(255_255_255/0.06)]">
      <div className="shell flex h-16 items-center gap-2 sm:h-20 lg:gap-8">
        <button
          type="button"
          onClick={onMenu}
          className="-ms-2 flex h-11 w-11 items-center justify-center rounded-full text-2xl hover:bg-white/10 lg:hidden"
          aria-label="القائمة"
        >
          <MenuIcon />
        </button>
        <Link to="/" aria-label="كشخة — الرئيسية" className="shrink-0">
          <img
            src={`${BASE}kashkha-logo.svg`}
            alt="كشخة"
            width={1220}
            height={650}
            className="h-10 w-auto sm:h-12"
          />
        </Link>

        <nav className="hidden items-center gap-6 lg:flex" aria-label="الأقسام">
          <Link to="/" className={navClass(route.name === 'home')}>
            الرئيسية
          </Link>
          <Link to="/products" className={navClass(route.name === 'products' && !category)}>
            كل المنتجات
          </Link>
          {catalogue?.categories.slice(0, 4).map((c) => (
            <Link
              key={c.id}
              to={`/products?category=${c.id}`}
              className={navClass(category === c.id)}
            >
              {c.name}
            </Link>
          ))}
          <Link to="/delivery" className={navClass(route.name === 'delivery')}>
            التوصيل
          </Link>
        </nav>

        <div className="ms-auto flex items-center gap-1 sm:gap-2">
          <SearchBox className="hidden w-56 xl:flex" />
          <button
            type="button"
            onClick={() => setSearching((s) => !s)}
            className="flex h-11 w-11 items-center justify-center rounded-full text-[1.4rem] hover:bg-white/10 xl:hidden"
            aria-label="البحث"
            aria-expanded={searching}
          >
            <SearchIcon />
          </button>
          <CurrencySwitch />
          <Link
            to="/cart"
            className="relative flex h-11 w-11 items-center justify-center rounded-full text-[1.45rem] hover:bg-white/10"
            aria-label={count ? `السلة: ${count} قطعة` : 'السلة فارغة'}
          >
            <BagIcon />
            {count > 0 && (
              <span className="tabular absolute -top-0.5 -end-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-bronze px-1 text-[0.7rem] font-bold text-white ring-2 ring-charcoal-dark">
                {count}
              </span>
            )}
          </Link>
        </div>
      </div>
      {searching && (
        <div className="border-t border-white/10 xl:hidden">
          <div className="shell py-3">
            <SearchBox autoFocus onDone={() => setSearching(false)} />
          </div>
        </div>
      )}
    </header>
  );
}

function SearchBox({
  className = 'flex',
  autoFocus = false,
  onDone,
}: {
  className?: string;
  autoFocus?: boolean;
  onDone?: () => void;
}) {
  const { route, query } = useLocation();
  const [text, setText] = useState(route.name === 'products' ? (query.get('q') ?? '') : '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = text.trim();
    navigate(q ? `/products?q=${encodeURIComponent(q)}` : '/products');
    onDone?.();
  };
  return (
    <form role="search" onSubmit={submit} className={`relative items-center ${className}`}>
      <label htmlFor={autoFocus ? 'search-m' : 'search-d'} className="sr-only">
        ابحث في المتجر
      </label>
      <input
        id={autoFocus ? 'search-m' : 'search-d'}
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="ابحث عن ثوب، لون، قصة…"
        autoFocus={autoFocus}
        className="w-full rounded-full border border-white/15 bg-white/10 py-2.5 ps-11 pe-4 text-white transition outline-none placeholder:text-white/50 focus:border-bronze focus:bg-white/15"
      />
      <SearchIcon className="pointer-events-none absolute start-4 text-lg text-white/60" />
    </form>
  );
}

function CurrencySwitch({ wide = false }: { wide?: boolean }) {
  const { dollars, currency, setCurrency } = useShop();
  if (!dollars) return null;
  return (
    <div
      className={`flex rounded-full bg-white/10 p-1 text-sm font-semibold ${wide ? 'w-full' : ''}`}
      role="group"
      aria-label="عملة الأسعار"
    >
      {(['SYP', 'USD'] as const).map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => setCurrency(c)}
          aria-pressed={currency === c}
          className={`rounded-full px-2.5 py-1 transition sm:px-3.5 ${wide ? 'flex-1 py-2' : ''} ${
            currency === c ? 'bg-bronze text-white shadow' : 'text-white/70 hover:text-white'
          }`}
        >
          {c === 'SYP' ? 'ل.س' : wide ? 'دولار $' : '$'}
        </button>
      ))}
    </div>
  );
}

// ─── The menu on phones ─────────────────────────────────────────────────────────────────────

function MobileMenu({ onClose }: { onClose: () => void }) {
  const { catalogue, dollars } = useShop();
  const panel = useRef<HTMLDivElement>(null);
  const last = lastOrder.get();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const item = 'flex items-center justify-between rounded-2xl px-4 py-3.5 text-lg hover:bg-white/5';
  return (
    <div
      className="fixed inset-0 z-40 lg:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="القائمة"
    >
      <button
        type="button"
        className="absolute inset-0 bg-night/60 backdrop-blur-sm"
        onClick={onClose}
        aria-label="إغلاق القائمة"
        tabIndex={-1}
      />
      <div
        ref={panel}
        tabIndex={-1}
        className="absolute inset-y-0 start-0 flex w-[85%] max-w-sm animate-rise flex-col overflow-y-auto bg-charcoal-dark text-white shadow-2xl outline-none"
      >
        <div className="flex items-center justify-between px-5 py-4">
          <img src={`${BASE}kashkha-logo.svg`} alt="كشخة" className="h-10 w-auto" />
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full text-2xl hover:bg-white/10"
            aria-label="إغلاق القائمة"
          >
            <CloseIcon />
          </button>
        </div>
        <nav className="flex flex-col px-3" aria-label="القائمة">
          <Link to="/" onNavigate={onClose} className={item}>
            الرئيسية
          </Link>
          <Link to="/products" onNavigate={onClose} className={item}>
            كل المنتجات
          </Link>
          {catalogue?.categories.map((c) => (
            <Link
              key={c.id}
              to={`/products?category=${c.id}`}
              onNavigate={onClose}
              className={`${item} ps-8 text-base text-white/75`}
            >
              {c.name}
              <span className="tabular text-sm text-white/40">{c.count}</span>
            </Link>
          ))}
          <div className="my-3 border-t border-white/10" />
          <Link to="/delivery" onNavigate={onClose} className={item}>
            الشحن والتوصيل
          </Link>
          <Link to="/track" onNavigate={onClose} className={item}>
            تتبّع طلبك
          </Link>
          {last && (
            <Link to={`/order/${last}`} onNavigate={onClose} className={item}>
              طلبي الأخير
            </Link>
          )}
          <Link to="/about" onNavigate={onClose} className={item}>
            من نحن
          </Link>
          <Link to="/contact" onNavigate={onClose} className={item}>
            تواصل معنا
          </Link>
        </nav>
        {dollars && (
          <div className="mt-auto px-5 py-6">
            <p className="mb-2 text-sm text-white/60">عرض الأسعار بـ</p>
            <CurrencySwitch wide />
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Footer ────────────────────────────────────────────────────────────────────────────────

function Footer() {
  const { info, catalogue, whatsapp } = useShop();
  const last = lastOrder.get();
  const heading = 'mb-4 text-sm font-bold text-bronze-light';
  const link = 'text-white/70 transition hover:text-white';
  return (
    <footer className="mt-20 bg-night text-white">
      <div className="shell grid grid-cols-2 gap-x-6 gap-y-10 py-14 lg:grid-cols-[1.4fr_1fr_1fr_1.3fr]">
        <div className="col-span-2 lg:col-span-1">
          <img src={`${BASE}kashkha-logo.svg`} alt="كشخة" className="h-14 w-auto" />
          <p className="mt-5 max-w-xs leading-8 text-white/70">
            ثياب وأطقم عربية بقصّات أصيلة وخياطة متقنة، من الثوب العربي. نوصلها إلى كل المحافظات
            السورية، وتدفع عند الاستلام.
          </p>
          <p className="mt-5 inline-flex items-center gap-2 rounded-full border border-bronze/40 px-4 py-2 text-sm text-bronze-light">
            <CashIcon className="text-lg" />
            الدفع عند الاستلام
          </p>
        </div>

        <div>
          <h2 className={heading}>المتجر</h2>
          <ul className="space-y-3">
            <li>
              <Link to="/products" className={link}>
                كل المنتجات
              </Link>
            </li>
            {catalogue?.categories.map((c) => (
              <li key={c.id}>
                <Link to={`/products?category=${c.id}`} className={link}>
                  {c.name}
                </Link>
              </li>
            ))}
            <li>
              <Link to="/cart" className={link}>
                السلة
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h2 className={heading}>المساعدة</h2>
          <ul className="space-y-3">
            <li>
              <Link to="/delivery" className={link}>
                الشحن والتوصيل
              </Link>
            </li>
            <li>
              <Link to="/track" className={link}>
                تتبّع طلبك
              </Link>
            </li>
            {last && (
              <li>
                <Link to={`/order/${last}`} className={link}>
                  طلبي الأخير
                </Link>
              </li>
            )}
            <li>
              <Link to="/about" className={link}>
                من نحن
              </Link>
            </li>
            <li>
              <Link to="/contact" className={link}>
                تواصل معنا
              </Link>
            </li>
          </ul>
        </div>

        <div className="col-span-2 lg:col-span-1">
          <h2 className={heading}>تواصل معنا</h2>
          <ul className="space-y-3.5 text-white/75">
            {whatsapp && (
              <li>
                <a
                  href={whatsappLink(whatsapp, 'مرحباً، لدي سؤال عن كشخة.')}
                  target="_blank"
                  rel="noopener"
                  className={`${link} inline-flex items-center gap-2.5`}
                >
                  <WhatsAppIcon className="shrink-0 text-lg text-[#4ade80]" />
                  واتساب: <span dir="ltr">{localPhone(whatsapp)}</span>
                </a>
              </li>
            )}
            {info?.phone && (
              <li>
                <a
                  href={`tel:${info.phone.replace(/\s/g, '')}`}
                  className={`${link} inline-flex items-center gap-2.5`}
                >
                  <PhoneIcon className="shrink-0 text-lg text-bronze-light" />
                  <span dir="ltr">{info.phone}</span>
                </a>
              </li>
            )}
            {info?.address && (
              <li className="flex gap-2.5">
                <PinIcon className="mt-1 shrink-0 text-lg text-bronze-light" />
                {info.address}
              </li>
            )}
            {info?.hours && (
              <li className="flex gap-2.5">
                <ClockIcon className="mt-1 shrink-0 text-lg text-bronze-light" />
                {info.hours}
              </li>
            )}
          </ul>
          <Socials className="mt-6" />
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="shell flex flex-col items-center justify-between gap-2 py-6 text-sm text-white/50 sm:flex-row">
          <p>© {new Date().getFullYear()} كشخة — من الثوب العربي. جميع الحقوق محفوظة.</p>
          <p>التوصيل لكل المحافظات السورية · الدفع عند الاستلام</p>
        </div>
      </div>
    </footer>
  );
}

export function Socials({
  className = '',
  tone = 'dark',
}: {
  className?: string;
  tone?: 'dark' | 'light';
}) {
  const { info } = useShop();
  const links = [
    { url: info?.instagram, label: 'إنستغرام', Icon: InstagramIcon },
    { url: info?.facebook, label: 'فيسبوك', Icon: FacebookIcon },
    { url: info?.tiktok, label: 'تيك توك', Icon: TikTokIcon },
  ].filter((l) => l.url);
  if (!links.length) return null;
  return (
    <div className={`flex gap-2 ${className}`}>
      {links.map(({ url, label, Icon }) => (
        <a
          key={label}
          href={url!}
          target="_blank"
          rel="noopener"
          aria-label={label}
          className={`flex h-11 w-11 items-center justify-center rounded-full border text-xl transition ${
            tone === 'dark'
              ? 'border-white/15 text-white/75 hover:border-bronze hover:text-white'
              : 'border-line bg-white text-charcoal hover:border-bronze hover:text-bronze-dark'
          }`}
        >
          <Icon />
        </a>
      ))}
    </div>
  );
}

/** Always within reach on a phone: the store's WhatsApp. Not where it would cover buttons (cart, checkout) or where the page has its own (product). */
function WhatsAppButton() {
  const { whatsapp } = useShop();
  const { route } = useLocation();
  if (!whatsapp || route.name === 'checkout' || route.name === 'cart' || route.name === 'product') {
    return null;
  }
  return (
    <a
      href={whatsappLink(whatsapp, 'مرحباً، لدي سؤال عن كشخة.')}
      target="_blank"
      rel="noopener"
      aria-label="راسلنا عبر واتساب"
      className="fixed bottom-5 end-5 z-20 flex h-14 w-14 items-center justify-center rounded-full bg-whatsapp text-3xl text-white shadow-lift transition hover:scale-105 hover:bg-whatsapp-dark"
    >
      <WhatsAppIcon />
    </a>
  );
}
