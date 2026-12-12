import { Alert, Button, Card, Field, Input, PageTitle, useToast } from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { api, type StoreSettings, type StoreSettingsInput } from '../api';
import { errorText, fromMinorUnits, toMinorUnits } from '../format';
import { PAGES } from '../help';

// إعدادات المتجر الإلكتروني (ADR-024): how customers reach كشخة, and what delivery costs to each
// governorate. Only store.publish (the owner, a manager) reaches it.

type TextKey = Exclude<keyof StoreSettings, 'pickup' | 'zones'>;
interface ZoneForm {
  code: string;
  name: string;
  /** Pounds as typed; empty: told when the order is confirmed. */
  fee: string;
  days: string;
  isActive: boolean;
}
interface Form extends Record<TextKey, string> {
  pickup: boolean;
  zones: ZoneForm[];
}

function toForm(s: StoreSettings): Form {
  return {
    whatsapp: s.whatsapp ?? '',
    phone: s.phone ?? '',
    address: s.address ?? '',
    hours: s.hours ?? '',
    instagram: s.instagram ?? '',
    facebook: s.facebook ?? '',
    tiktok: s.tiktok ?? '',
    announcement: s.announcement ?? '',
    pickup: s.pickup,
    zones: s.zones.map((z) => ({
      code: z.code,
      name: z.name,
      fee: z.fee === null ? '' : fromMinorUnits(z.fee, 'SYP'),
      days: z.days ?? '',
      isActive: z.isActive,
    })),
  };
}

const feeOk = (fee: string) => fee.trim() === '' || toMinorUnits(fee, 'SYP') !== null;
const whatsappOk = (v: string) => /^(\d{9,15})?$/.test(v.replace(/[\s+-]/g, ''));

export function StoreSettingsPage() {
  const { data, error } = useQuery({ queryKey: ['store-settings'], queryFn: api.storeSettings });
  if (error) return <Alert>{errorText(error)}</Alert>;
  if (!data) return null;
  return <SettingsForm settings={data} />;
}

function SettingsForm({ settings }: { settings: StoreSettings }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<Form>(() => toForm(settings));
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const setZone = (code: string, patch: Partial<ZoneForm>) =>
    setForm((f) => ({
      ...f,
      zones: f.zones.map((z) => (z.code === code ? { ...z, ...patch } : z)),
    }));

  const save = useMutation({
    mutationFn: async () => {
      const { zones, ...fields } = form;
      const input: StoreSettingsInput = {
        whatsapp: fields.whatsapp.replace(/\D/g, '') || null,
        phone: fields.phone.trim() || null,
        address: fields.address.trim() || null,
        hours: fields.hours.trim() || null,
        instagram: fields.instagram.trim() || null,
        facebook: fields.facebook.trim() || null,
        tiktok: fields.tiktok.trim() || null,
        announcement: fields.announcement.trim() || null,
        pickup: fields.pickup,
        zones: zones.map((z) => ({
          code: z.code,
          fee: z.fee.trim() ? toMinorUnits(z.fee, 'SYP') : null,
          days: z.days.trim() || null,
          isActive: z.isActive,
        })),
      };
      return api.setStoreSettings(input);
    },
    onSuccess: (next) => {
      queryClient.setQueryData(['store-settings'], next);
      setForm(toForm(next));
      toast('حُفظت إعدادات المتجر، وتظهر للزبائن فوراً');
    },
  });

  const badFees = form.zones.filter((z) => !feeOk(z.fee));
  const ready = badFees.length === 0 && whatsappOk(form.whatsapp);
  const text = (key: TextKey) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }),
  });

  return (
    <>
      <Link to="/settings" className="text-sm text-brand">
        → الإعدادات
      </Link>
      <PageTitle
        intro={PAGES.storeSettings}
        actions={
          <Link to="/orders" className="text-brand underline">
            الطلبات ←
          </Link>
        }
      >
        إعدادات المتجر الإلكتروني
      </PageTitle>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-4"
      >
        <Card>
          <h2 className="mb-3 text-lg font-bold">التواصل</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="رقم واتساب"
              hint="بالصيغة الدولية، أرقام فقط بدون + أو 00، مثل 963933123456"
            >
              <Input {...text('whatsapp')} dir="ltr" inputMode="tel" className="text-end" />
            </Field>
            <Field label="رقم الهاتف" hint="كما يُعرض للزبون، مثل 0933 123 456">
              <Input {...text('phone')} dir="ltr" inputMode="tel" className="text-end" />
            </Field>
            <Field label="العنوان">
              <Input {...text('address')} maxLength={300} />
            </Field>
            <Field label="أوقات الدوام" hint="مثل: كل يوم من 10 صباحاً حتى 10 مساءً">
              <Input {...text('hours')} maxLength={200} />
            </Field>
          </div>
          {!whatsappOk(form.whatsapp) && (
            <div className="mt-3">
              <Alert tone="warn">رقم واتساب يجب أن يكون من 9 إلى 15 رقماً بالصيغة الدولية.</Alert>
            </div>
          )}
        </Card>

        <Card>
          <h2 className="mb-3 text-lg font-bold">صفحات التواصل الاجتماعي</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="إنستغرام">
              <Input {...text('instagram')} dir="ltr" placeholder="https://instagram.com/…" />
            </Field>
            <Field label="فيسبوك">
              <Input {...text('facebook')} dir="ltr" placeholder="https://facebook.com/…" />
            </Field>
            <Field label="تيك توك">
              <Input {...text('tiktok')} dir="ltr" placeholder="https://tiktok.com/@…" />
            </Field>
          </div>
        </Card>

        <Card>
          <h2 className="mb-3 text-lg font-bold">شريط الإعلان</h2>
          <Field
            label="نص الشريط أعلى المتجر"
            hint="سطر قصير يراه كل زائر، مثل عرض أو موعد. اتركه فارغاً لإخفاء الشريط."
          >
            <Input {...text('announcement')} maxLength={200} />
          </Field>
        </Card>

        <Card>
          <h2 className="mb-3 text-lg font-bold">الاستلام والتوصيل</h2>
          <label className="mb-4 flex items-center gap-3 font-semibold">
            <input
              type="checkbox"
              className="size-5 accent-brand"
              checked={form.pickup}
              onChange={(e) => set({ pickup: e.target.checked })}
            />
            يمكن للزبون استلام طلبه من الفرع
          </label>
          <p className="mb-3 text-sm text-ink-muted">
            المحافظات التي يوصَل إليها، وأجرة التوصيل بالليرة السورية. إن تُركت الأجرة فارغة يرى
            الزبون «تُحدَّد عند التأكيد».
          </p>
          <div className="hidden grid-cols-[11rem_1fr_1fr] gap-3 border-b border-stone pb-2 text-sm text-ink-muted sm:grid">
            <span>المحافظة</span>
            <span>أجرة التوصيل (ل.س)</span>
            <span>مدة التوصيل</span>
          </div>
          <div className="grid">
            {form.zones.map((z) => (
              <div
                key={z.code}
                className={`grid grid-cols-2 items-center gap-x-3 gap-y-2 border-b border-stone/60 py-2 last:border-0 sm:grid-cols-[11rem_1fr_1fr] ${
                  z.isActive ? '' : 'text-ink-muted'
                }`}
              >
                <label className="col-span-2 flex items-center gap-2 font-semibold sm:col-span-1">
                  <input
                    type="checkbox"
                    className="size-5 accent-brand"
                    checked={z.isActive}
                    onChange={(e) => setZone(z.code, { isActive: e.target.checked })}
                  />
                  {z.name}
                  {!z.isActive && <span className="text-xs font-normal">(لا يوصَل إليها)</span>}
                </label>
                <Input
                  aria-label={`أجرة التوصيل إلى ${z.name}`}
                  value={z.fee}
                  onChange={(e) => setZone(z.code, { fee: e.target.value })}
                  inputMode="decimal"
                  dir="ltr"
                  placeholder="تُحدَّد عند التأكيد"
                  disabled={!z.isActive}
                  className={`tabular text-end placeholder:text-end disabled:bg-surface ${
                    feeOk(z.fee) ? '' : 'border-bad'
                  }`}
                />
                <Input
                  aria-label={`مدة التوصيل إلى ${z.name}`}
                  value={z.days}
                  onChange={(e) => setZone(z.code, { days: e.target.value })}
                  placeholder="مثل: 2–3 أيام"
                  maxLength={60}
                  disabled={!z.isActive}
                  className="disabled:bg-surface"
                />
              </div>
            ))}
          </div>
          {badFees.length > 0 && (
            <div className="mt-3">
              <Alert tone="warn">
                أجرة غير صحيحة في: {badFees.map((z) => z.name).join('، ')}. اكتب المبلغ بالأرقام
                فقط، مثل 15000.
              </Alert>
            </div>
          )}
        </Card>

        {save.error && <Alert>{errorText(save.error)}</Alert>}
        {/* The form is long: saving stays in reach at the bottom of the screen. */}
        <div className="sticky bottom-0 -mx-4 border-t border-stone bg-surface/95 px-4 py-3">
          <Button type="submit" size="lg" disabled={!ready || save.isPending}>
            {save.isPending ? 'جارٍ الحفظ…' : 'حفظ الإعدادات'}
          </Button>
        </div>
      </form>
    </>
  );
}
