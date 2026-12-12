import { useState, type FormEvent } from 'react';
import { api, ApiError, errorText, isSyrianMobile, westernDigits } from '../api';
import { lastOrder } from '../cart';
import { Link, Notice, PageHeader } from '../components/ui';
import { useTitle } from '../hooks';
import { navigate } from '../router';

export function TrackPage() {
  useTitle('تتبّع طلبك');
  const [number, setNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<{ number?: string; phone?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const last = lastOrder.get();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    const n = westernDigits(number).replace(/\D/g, '');
    const found = {
      ...(n ? {} : { number: 'اكتب رقم الطلب كما وصلك، مثل 1001.' }),
      ...(isSyrianMobile(phone) ? {} : { phone: 'اكتب رقم الموبايل الذي طلبت به.' }),
    };
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length) return;
    setSending(true);
    try {
      const { token } = await api.track(n, phone);
      navigate(`/order/${encodeURIComponent(token)}`);
    } catch (err) {
      setSending(false);
      setFailure(
        err instanceof ApiError && err.code === 'ORDER_NOT_FOUND'
          ? 'لم نجد طلباً بهذا الرقم وهذا الموبايل. تأكّد منهما وحاول مرة أخرى.'
          : errorText(err),
      );
    }
  };

  return (
    <div className="shell max-w-xl pt-10 sm:pt-14">
      <PageHeader
        eyebrow="طلباتك"
        title="تتبّع طلبك"
        intro="اكتب رقم الطلب ورقم الموبايل الذي طلبت به، لترى حالة طلبك وتفاصيله."
      />
      <form noValidate onSubmit={(e) => void submit(e)} className="card space-y-5 p-6 sm:p-8">
        <div>
          <label htmlFor="t-number" className="label">
            رقم الطلب
          </label>
          <input
            id="t-number"
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            inputMode="numeric"
            dir="ltr"
            placeholder="1001"
            aria-invalid={!!errors.number}
            className={`field text-right ${errors.number ? 'field-bad' : ''}`}
          />
          {errors.number && (
            <p className="mt-1.5 text-sm font-semibold text-bad">{errors.number}</p>
          )}
        </div>
        <div>
          <label htmlFor="t-phone" className="label">
            رقم الموبايل
          </label>
          <input
            id="t-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            inputMode="tel"
            autoComplete="tel"
            dir="ltr"
            placeholder="09xx xxx xxx"
            aria-invalid={!!errors.phone}
            className={`field text-right ${errors.phone ? 'field-bad' : ''}`}
          />
          {errors.phone && <p className="mt-1.5 text-sm font-semibold text-bad">{errors.phone}</p>}
        </div>
        {failure && <Notice>{failure}</Notice>}
        <button type="submit" disabled={sending} className="btn-primary w-full py-4 text-lg">
          {sending ? 'جارٍ البحث…' : 'اعرض الطلب'}
        </button>
      </form>
      {last && (
        <p className="mt-6 text-center text-ink-muted">
          طلبت من هذا الجهاز من قبل؟{' '}
          <Link to={`/order/${last}`} className="font-bold text-bronze-dark hover:underline">
            اعرض طلبي الأخير
          </Link>
        </p>
      )}
    </div>
  );
}
