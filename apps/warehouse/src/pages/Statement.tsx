import {
  Alert,
  Button,
  Card,
  Chip,
  ConfirmButton,
  Field,
  Input,
  useToast,
} from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Party, type PartyStatement, type StatementRow } from '../api';
import { A4 } from '../document-pdf';
import { errorText, formatMoney } from '../format';
import { SendPdf } from './SendPdf';

// كشف حساب (ADR-040): what the supplier or the customer would recognise, on screen and as a PDF. The
// account's own entries, with their corrections, stay below it for the accountant.

const day = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}/${Number(m)}/${y}`;
};
const longDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('ar-SY-u-nu-latn', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus' }).format();

function textOf(row: StatementRow, supplier: boolean): string {
  switch (row.kind) {
    case 'GOODS':
      return `بضاعة — ${row.text}`;
    case 'PAYMENT':
      return row.text ? `دفعة — ${row.text}` : 'دفعة';
    case 'SALE':
      return row.text || (supplier ? 'بضاعة' : 'فاتورة');
    case 'RETURN':
      return row.text || 'مرتجع';
    case 'ADJUSTMENT':
      return row.text;
  }
}

/** The figures of the period, as the other side reads them. */
function figures(s: PartyStatement, supplier: boolean) {
  return [
    { label: 'رصيد أول الفترة', value: s.opening },
    { label: supplier ? 'بضاعة استلمناها' : 'مشترياتكم', value: s.owed },
    { label: supplier ? 'دفعات' : 'دفعاتكم', value: s.settled },
  ];
}

function closingText(s: PartyStatement, supplier: boolean): string {
  if (s.closing.startsWith('-')) return supplier ? 'المدفوع زيادة لدى المورد' : 'رصيد لصالحكم';
  return supplier ? 'الرصيد المستحق لكم' : 'الرصيد المستحق عليكم';
}

const abs = (v: string) => v.replace('-', '');

// ─── The PDF ─────────────────────────────────────────────────────────────────────────────────

const COLUMNS = 'grid grid-cols-[5rem_1fr_3rem_6rem_6rem_6.5rem] gap-2 px-3';

function PdfHeader({ party, s, detailed }: { party: Party; s: PartyStatement; detailed: boolean }) {
  const supplier = party.kind === 'SUPPLIER';
  return (
    <div className="pb-5">
      <div className="flex items-center justify-between">
        <img src="/logo.svg" alt="" className="h-28" />
        <div className="text-end">
          <div className="text-3xl font-bold text-brand">كشف حساب</div>
          <div className="tabular mt-1 font-bold">
            من {longDay(s.from)} إلى {longDay(s.to)}
          </div>
          <div className="tabular text-sm text-ink-muted">
            {detailed ? 'مفصّل · ' : ''}تاريخ الإصدار {longDay(today())}
          </div>
        </div>
      </div>
      <div className="mt-4 rounded-lg border-s-4 border-brand bg-surface px-4 py-2">
        <span className="text-sm text-ink-muted">السيد/ة: </span>
        <span className="text-lg font-bold">{party.nameAr}</span>
      </div>
      <div className="mt-4 grid grid-cols-4 gap-3">
        {figures(s, supplier).map((f) => (
          <div key={f.label} className="rounded-lg border border-stone px-3 py-2">
            <div className="text-xs text-ink-muted">{f.label}</div>
            <div className="tabular text-lg font-bold">{formatMoney(f.value, s.currency)}</div>
          </div>
        ))}
        <div className="rounded-lg bg-brand px-3 py-2 text-white">
          <div className="text-xs">{closingText(s, supplier)}</div>
          <div className="tabular text-lg font-bold">{formatMoney(abs(s.closing), s.currency)}</div>
        </div>
      </div>
    </div>
  );
}

function PdfHead({ supplier }: { supplier: boolean }) {
  return (
    <div className={`${COLUMNS} rounded-t-lg bg-brand py-1.5 text-sm font-bold text-white`}>
      <div>التاريخ</div>
      <div>البيان</div>
      <div className="text-center">العدد</div>
      <div className="text-end">{supplier ? 'بضاعة' : 'مشتريات'}</div>
      <div className="text-end">دفعات</div>
      <div className="text-end">الرصيد</div>
    </div>
  );
}

function PdfRow({
  row,
  s,
  supplier,
  strong,
}: {
  row: StatementRow;
  s: PartyStatement;
  supplier: boolean;
  strong: boolean;
}) {
  const more = !row.amount.startsWith('-');
  const amount = formatMoney(abs(row.amount), s.currency);
  return (
    <div
      className={`${COLUMNS} tabular items-center border-b border-stone py-2 text-sm ${strong ? 'bg-blush font-bold' : ''}`}
    >
      <div>{day(row.date)}</div>
      <div className="font-bold">{textOf(row, supplier)}</div>
      <div className="text-center">{row.quantity ?? ''}</div>
      <div className="text-end">{more ? amount : ''}</div>
      <div className="text-end">{more ? '' : amount}</div>
      <div className="text-end font-bold">{formatMoney(row.balance, s.currency)}</div>
    </div>
  );
}

const itemName = (item: StatementRow['items'][number]) =>
  [item.name, item.title].filter(Boolean).join(' · ');

/** Under its row, in the same columns: a price of a piece must not stand under «دفعات». */
function PdfItem({ item, s }: { item: StatementRow['items'][number]; s: PartyStatement }) {
  return (
    <div
      className={`${COLUMNS} tabular items-center border-b border-stone/60 py-1 text-xs text-ink-muted`}
    >
      <div />
      <div className="leading-snug">
        {itemName(item)}
        {item.unit !== null && (
          <span className="font-bold text-ink"> · {formatMoney(item.unit, s.currency)} للقطعة</span>
        )}
      </div>
      <div className="text-center">{item.quantity}</div>
      <div className="text-end">{formatMoney(item.amount, s.currency)}</div>
      <div />
      <div />
    </div>
  );
}

function PdfClosing({ party, s }: { party: Party; s: PartyStatement }) {
  const supplier = party.kind === 'SUPPLIER';
  return (
    <div className="pt-4">
      <div className="flex justify-end">
        <div className="tabular flex w-96 items-center justify-between rounded-lg bg-brand px-4 py-2 text-white">
          <span className="font-bold">
            {closingText(s, supplier)} حتى {day(s.to)}
          </span>
          <span className="text-xl font-bold">{formatMoney(abs(s.closing), s.currency)}</span>
        </div>
      </div>
      <p className="mt-4 text-sm text-ink-muted">
        يرجى مراجعة الكشف وإعلامنا بأي ملاحظة. التوقيع يعني الموافقة على الرصيد أعلاه.
      </p>
      <div className="mt-6 grid grid-cols-2 gap-16 pb-6 text-center text-sm">
        {['الثوب العربي', party.nameAr].map((who) => (
          <div key={who}>
            <div className="font-bold">{who}</div>
            <div className="mt-10 border-t border-ink-muted pt-1 text-ink-muted">
              الاسم والتوقيع والتاريخ
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SendStatement({
  party,
  s,
  onClose,
}: {
  party: Party;
  s: PartyStatement;
  onClose: () => void;
}) {
  const [detailed, setDetailed] = useState(false);
  const supplier = party.kind === 'SUPPLIER';
  const hasItems = s.rows.some((r) => r.items.length > 0);
  return (
    <SendPdf
      heading={`كشف حساب ${party.nameAr}`}
      version={`${party.id} ${s.from} ${s.to} ${s.closing} ${s.rows.length} ${detailed}`}
      phone={party.phone ?? ''}
      message={`مرحباً ${party.nameAr}، مرفق كشف حسابكم مع الثوب العربي حتى ${day(s.to)}. ${closingText(s, supplier)}: ${formatMoney(abs(s.closing), s.currency)}. يرجى المراجعة والتأكيد.`}
      draw={(shop) => ({
        title: `كشف حساب ${party.nameAr.replace(/[\\/:*?"<>|]/g, '-')} ${s.to}`,
        size: A4,
        header: <PdfHeader party={party} s={s} detailed={detailed} />,
        nextHeader: (
          <div className="flex items-center justify-between pb-4">
            <img src="/logo-mark.svg" alt="" className="h-12" />
            <div className="tabular font-bold">
              تابع كشف حساب {party.nameAr} · حتى {day(s.to)}
            </div>
          </div>
        ),
        tableHead: <PdfHead supplier={supplier} />,
        rows: s.rows.flatMap((row, i) => [
          <PdfRow
            key={i}
            row={row}
            s={s}
            supplier={supplier}
            strong={detailed && row.items.length > 0}
          />,
          ...(detailed
            ? row.items.map((item, n) => <PdfItem key={`${i}-${n}`} item={item} s={s} />)
            : []),
        ]),
        closing: <PdfClosing party={party} s={s} />,
        shop,
      })}
      onClose={onClose}
    >
      {hasItems && (
        <div>
          <div className="mb-1 font-medium">النوع</div>
          <div className="flex gap-2">
            <Chip selected={!detailed} onClick={() => setDetailed(false)}>
              مختصر
            </Chip>
            <Chip selected={detailed} onClick={() => setDetailed(true)}>
              مفصّل بالأسعار
            </Chip>
          </div>
          <p className="mt-1 text-sm text-ink-muted">
            {detailed ? 'كل موديل: عدده وسعره. للمراجعة.' : 'سطر لكل يوم ونوع بضاعة. للإرسال.'}
          </p>
        </div>
      )}
    </SendPdf>
  );
}

// ─── On screen ───────────────────────────────────────────────────────────────────────────────

type Period = 'LAST' | 'ALL' | 'MONTH' | 'CUSTOM';

export function StatementCard({ party, manage }: { party: Party; manage: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [period, setPeriod] = useState<Period>('LAST');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(today());
  const [sending, setSending] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const supplier = party.kind === 'SUPPLIER';
  const query =
    period === 'ALL'
      ? { from: '2000-01-01' }
      : period === 'MONTH'
        ? { from: `${today().slice(0, 8)}01` }
        : period === 'CUSTOM'
          ? { from: from || undefined, to: to || undefined }
          : {};
  const {
    data: s,
    error,
    isFetching,
  } = useQuery({
    queryKey: ['parties', 'statement', party.id, query],
    queryFn: async () => api.partyStatement(party.id, query),
    placeholderData: (previous) => previous,
  });
  const confirm = useMutation({
    mutationFn: async () =>
      api.confirmStatement(party.id, { through: s!.to, balance: s!.closing }, key),
    onSuccess: async () => {
      setKey(crypto.randomUUID());
      setPeriod('LAST');
      toast('انحفظت المطابقة. الكشف الجاي بيبلّش من هالرصيد');
      await queryClient.invalidateQueries({ queryKey: ['parties'] });
    },
    onError: async () => queryClient.invalidateQueries({ queryKey: ['parties', 'statement'] }),
  });
  const agreed = s?.confirmation;
  const chip = (p: Period, text: string) => (
    <Chip selected={period === p} onClick={() => setPeriod(p)}>
      {text}
    </Chip>
  );

  return (
    <Card className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">كشف الحساب</h2>
        <Button disabled={!s || isFetching} onClick={() => setSending(true)}>
          📄 كشف PDF للإرسال
        </Button>
      </div>
      {agreed && (
        <p className="tabular mt-2 rounded-lg bg-ok-soft px-3 py-2 text-ok">
          ✓ آخر مطابقة: {day(agreed.through)} على <b>{formatMoney(agreed.balance, s.currency)}</b>
          {agreed.by && ` · سجّلها ${agreed.by}`}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        {chip('LAST', agreed ? 'من بعد المطابقة' : 'كل الحساب')}
        {agreed && chip('ALL', 'كل الحساب')}
        {chip('MONTH', 'هالشهر')}
        {chip('CUSTOM', 'فترة تانية')}
        {period === 'CUSTOM' && (
          <>
            <Field label="من">
              <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label="إلى">
              <Input type="date" value={to} max={today()} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </>
        )}
      </div>
      {error && (
        <div className="mt-3">
          <Alert>{errorText(error)}</Alert>
        </div>
      )}
      {s && (
        <>
          <div className="my-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ...figures(s, supplier),
              {
                label: s.closing.startsWith('-') ? 'زيادة مدفوعة' : 'الباقي',
                value: abs(s.closing),
              },
            ].map((f, i) => (
              <div
                key={f.label}
                className={`rounded-xl px-3 py-2 ${i === 3 ? 'bg-blush' : 'bg-surface'}`}
              >
                <div className="text-sm text-ink-muted">{f.label}</div>
                <div className="tabular text-xl font-bold">{formatMoney(f.value, s.currency)}</div>
              </div>
            ))}
          </div>
          {s.rows.length === 0 ? (
            <p className="text-ink-muted">ما في حركات بهالفترة.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-blush text-sm text-ink-muted">
                  <tr>
                    {[
                      'التاريخ',
                      'البيان',
                      'العدد',
                      supplier ? 'بضاعة' : 'مشتريات',
                      'دفعات',
                      'الرصيد',
                    ].map((h) => (
                      <th key={h} className="p-2 text-start">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {s.rows.map((r, i) => {
                    const more = !r.amount.startsWith('-');
                    const amount = formatMoney(abs(r.amount), s.currency);
                    return [
                      <tr key={i} className="tabular border-t border-stone">
                        <td className="p-2 text-ink-muted">{day(r.date)}</td>
                        <td className="p-2 font-medium">
                          {textOf(r, supplier)}
                          {r.items.length > 0 && (
                            <button
                              type="button"
                              className="ms-2 text-sm text-brand underline"
                              onClick={() => setOpen(open === i ? null : i)}
                            >
                              {open === i ? 'إخفاء' : `${r.items.length} موديل`}
                            </button>
                          )}
                        </td>
                        <td className="p-2">{r.quantity ?? ''}</td>
                        <td className="p-2">{more ? amount : ''}</td>
                        <td className="p-2 text-ok">{more ? '' : amount}</td>
                        <td className="p-2 font-bold">{formatMoney(r.balance, s.currency)}</td>
                      </tr>,
                      ...(open === i
                        ? r.items.map((item, n) => (
                            <tr key={`${i}-${n}`} className="tabular bg-surface text-sm">
                              <td />
                              <td className="p-2">{itemName(item)}</td>
                              <td className="p-2">{item.quantity}</td>
                              <td className="p-2">{formatMoney(item.amount, s.currency)}</td>
                              <td className="p-2 text-ink-muted" colSpan={2}>
                                {item.unit !== null &&
                                  `${formatMoney(item.unit, s.currency)} للقطعة`}
                              </td>
                            </tr>
                          ))
                        : []),
                    ];
                  })}
                </tbody>
              </table>
            </div>
          )}
          {manage && !isFetching && (
            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-stone pt-3">
              <ConfirmButton
                variant="secondary"
                disabled={confirm.isPending}
                onConfirm={() => confirm.mutate()}
              >
                ✓ تمت المطابقة على {formatMoney(s.closing, s.currency)} حتى {day(s.to)}
              </ConfirmButton>
              <span className="text-sm text-ink-muted">
                بس يوافق {supplier ? 'المورد' : 'الزبون'} على الرصيد. ما بتغيّر شي بالحساب.
              </span>
            </div>
          )}
          {confirm.error && (
            <div className="mt-3">
              <Alert>{errorText(confirm.error)}</Alert>
            </div>
          )}
          {sending && <SendStatement party={party} s={s} onClose={() => setSending(false)} />}
        </>
      )}
    </Card>
  );
}
