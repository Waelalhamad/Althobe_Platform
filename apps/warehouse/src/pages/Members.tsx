import {
  Alert,
  Button,
  Card,
  Code,
  ConfirmButton,
  DangerZone,
  EmptyState,
  Field,
  Input,
  PageTitle,
  useToast,
} from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { api, type LoyaltyEntryKind, type LoyaltySettings, type Member } from '../api';
import { errorText, formatMoney } from '../format';
import { PAGES } from '../help';
import { MemberCardSection } from './MemberCard';
import { can, loyaltySettingsQuery, meQuery, memberQuery, membersQuery } from '../queries';
import { useNoResult } from '../usage';

// العضوية والنقاط (ADR-021): members of the store, their points, and the rules.

const ENTRY_KIND: Record<LoyaltyEntryKind, string> = {
  EARN: 'كسب من شرية',
  REDEEM: 'صرف بشرية',
  REVERSE: 'سحب بمرتجع',
  RETURN: 'رجوع بمرتجع',
  ADJUST: 'تعديل يدوي',
  EXPIRE: 'انتهت صلاحيتها',
  BIRTHDAY: 'هدية عيد ميلاد',
};

const date = (iso: string) => new Date(iso).toLocaleDateString('ar-SY-u-nu-latn');

/** Points and what they are worth, e.g. «120 نقطة = 6.00 $». */
export function PointsText({ points, value }: { points: number; value: string }) {
  return (
    <span className="tabular">
      {points} نقطة = {formatMoney(value, 'USD')}
    </span>
  );
}

function useRefreshMembers() {
  const queryClient = useQueryClient();
  return async () => queryClient.invalidateQueries({ queryKey: ['loyalty'] });
}

/** الأعضاء: find a member by name, phone or card; register a new one. */
export function MembersPage() {
  const { data: user } = useQuery(meQuery);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const { data: members = [], isLoading } = useQuery(membersQuery(q.trim()));
  useNoResult(Boolean(q.trim()) && !isLoading && members.length === 0);
  const navigate = useNavigate();

  return (
    <>
      <PageTitle
        intro={PAGES.members}
        actions={
          <>
            {can(user, 'loyalty.settings') && (
              <Link to="/settings/loyalty">
                <Button variant="secondary">قواعد النقاط</Button>
              </Link>
            )}
            {can(user, 'members.manage') && (
              <Button onClick={() => setAdding((a) => !a)}>+ عضو جديد</Button>
            )}
          </>
        }
      >
        الأعضاء
      </PageTitle>

      {adding && (
        <NewMemberForm
          onDone={(m) => {
            setAdding(false);
            void navigate({ to: '/members/$memberId', params: { memberId: m.id } });
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="دوّر بالاسم أو التلفون أو رقم الكرت…"
        className="mb-4 min-h-12 text-lg"
        aria-label="بحث"
      />

      {isLoading ? (
        <p className="text-ink-muted">جارٍ التحميل…</p>
      ) : members.length === 0 ? (
        <EmptyState title={q.trim() ? 'ما في عضو بهالبحث' : 'لسا ما في أعضاء'}>
          كل زبون بيطلب كرت عضوية بيتسجّل بالاسم والتلفون، من هون أو من نقطة البيع بزر «عضو».
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-stone bg-white">
          <table className="w-full text-start">
            <thead className="bg-blush text-sm">
              <tr>
                <th className="p-3 text-start">الكرت</th>
                <th className="p-3 text-start">الاسم</th>
                <th className="p-3 text-start">التلفون</th>
                <th className="p-3 text-start">النقاط</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id} className="border-t border-stone hover:bg-surface">
                  <td className="p-3">
                    <Link
                      to="/members/$memberId"
                      params={{ memberId: m.id }}
                      className="text-brand"
                    >
                      <Code>{m.code}</Code>
                    </Link>
                  </td>
                  <td className="p-3">
                    <Link to="/members/$memberId" params={{ memberId: m.id }}>
                      <span className="font-bold">{m.nameAr}</span>
                      {!m.isActive && <span className="ms-2 text-sm text-bad">موقوف</span>}
                    </Link>
                  </td>
                  <td className="p-3">
                    <Code>{m.phone}</Code>
                  </td>
                  <td className="p-3">
                    <PointsText points={m.points} value={m.pointsValue} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** A new member: the Arabic name and a phone are enough; the rest can wait. */
export function NewMemberForm({
  onDone,
  onCancel,
  compact,
}: {
  onDone: (m: Member) => void;
  onCancel: () => void;
  compact?: boolean;
}) {
  const refresh = useRefreshMembers();
  const toast = useToast();
  const [nameAr, setNameAr] = useState('');
  const [phone, setPhone] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const create = useMutation({
    mutationFn: async () =>
      api.createMember({
        nameAr: nameAr.trim(),
        phone,
        ...(nameEn.trim() ? { nameEn: nameEn.trim() } : {}),
        ...(birthDate ? { birthDate } : {}),
      }),
    onSuccess: async (m) => {
      await refresh();
      toast(`انسجّل ${m.nameAr} — رقم الكرت ${m.code}`);
      onDone(m);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (nameAr.trim() && phone.trim()) create.mutate();
  };
  return (
    <Card className={compact ? '' : 'mb-4 max-w-2xl'}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="الاسم بالعربي">
            <Input autoFocus value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
          </Field>
          <Field label="التلفون">
            <Input
              dir="ltr"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="09…"
            />
          </Field>
          {!compact && (
            <>
              <Field label="الاسم بالإنكليزي (للكرت، اختياري)">
                <Input dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
              </Field>
              <Field label="تاريخ الميلاد (اختياري)">
                <Input
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                />
              </Field>
            </>
          )}
        </div>
        {create.isError && <Alert>{errorText(create.error)}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" disabled={!nameAr.trim() || !phone.trim() || create.isPending}>
            سجّل العضو
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            إلغاء
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** صفحة العضو: their card number, points, details, and every point in and out. */
export function MemberPage() {
  const { memberId } = useParams({ from: '/app/members/$memberId' });
  const { data: user } = useQuery(meQuery);
  const { data: m, error } = useQuery(memberQuery(memberId));
  const refresh = useRefreshMembers();
  const toast = useToast();
  const setActive = useMutation({
    mutationFn: async (isActive: boolean) => api.updateMember(memberId, { isActive }),
    onSuccess: async (r) => {
      await refresh();
      toast(r.isActive ? 'رجع العضو' : 'انوقف العضو');
    },
  });

  if (error) return <Alert>{errorText(error)}</Alert>;
  if (!m) return <p className="text-ink-muted">جارٍ التحميل…</p>;

  return (
    <>
      <PageTitle intro={PAGES.member}>
        {m.nameAr} {!m.isActive && <span className="text-base text-bad">(موقوف)</span>}
      </PageTitle>

      <div className="mb-4 grid gap-4 md:grid-cols-2">
        <Card>
          <div className="text-ink-muted">رقم الكرت</div>
          <div className="text-2xl font-bold">
            <Code>{m.code}</Code>
          </div>
          <div className="mt-3 text-ink-muted">الرصيد</div>
          <div className="text-3xl font-bold">
            <PointsText points={m.points} value={m.pointsValue} />
          </div>
          {m.expiringSoon > 0 && (
            <div className="mt-2 font-bold text-warn">
              {m.expiringSoon} نقطة بتنتهي خلال 30 يوم إذا ما انصرفت
            </div>
          )}
          <div className="mt-2 text-sm text-ink-muted">عضو من {date(m.createdAt)}</div>
        </Card>
        {can(user, 'members.manage') && <EditMember member={m} />}
      </div>

      <MemberCardSection member={m} canEdit={can(user, 'members.manage')} />

      {can(user, 'loyalty.settings') && <AdjustPoints memberId={m.id} />}

      <h2 className="mb-2 mt-6 text-lg font-bold">سجل النقاط</h2>
      {m.entries.length === 0 ? (
        <EmptyState title="لسا ما في نقاط">
          النقاط بتنزل لحالها مع كل شرية، لما يقدّم الكرت بنقطة البيع.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-stone bg-white">
          <table className="w-full">
            <thead className="bg-blush text-sm">
              <tr>
                <th className="p-3 text-start">التاريخ</th>
                <th className="p-3 text-start">الحركة</th>
                <th className="p-3 text-start">النقاط</th>
                <th className="p-3 text-start">ملاحظة</th>
                <th className="p-3 text-start">بواسطة</th>
              </tr>
            </thead>
            <tbody>
              {m.entries.map((e) => (
                <tr key={e.id} className="border-t border-stone">
                  <td className="p-3">{date(e.createdAt)}</td>
                  <td className="p-3">
                    {e.saleId ? (
                      <Link
                        to="/pos/receipts/$saleId"
                        params={{ saleId: e.saleId }}
                        search={{ print: false }}
                        className="text-brand"
                      >
                        {ENTRY_KIND[e.kind]}
                      </Link>
                    ) : (
                      ENTRY_KIND[e.kind]
                    )}
                  </td>
                  <td
                    className={`tabular p-3 font-bold ${e.points > 0 ? 'text-ok' : 'text-bad'}`}
                    dir="ltr"
                  >
                    {e.points > 0 ? `+${e.points}` : e.points}
                  </td>
                  <td className="p-3 text-ink-muted">{e.note}</td>
                  <td className="p-3 text-ink-muted">{e.createdBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {can(user, 'members.manage') && (
        <DangerZone note="الإيقاف بيمنع العضو يكسب أو يصرف نقاط، وبيضل سجله ورصيده. بترجعه بأي وقت.">
          {m.isActive ? (
            <ConfirmButton variant="danger" onConfirm={() => setActive.mutate(false)}>
              إيقاف العضو
            </ConfirmButton>
          ) : (
            <Button onClick={() => setActive.mutate(true)}>رجّع العضو</Button>
          )}
        </DangerZone>
      )}
    </>
  );
}

function EditMember({ member: m }: { member: Member }) {
  const refresh = useRefreshMembers();
  const toast = useToast();
  const [nameAr, setNameAr] = useState(m.nameAr);
  const [nameEn, setNameEn] = useState(m.nameEn ?? '');
  const [phone, setPhone] = useState(m.phone);
  const [birthDate, setBirthDate] = useState(m.birthDate ?? '');
  const save = useMutation({
    mutationFn: async () =>
      api.updateMember(m.id, {
        nameAr: nameAr.trim(),
        nameEn: nameEn.trim(),
        phone,
        birthDate: birthDate || null,
      }),
    onSuccess: async () => {
      await refresh();
      toast('انحفظ');
    },
  });
  const changed =
    nameAr !== m.nameAr ||
    nameEn !== (m.nameEn ?? '') ||
    phone !== m.phone ||
    birthDate !== (m.birthDate ?? '');
  return (
    <Card>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (changed && nameAr.trim()) save.mutate();
        }}
        className="grid gap-3 sm:grid-cols-2"
      >
        <Field label="الاسم بالعربي">
          <Input value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <Field label="الاسم بالإنكليزي">
          <Input dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
        <Field label="التلفون">
          <Input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="تاريخ الميلاد">
          <Input type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
        </Field>
        {save.isError && (
          <div className="sm:col-span-2">
            <Alert>{errorText(save.error)}</Alert>
          </div>
        )}
        <div>
          <Button type="submit" variant="secondary" disabled={!changed || save.isPending}>
            حفظ التعديل
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Points by hand, with a reason (a gift, a mistake); for whoever sets the rules. */
function AdjustPoints({ memberId }: { memberId: string }) {
  const refresh = useRefreshMembers();
  const toast = useToast();
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const n = Number(points);
  const valid = Number.isInteger(n) && n !== 0 && reason.trim() !== '';
  const adjust = useMutation({
    mutationFn: async () => api.adjustPoints(memberId, { points: n, reason: reason.trim() }),
    onSuccess: async (m) => {
      await refresh();
      setPoints('');
      setReason('');
      toast(`صار رصيده ${m.points} نقطة`);
    },
  });
  return (
    <Card className="max-w-2xl">
      <h2 className="mb-2 font-bold">تعديل النقاط يدوياً</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) adjust.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <Field label="النقاط (+ زيادة، − نقص)">
          <Input
            dir="ltr"
            inputMode="numeric"
            value={points}
            onChange={(e) => setPoints(e.target.value)}
            className="w-32"
          />
        </Field>
        <div className="min-w-56 flex-1">
          <Field label="السبب">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
        <Button type="submit" variant="secondary" disabled={!valid || adjust.isPending}>
          سجّل
        </Button>
      </form>
      {adjust.isError && <Alert>{errorText(adjust.error)}</Alert>}
    </Card>
  );
}

/** «العضوية والنقاط»: how points are earned and what they are worth. */
export function LoyaltySettingsPage() {
  const { data: settings } = useQuery(loyaltySettingsQuery);
  if (!settings) return <p className="text-ink-muted">جارٍ التحميل…</p>;
  return <SettingsForm settings={settings} />;
}

function SettingsForm({ settings }: { settings: LoyaltySettings }) {
  const refresh = useRefreshMembers();
  const toast = useToast();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [perUsd, setPerUsd] = useState(String(settings.pointsPerUsd));
  const [valueCents, setValueCents] = useState(String(settings.pointValueCents));
  const [minRedeem, setMinRedeem] = useState(String(settings.minRedeem));
  const [expiry, setExpiry] = useState(String(settings.expiryMonths));
  const [birthday, setBirthday] = useState(String(settings.birthdayPoints));
  const ints = [perUsd, valueCents, minRedeem].map(Number);
  const extras = [expiry, birthday].map(Number);
  const valid =
    ints.every((v) => Number.isInteger(v) && v >= 1) &&
    extras.every((v) => Number.isInteger(v) && v >= 0) &&
    extras[0]! <= 120;
  const [p, v] = ints as [number, number, number];
  const valueChanged = Number(valueCents) !== settings.pointValueCents;
  const save = useMutation({
    mutationFn: async () =>
      api.updateLoyaltySettings({
        enabled,
        pointsPerUsd: p,
        pointValueCents: v,
        minRedeem: ints[2]!,
        expiryMonths: extras[0]!,
        birthdayPoints: extras[1]!,
      }),
    onSuccess: async () => {
      await refresh();
      toast('انحفظت قواعد النقاط');
    },
  });

  return (
    <>
      <PageTitle intro={PAGES.loyaltySettings}>العضوية والنقاط</PageTitle>
      <Card className="max-w-2xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) save.mutate();
          }}
          className="flex flex-col gap-4"
        >
          <label className="flex min-h-12 items-center gap-3 text-lg font-bold">
            <input
              type="checkbox"
              className="size-6"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            النقاط شغّالة
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="نقاط على كل 1 $">
              <Input
                dir="ltr"
                inputMode="numeric"
                value={perUsd}
                onChange={(e) => setPerUsd(e.target.value)}
              />
            </Field>
            <Field label="قيمة النقطة (سنت)">
              <Input
                dir="ltr"
                inputMode="numeric"
                value={valueCents}
                onChange={(e) => setValueCents(e.target.value)}
              />
            </Field>
            <Field label="أقل عدد نقاط بينصرف">
              <Input
                dir="ltr"
                inputMode="numeric"
                value={minRedeem}
                onChange={(e) => setMinRedeem(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="النقاط بتنتهي بعد (شهر، 0 = ما بتنتهي)">
              <Input
                dir="ltr"
                inputMode="numeric"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
              />
            </Field>
            <Field label="نقاط هدية بشهر عيد الميلاد (0 = بلا هدية)">
              <Input
                dir="ltr"
                inputMode="numeric"
                value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
              />
            </Field>
          </div>
          {valid && (
            <p className="rounded-xl bg-blush p-3">
              على شرية بـ 100 $ بيكسب <b className="tabular">{p * 100}</b> نقطة، بتسوى{' '}
              <b className="tabular">{formatMoney(String(p * 100 * v), 'USD')}</b> — يعني بيرجعله{' '}
              <b className="tabular">{p * v}%</b> من شريته.
              {extras[0]! > 0 && <> كل نقطة بتنتهي بعد {extras[0]} شهر من الشرية يلي جابتها.</>}
              {extras[1]! > 0 && (
                <>
                  {' '}
                  بشهر عيد ميلاده بتنزله {extras[1]} نقطة هدية ={' '}
                  {formatMoney(String(extras[1]! * v), 'USD')}.
                </>
              )}
            </p>
          )}
          {valueChanged && (
            <Alert tone="warn">
              تغيير قيمة النقطة بيغيّر قيمة كل النقاط يلي مع الزبائن هلق، وبينسجّل الفرق بالحسابات.
            </Alert>
          )}
          {save.isError && <Alert>{errorText(save.error)}</Alert>}
          <div>
            <Button type="submit" disabled={!valid || save.isPending}>
              حفظ
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}
