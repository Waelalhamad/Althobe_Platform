import { Link } from '../components/ui';
import { useTitle } from '../hooks';
import { BASE } from '../router';

export function NotFoundPage() {
  useTitle('الصفحة غير موجودة');
  return (
    <div className="shell flex flex-col items-center pt-16 pb-8 text-center sm:pt-24">
      <img src={`${BASE}kashkha-emblem.svg`} alt="" className="w-24 opacity-60" />
      <p className="tabular mt-6 text-sm font-semibold text-bronze">404</p>
      <h1 className="mt-2 text-3xl font-bold text-charcoal-dark">لم نجد هذه الصفحة</h1>
      <p className="mt-3 max-w-md leading-8 text-ink-muted">
        ربما تغيّر الرابط أو كُتب خطأ. تابع التسوق من الصفحة الرئيسية.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link to="/" className="btn-primary">
          الصفحة الرئيسية
        </Link>
        <Link to="/products" className="btn-outline">
          كل المنتجات
        </Link>
      </div>
    </div>
  );
}
