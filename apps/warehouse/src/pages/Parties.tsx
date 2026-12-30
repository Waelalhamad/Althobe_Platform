import {
  Alert,
  Button,
  Card,
  Chip,
  ConfirmButton,
  EmptyState,
  Field,
  Input,
  PageTitle,
  Select,
  useToast,
} from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import {
  api,
  type Branch,
  type ClaimResult,
  type Currency,
  type Party,
  type PartyKind,
} from '../api';
import {
  BRANCH,
  CURRENCY_NAME,
  CURRENCY_SYMBOL,
  errorText,
  formatMoney,
  fromUsdCents,
  toMinorUnits,
  toUsdCents,
} from '../format';
import { PAGES } from '../help';
import { CollectDebt } from './CollectDebt';
import { StatementCard } from './Statement';
import {
  boxesQuery,
  can,
  meQuery,
  partiesQuery,
  partiesSummaryQuery,
  partyQuery,
  ratesQuery,
  walletQuery,
} from '../queries';

// Suppliers and customers (ADR-016): «مين إلك عنده، ومين إله عليك», each in their own currency.

const CURRENCIES: Currency[] = ['SYP', 'USD', 'TRY', 'LYD'];

/** What a party move changes: their page, the totals, the boxes and the books. */
function useRefreshParties() {
  const queryClient = useQueryClient();
  return async () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['parties'] }),
      queryClient.invalidateQueries({ queryKey: ['books'] }),
    ]);
}

const KIND_TEXT: Record<PartyKind, { title: string; owe: string; one: string }> = {
  CUSTOMER: { title: 'إلنا عندهم — الزبائن', owe: 'إلنا عنده', one: 'زبون' },
  SUPPLIER: { title: 'إلهم علينا — الموردون', owe: 'إله علينا', one: 'مورد' },
};

/** الموردون والزبائن: the two lists with what is outstanding, and what has no name on it. */
export function PartiesPage() {
  const { data: user } = useQuery(meQuery);
  const { data: summary } = useQuery(partiesSummaryQuery);
  const { data: all = [], isLoading } = useQuery(partiesQuery());
  const [adding, setAdding] = useState<PartyKind | null>(null);
  const manage = can(user, 'parties.manage');

  return (
    <>
      <PageTitle intro={PAGES.parties}>الموردون والزبائن</PageTitle>

      {summary && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2">
          <Total title="إلنا عند الزبائن" rows={summary.customers} />
          <Total title="علينا للموردين" rows={summary.suppliers} />
        </div>
      )}

      {summary && summary.books.payable.unassigned !== '0' && (
        <Unassigned side="PAYABLE" amount={summary.books.payable.unassigned} manage={manage} />
      )}
      {summary && summary.books.receivable.unassigned !== '0' && (
        <Unassigned
          side="RECEIVABLE"
          amount={summary.books.receivable.unassigned}
          manage={manage}
        />
      )}

      {isLoading && <p className="text-ink-muted">جارٍ التحميل…</p>}
      {(['CUSTOMER', 'SUPPLIER'] as const).map((kind) => {
        const list = all.filter((p) => p.kind === kind);
        return (
          <section key={kind} className="mb-8">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold">{KIND_TEXT[kind].title}</h2>
              {manage && adding !== kind && (
                <Button variant="secondary" onClick={() => setAdding(kind)}>
                  + {KIND_TEXT[kind].one} جديد
                </Button>
              )}
            </div>
            {adding === kind && <PartyForm kind={kind} onDone={() => setAdding(null)} />}
            {!isLoading && list.length === 0 && adding !== kind ? (
              <EmptyState title={kind === 'CUSTOMER' ? 'لا يوجد زبائن بعد' : 'لا يوجد موردون بعد'}>
                {kind === 'CUSTOMER'
                  ? 'أضف الزبون الذي يأخذ على الحساب من المتجر، أو تاجر الجملة. بعدها تختاره في نقطة البيع أو عند إخراج البضاعة.'
                  : 'أضف كل مورد بعملته. بعدها تختاره عند استلام البضاعة، فيُكتب لك كم عليك له.'}
              </EmptyState>
            ) : (
              list.length > 0 && <PartyTable parties={list} />
            )}
          </section>
        );
      })}
    </>
  );
}

function Total({ title, rows }: { title: string; rows: { currency: Currency; amount: string }[] }) {
  return (
    <Card>
      <div className="text-sm text-ink-muted">{title}</div>
      {rows.length === 0 ? (
        <div className="text-xl font-bold">لا شيء</div>
      ) : (
        rows.map((r) => (
          <div key={r.currency} className="tabular text-xl font-bold">
            {formatMoney(r.amount, r.currency)}
          </div>
        ))
      )}
    </Card>
  );
}

function PartyTable({ parties }: { parties: Party[] }) {
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full">
        <tbody>
          {parties.map((p) => (
            <tr key={p.id} className="border-t border-stone first:border-0">
              <td className="p-3">
                <Link
                  to="/finance/parties/$partyId"
                  params={{ partyId: p.id }}
                  className="font-medium text-brand"
                >
                  {p.nameAr}
                </Link>
                {p.phone && <span className="text-sm text-ink-muted"> · {p.phone}</span>}
              </td>
              <td className="p-3 text-sm text-ink-muted">{CURRENCY_NAME[p.currency]}</td>
              <td
                className={`tabular p-3 text-end font-bold ${p.balance && BigInt(p.balance) < 0n ? 'text-ok' : ''}`}
              >
                {p.balance === null || p.balance === '0' ? '—' : formatMoney(p.balance, p.currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/**
 * What the books hold with no name on it: receipts confirmed before suppliers existed (or
 * without one). The owner closes it: paid from a box, or already paid before the system.
 */
function Unassigned({
  side,
  amount,
  manage,
}: {
  side: 'PAYABLE' | 'RECEIVABLE';
  amount: string;
  manage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const payable = side === 'PAYABLE';
  return (
    <Card className="mb-6 border-warn">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-bold">
            {payable ? 'بضاعة مستلمة بدون مورد' : 'ديون زبائن بدون اسم'}:{' '}
            <span className="tabular">{formatMoney(amount)}</span>
          </div>
          <div className="text-sm text-ink-muted">
            {payable
              ? 'استلامات قبل إضافة الموردين، أو بدون اختيار مورد. إذا كانت مدفوعة، سكّرها هنا.'
              : 'مبالغ في حساب الزبائن بدون زبون محدد.'}
          </div>
        </div>
        {manage && !open && (
          <Button variant="secondary" onClick={() => setOpen(true)}>
            سكّرها
          </Button>
        )}
      </div>
      {open && <SettleUnassigned side={side} max={amount} onDone={() => setOpen(false)} />}
    </Card>
  );
}

function SettleUnassigned({
  side,
  max,
  onDone,
}: {
  side: 'PAYABLE' | 'RECEIVABLE';
  max: string;
  onDone: () => void;
}) {
  const refresh = useRefreshParties();
  const toast = useToast();
  const { data: boxes = [] } = useQuery(boxesQuery);
  // Goods received with no supplier were, most often, stock owned before the system (F-01).
  const [how, setHow] = useState<'opening' | 'owner' | 'box'>(
    side === 'PAYABLE' ? 'opening' : 'owner',
  );
  const [boxId, setBoxId] = useState('');
  const [amount, setAmount] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const box = boxes.find((b) => b.account.id === boxId);
  const currency: Currency = how === 'box' && box ? box.account.currency! : 'USD';
  const minor = toMinorUnits(amount, currency);
  const settle = useMutation({
    mutationFn: async () =>
      api.settleUnassigned(
        {
          side,
          amount: minor!,
          ...(how === 'box' ? { boxId } : { as: how === 'opening' ? 'OPENING' : 'OWNER' }),
        },
        key,
      ),
    onSuccess: async () => {
      await refresh();
      toast('تم التسكير');
      onDone();
    },
  });

  return (
    <form
      className="mt-4 flex flex-wrap items-end gap-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        settle.mutate();
      }}
    >
      <div className="flex flex-wrap gap-2">
        {side === 'PAYABLE' && (
          <Chip selected={how === 'opening'} onClick={() => setHow('opening')}>
            كانت بضاعة موجودة قبل النظام (رصيد افتتاحي)
          </Chip>
        )}
        <Chip selected={how === 'owner'} onClick={() => setHow('owner')}>
          {side === 'PAYABLE' ? 'كانت مدفوعة من قبل (المالك)' : 'قبضها المالك'}
        </Chip>
        <Chip selected={how === 'box'} onClick={() => setHow('box')}>
          {side === 'PAYABLE' ? 'أدفعها هلق من صندوق' : 'دخلت صندوق'}
        </Chip>
      </div>
      {how === 'box' && (
        <div className="w-64">
          <Field label="الصندوق">
            <Select value={boxId} onChange={(e) => setBoxId(e.target.value)}>
              <option value="">— اختر —</option>
              {boxes
                .filter((b) => b.account.isActive)
                .map((b) => (
                  <option key={b.account.id} value={b.account.id}>
                    {b.account.nameAr}
                  </option>
                ))}
            </Select>
          </Field>
        </div>
      )}
      <div className="w-44">
        <Field label={`المبلغ (${CURRENCY_SYMBOL[currency]})`} hint={`الحد: ${formatMoney(max)}`}>
          <Input
            dir="ltr"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={amount && !minor ? 'border-bad' : ''}
          />
        </Field>
      </div>
      <Button
        type="submit"
        disabled={!minor || minor === '0' || (how === 'box' && !boxId) || settle.isPending}
      >
        تسكير
      </Button>
      <Button variant="ghost" onClick={onDone}>
        إلغاء
      </Button>
      {settle.error && (
        <div className="w-full">
          <Alert>{errorText(settle.error)}</Alert>
        </div>
      )}
    </form>
  );
}

function PartyForm({
  kind,
  party,
  onDone,
}: {
  kind: PartyKind;
  party?: Party;
  onDone: () => void;
}) {
  const refresh = useRefreshParties();
  const toast = useToast();
  const [form, setForm] = useState<{
    nameAr: string;
    phone: string;
    currency: Currency;
    branch: Branch;
    notes: string;
  }>({
    nameAr: party?.nameAr ?? '',
    phone: party?.phone ?? '',
    currency: party?.currency ?? (kind === 'CUSTOMER' ? 'SYP' : 'USD'),
    branch: party?.branch ?? 'SY',
    notes: party?.notes ?? '',
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const save = useMutation({
    mutationFn: async () =>
      party ? api.updateParty(party.id, form) : api.createParty({ kind, ...form }),
    onSuccess: async (p) => {
      await refresh();
      toast(party ? `تم حفظ ${p.nameAr}` : `تمت إضافة ${p.nameAr}`);
      onDone();
    },
  });

  return (
    <Card className="mb-4">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <Field label="الاسم">
          <Input value={form.nameAr} onChange={(e) => set({ nameAr: e.target.value })} required />
        </Field>
        <Field label="الهاتف">
          <Input dir="ltr" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
        </Field>
        <Field
          label="عملة الحساب"
          hint={
            kind !== 'CUSTOMER'
              ? 'بعملة فواتيره'
              : form.currency === 'SYP' || form.currency === 'USD'
                ? 'دين المتجر بينكتب بهالعملة. ما بتتغير بعد أول حركة'
                : '⚠ ما فيك تبيعه بالدين من الكاشير: لازم دولار أو ليرة سورية'
          }
        >
          <Select
            value={form.currency}
            onChange={(e) => set({ currency: e.target.value as Currency })}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {CURRENCY_NAME[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="البلد">
          <Select value={form.branch} onChange={(e) => set({ branch: e.target.value as Branch })}>
            {(['SY', 'LY'] as const).map((b) => (
              <option key={b} value={b}>
                {BRANCH[b]}
              </option>
            ))}
          </Select>
        </Field>
        <div className="sm:col-span-2 lg:col-span-4">
          <Field label="ملاحظات">
            <Input value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </div>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
          <Button type="submit" disabled={!form.nameAr.trim() || save.isPending}>
            حفظ
          </Button>
          <Button variant="ghost" onClick={onDone}>
            إلغاء
          </Button>
        </div>
      </form>
      {save.error && (
        <div className="mt-3">
          <Alert>{errorText(save.error)}</Alert>
        </div>
      )}
    </Card>
  );
}

// ─── One party: the statement ────────────────────────────────────────────────────────────────

const ENTRY_KIND: Record<string, string> = {
  BILL: 'بضاعة استلمناها',
  BILL_CORRECTION: 'تصحيح استلام',
  BILL_RECOST: 'تعديل حسب الكلفة',
  BILL_MOVED: 'نقل استلام',
  PAYMENT: 'دفعنا له',
  PAYMENT_UNDO: 'تراجع عن دفعة',
  INVOICE: 'فاتورة جملة',
  RECEIPT: 'قبضنا منه',
  RECEIPT_UNDO: 'تراجع عن قبض',
  POS_SALE: 'أخذ من المتجر على الحساب',
  POS_REFUND: 'رجّع بضاعة',
};

/** كشف حساب: every bill and payment, newest first, with the balance after each. */
export function PartyPage() {
  const { partyId } = useParams({ from: '/app/finance/parties/$partyId' });
  const { data: user } = useQuery(meQuery);
  const { data: p, error } = useQuery(partyQuery(partyId));
  const [editing, setEditing] = useState(false);
  const [settling, setSettling] = useState(false);
  const [showEntries, setShowEntries] = useState(false);
  const [byWallet, setByWallet] = useState(false);
  const { data: wallet } = useQuery({ ...walletQuery, retry: false });
  const refresh = useRefreshParties();
  const toggle = useMutation({
    mutationFn: async () => api.updateParty(partyId, { isActive: !p!.isActive }),
    onSuccess: async () => refresh(),
  });
  const manage = can(user, 'parties.manage');

  if (error) return <Alert>{errorText(error)}</Alert>;
  if (!p) return <p className="text-ink-muted">جارٍ التحميل…</p>;
  const customer = p.kind === 'CUSTOMER';
  const owes = BigInt(p.balance ?? '0');

  return (
    <>
      <PageTitle intro={PAGES.party}>{p.nameAr}</PageTitle>
      {!p.isActive && (
        <div className="mb-4">
          <Alert tone="warn">موقوف: لا يظهر للاختيار. كشف حسابه محفوظ.</Alert>
        </div>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <Card className={owes !== 0n ? 'border-warn' : undefined}>
          <div className="text-sm text-ink-muted">
            {owes >= 0n
              ? KIND_TEXT[p.kind].owe
              : customer
                ? 'دفع زيادة (له عندنا)'
                : 'دفعنا زيادة (لنا عنده)'}
          </div>
          <div className="tabular text-3xl font-bold">
            {owes === 0n
              ? 'لا شيء'
              : formatMoney((owes < 0n ? -owes : owes).toString(), p.currency)}
          </div>
          <div className="text-sm text-ink-muted">
            {customer ? 'زبون' : 'مورد'} · {CURRENCY_NAME[p.currency]} · {BRANCH[p.branch]}
            {p.phone && ` · ${p.phone}`}
          </div>
          {manage && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => setSettling(true)}>{customer ? 'قبض منه' : 'دفعة له'}</Button>
              {customer && owes > 0n && wallet?.isActive && (
                <Button variant="secondary" onClick={() => setByWallet(true)}>
                  📱 قبض بشام كاش
                </Button>
              )}
              <Button variant="secondary" onClick={() => setEditing(true)}>
                تعديل
              </Button>
              <ConfirmButton variant="ghost" onConfirm={() => toggle.mutate()}>
                {p.isActive ? 'إيقاف' : 'إعادة تفعيل'}
              </ConfirmButton>
            </div>
          )}
        </Card>
        {p.notes && (
          <Card>
            <div className="text-sm text-ink-muted">ملاحظات</div>
            <div>{p.notes}</div>
          </Card>
        )}
      </div>

      {editing && <PartyForm kind={p.kind} party={p} onDone={() => setEditing(false)} />}
      {settling && <SettleForm party={p} onDone={() => setSettling(false)} />}
      {byWallet && wallet && (
        <CollectDebt party={p} wallet={wallet} onClose={() => setByWallet(false)} />
      )}
      <StatementCard party={p} manage={manage} />
      {manage && !customer && p.isActive && p.currency === 'USD' && <SupplierBills party={p} />}
      {manage && !customer && p.isActive && <ClaimReceipts party={p} />}

      <Button variant="ghost" onClick={() => setShowEntries((v) => !v)}>
        {showEntries ? '▴ إخفاء حركات المحاسبة' : `▾ حركات المحاسبة (${p.entries.length})`}
      </Button>
      {showEntries && p.entries.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full">
            <thead className="bg-blush text-sm text-ink-muted">
              <tr>
                <th className="p-2 text-start">التاريخ</th>
                <th className="p-2 text-start">الحركة</th>
                <th className="p-2 text-start">المبلغ</th>
                <th className="p-2 text-start">الرصيد</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {p.entries.map((e) => (
                <tr key={e.id} className="border-t border-stone">
                  <td className="tabular p-2 text-ink-muted">
                    {new Date(e.paidOn ?? e.createdAt).toLocaleDateString('ar-SY-u-nu-latn')}
                  </td>
                  <td className={`p-2 ${e.undone ? 'line-through opacity-60' : ''}`}>
                    {e.journalEntryId ? (
                      <Link
                        to="/finance/entries/$entryId"
                        params={{ entryId: e.journalEntryId }}
                        className="text-brand"
                      >
                        {ENTRY_KIND[e.kind]}
                      </Link>
                    ) : (
                      ENTRY_KIND[e.kind]
                    )}
                    {e.note && <span className="text-sm text-ink-muted"> · {e.note}</span>}
                  </td>
                  <td className={`tabular p-2 font-bold ${BigInt(e.amount) < 0n ? 'text-ok' : ''}`}>
                    {BigInt(e.amount) > 0n ? '+' : '−'}
                    {formatMoney(e.amount.replace('-', ''), p.currency)}
                  </td>
                  <td className="tabular p-2">{formatMoney(e.balance, p.currency)}</td>
                  <td className="p-2">
                    {manage && !e.undone && (e.kind === 'PAYMENT' || e.kind === 'RECEIPT') && (
                      <UndoPayment partyId={p.id} entryId={e.id} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

/** A payment written by mistake (ADR-040): both it and its undoing stay here, and off the statement. */
function UndoPayment({ partyId, entryId }: { partyId: string; entryId: string }) {
  const refresh = useRefreshParties();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const undo = useMutation({
    mutationFn: async () => api.undoPayment(partyId, entryId, reason.trim(), key),
    onSuccess: async () => {
      toast('انلغت الدفعة، ورجع الرصيد متل ما كان');
      await refresh();
    },
  });
  if (!asking) {
    return (
      <Button variant="ghost" onClick={() => setAsking(true)}>
        تراجع
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        autoFocus
        value={reason}
        placeholder="ليش؟ مثال: المبلغ غلط"
        aria-label="سبب التراجع"
        onChange={(e) => setReason(e.target.value)}
      />
      <Button
        variant="danger"
        disabled={reason.trim().length < 3 || undo.isPending}
        onClick={() => undo.mutate()}
      >
        الغِ الدفعة
      </Button>
      <Button variant="ghost" onClick={() => setAsking(false)}>
        رجوع
      </Button>
      {undo.error && <Alert>{errorText(undo.error)}</Alert>}
    </div>
  );
}

/**
 * Receipts confirmed with no supplier (or as stock owned before the system) that were this
 * supplier's after all: by day, to pick from. They become bills on this account; the stock and
 * its cost do not change.
 */
function ClaimReceipts({ party }: { party: Party }) {
  const { data: receipts = [] } = useQuery({
    queryKey: ['parties', 'unsourced'],
    queryFn: async () => api.unsourcedReceipts(),
  });
  const refresh = useRefreshParties();
  const toast = useToast();
  const days = [...new Set(receipts.map((r) => r.committedAt.slice(0, 10)))];
  const [off, setOff] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<ClaimResult | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const chosen = receipts.filter((r) => !off.has(r.committedAt.slice(0, 10)));
  const sessionIds = chosen.map((r) => r.sessionId);

  const look = useMutation({
    mutationFn: async () =>
      api.claimReceipts(party.id, { sessionIds, dryRun: true }, crypto.randomUUID()),
    onSuccess: setPreview,
  });
  const claim = useMutation({
    mutationFn: async () => api.claimReceipts(party.id, { sessionIds }, key),
    onSuccess: async (r) => {
      toast(`صار على ${party.nameAr} ${formatMoney(r.value)} — ${r.receipts} استلام`);
      setPreview(null);
      setKey(crypto.randomUUID());
      await refresh();
    },
  });
  if (!receipts.length) return null;

  return (
    <Card className="mb-6 border-warn">
      <h2 className="text-lg font-bold">استلامات بدون مورد</h2>
      <p className="mt-1 text-sm text-ink-muted">
        بضاعة استلمتها بدون ما تختار مورد، أو سجّلتها «كانت موجودة قبل النظام». إذا كانت من{' '}
        {party.nameAr}، بتنحط عليه كدين. المخزون والتكلفة والربح ما بيتغيروا، والملصقات متل ما هي.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {days.map((day) => {
          const of = receipts.filter((r) => r.committedAt.slice(0, 10) === day);
          const value = of.reduce((s, r) => s + BigInt(r.value), 0n);
          return (
            <Chip
              key={day}
              selected={!off.has(day)}
              onClick={() => {
                setPreview(null);
                setOff((o) => {
                  const next = new Set(o);
                  if (next.has(day)) next.delete(day);
                  else next.add(day);
                  return next;
                });
              }}
            >
              {new Date(day).toLocaleDateString('ar-SY-u-nu-latn')} · {of.length} استلام ·{' '}
              {of.reduce((n, r) => n + r.pieces, 0)} قطعة · {formatMoney(value.toString())}
            </Chip>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!preview ? (
          <Button disabled={!sessionIds.length || look.isPending} onClick={() => look.mutate()}>
            شوف شو رح يصير
          </Button>
        ) : (
          <>
            <p className="w-full">
              {preview.receipts} استلام، {preview.pieces} قطعة: بيصير على {party.nameAr}{' '}
              <b>{formatMoney(preview.value)}</b>.
              {BigInt(preview.fromOpening) > 0n &&
                ` منها ${formatMoney(preview.fromOpening)} بتطلع من «الأرصدة الافتتاحية».`}
            </p>
            <ConfirmButton disabled={claim.isPending} onConfirm={() => claim.mutate()}>
              سجّلها على {party.nameAr}
            </ConfirmButton>
            <Button variant="ghost" onClick={() => setPreview(null)}>
              رجوع
            </Button>
          </>
        )}
      </div>
      {(look.error ?? claim.error) && (
        <div className="mt-3">
          <Alert>{errorText(look.error ?? claim.error)}</Alert>
        </div>
      )}
    </Card>
  );
}

/**
 * ADR-030: the supplier's receipts. Goods billed at a cost put right since («تعديل الكلفة») bring
 * the debt with them; receipts written on the wrong supplier go to the right one.
 */
function SupplierBills({ party }: { party: Party }) {
  const { data: receipts = [] } = useQuery({
    queryKey: ['parties', 'receipts', party.id],
    queryFn: async () => api.supplierReceipts(party.id),
  });
  const { data: suppliers = [] } = useQuery(partiesQuery('SUPPLIER'));
  const refresh = useRefreshParties();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [toId, setToId] = useState('');
  const [reason, setReason] = useState('');
  const [recostReason, setRecostReason] = useState('الكلفة الصحيحة');
  const [keys, setKeys] = useState(() => [crypto.randomUUID(), crypto.randomUUID()] as const);
  const done = async () => {
    setKeys([crypto.randomUUID(), crypto.randomUUID()]);
    setPicked(new Set());
    await refresh();
  };

  const difference = receipts.reduce((s, r) => s + BigInt(r.difference), 0n);
  const off = receipts.filter((r) => r.difference !== '0');
  const billed = receipts.reduce((s, r) => s + BigInt(r.billed), 0n);
  const chosen = receipts.filter((r) => picked.has(r.sessionId));
  const recost = useMutation({
    mutationFn: async () => api.recostBills(party.id, { reason: recostReason.trim() }, keys[0]),
    onSuccess: async (r) => {
      toast(`تعدّل دين ${party.nameAr}: ${formatMoney(r.difference)}`);
      await done();
    },
  });
  const move = useMutation({
    mutationFn: async () =>
      api.moveReceipts(
        party.id,
        { toPartyId: toId, sessionIds: chosen.map((r) => r.sessionId), reason: reason.trim() },
        keys[1],
      ),
    onSuccess: async (r) => {
      toast(`انتقل ${r.receipts} استلام (${r.pieces} قطعة) — ${formatMoney(r.value)}`);
      await done();
    },
  });
  if (!receipts.length) return null;

  return (
    <>
      {off.length > 0 && (
        <Card className="mb-6 border-warn">
          <h2 className="text-lg font-bold">الدين مو على الكلفة الصحيحة</h2>
          <p className="mt-1 text-ink-muted">
            كلفة بضاعة {off.length} استلام تعدّلت بعد ما وصلت. الفواتير مسجّلة{' '}
            <b className="tabular">{formatMoney(billed.toString())}</b>، والصحيح{' '}
            <b className="tabular">{formatMoney((billed + difference).toString())}</b> (الفرق{' '}
            <b className="tabular">{formatMoney(difference.toString())}</b>). بينحسب كل يلي
            استلمناه، حتى يلي انباع أو انتقل. الفرق بيروح من «تسوية كلفة البضاعة»، والمخزون
            والصناديق ما بيتغيروا.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="w-72">
              <Field label="السبب">
                <Input value={recostReason} onChange={(e) => setRecostReason(e.target.value)} />
              </Field>
            </div>
            <ConfirmButton
              disabled={recostReason.trim().length < 3 || recost.isPending}
              onConfirm={() => recost.mutate()}
            >
              عدّل الدين حسب الكلفة
            </ConfirmButton>
          </div>
          {recost.error && (
            <div className="mt-3">
              <Alert>{errorText(recost.error)}</Alert>
            </div>
          )}
        </Card>
      )}

      <Card className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">
            استلاماته ({receipts.length}) ·{' '}
            <span className="tabular">{formatMoney(billed.toString())}</span>
          </h2>
          <Button variant="secondary" onClick={() => setOpen((o) => !o)}>
            {open ? 'إخفاء' : 'عرض / نقل لمورد تاني'}
          </Button>
        </div>
        {open && (
          <>
            <p className="mt-1 text-sm text-ink-muted">
              استلام انسجّل على {party.nameAr} بالغلط؟ علّم عليه واختار المورد الصحيح.
            </p>
            <div className="mt-3 max-h-96 overflow-auto">
              <table className="w-full">
                <tbody>
                  {receipts.map((r) => (
                    <tr key={r.sessionId} className="border-t border-stone first:border-0">
                      <td className="p-2">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            className="size-5"
                            checked={picked.has(r.sessionId)}
                            onChange={() =>
                              setPicked((old) => {
                                const next = new Set(old);
                                if (!next.delete(r.sessionId)) next.add(r.sessionId);
                                return next;
                              })
                            }
                          />
                          <span className="tabular">
                            {new Date(r.committedAt).toLocaleDateString('ar-SY-u-nu-latn')}
                          </span>
                        </label>
                      </td>
                      <td className="p-2">{r.goods.join('، ')}</td>
                      <td className="tabular p-2">{r.pieces} قطعة</td>
                      <td className="tabular p-2 text-end font-bold">{formatMoney(r.billed)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {chosen.length > 0 && (
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <div className="w-64">
                  <Field label="انقلهن إلى">
                    <Select value={toId} onChange={(e) => setToId(e.target.value)}>
                      <option value="">— اختر المورد —</option>
                      {suppliers
                        .filter((s) => s.id !== party.id && s.isActive && s.currency === 'USD')
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.nameAr}
                          </option>
                        ))}
                    </Select>
                  </Field>
                </div>
                <div className="w-72">
                  <Field label="السبب">
                    <Input value={reason} onChange={(e) => setReason(e.target.value)} />
                  </Field>
                </div>
                <ConfirmButton
                  disabled={!toId || reason.trim().length < 3 || move.isPending}
                  onConfirm={() => move.mutate()}
                >
                  انقل {chosen.length} استلام ({chosen.reduce((n, r) => n + r.pieces, 0)} قطعة)
                </ConfirmButton>
              </div>
            )}
            {move.error && (
              <div className="mt-3">
                <Alert>{errorText(move.error)}</Alert>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}

/** قبض من زبون · دفعة لمورد: any box; another currency is counted at today's rates. */
function SettleForm({ party, onDone }: { party: Party; onDone: () => void }) {
  const refresh = useRefreshParties();
  const toast = useToast();
  const { data: boxes = [] } = useQuery(boxesQuery);
  const { data: rates = [] } = useQuery(ratesQuery);
  const usable = boxes.filter((b) => b.account.isActive);
  const own = usable.find((b) => b.account.currency === party.currency);
  const [boxId, setBoxId] = useState(own?.account.id ?? '');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  // ADR-040: money that never went through a box here, and a payment from before.
  const [byOwner, setByOwner] = useState(false);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus' }).format();
  const [paidOn, setPaidOn] = useState(today);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const box = byOwner ? undefined : usable.find((b) => b.account.id === boxId);
  const currency = box?.account.currency ?? party.currency;
  const minor = toMinorUnits(amount, currency);
  const customer = party.kind === 'CUSTOMER';
  // Another currency: what it is worth in the party's, at today's rates, before confirming.
  const rateOf = (c: Currency) => (c === 'USD' ? '1' : rates.find((r) => r.currency === c)?.rate);
  const boxRate = rateOf(currency);
  const partyRate = rateOf(party.currency);
  const worth =
    minor && currency !== party.currency && boxRate && partyRate
      ? formatMoney(
          fromUsdCents(toUsdCents(minor, currency, boxRate), party.currency, partyRate),
          party.currency,
        )
      : null;
  const save = useMutation({
    mutationFn: async () =>
      api.settleParty(
        party.id,
        {
          ...(byOwner ? { byOwner } : { boxId }),
          amount: minor!,
          ...(paidOn !== today ? { paidOn } : {}),
          note: note.trim() || undefined,
        },
        key,
      ),
    onSuccess: async () => {
      await refresh();
      toast(customer ? 'تم القبض' : 'تم الدفع');
      if (paidOn === today) onDone();
      else {
        // Old payments come in lists: ready for the next one.
        setAmount('');
        setNote('');
        setKey(crypto.randomUUID());
      }
    },
  });

  return (
    <Card className="mb-6">
      <h2 className="mb-3 font-bold">
        {customer ? `قبض من ${party.nameAr}` : `دفعة إلى ${party.nameAr}`}
      </h2>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <div className="flex w-full flex-wrap gap-2">
          <Chip selected={!byOwner} onClick={() => setByOwner(false)}>
            {customer ? 'دخلت صندوق' : 'من صندوق'}
          </Chip>
          <Chip selected={byOwner} onClick={() => setByOwner(true)}>
            {customer ? 'قبضها المالك، برا الصناديق' : 'دفعها المالك، برا الصناديق'}
          </Chip>
        </div>
        <div className="w-44">
          <Field label={customer ? 'تاريخ القبض' : 'تاريخ الدفع'}>
            <Input
              type="date"
              value={paidOn}
              max={today}
              onChange={(e) => setPaidOn(e.target.value || today)}
            />
          </Field>
        </div>
        <div className={byOwner ? 'hidden' : 'w-64'}>
          <Field label={customer ? 'دخلت إلى صندوق' : 'طلعت من صندوق'}>
            <Select value={boxId} onChange={(e) => setBoxId(e.target.value)}>
              <option value="">— اختر —</option>
              {usable.map((b) => (
                <option key={b.account.id} value={b.account.id}>
                  {b.account.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="w-44">
          <Field
            label={`المبلغ (${CURRENCY_SYMBOL[currency]})`}
            hint={worth ? `≈ ${worth} من حسابه بسعر اليوم` : undefined}
          >
            <Input
              dir="ltr"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className={amount && !minor ? 'border-bad' : ''}
            />
          </Field>
        </div>
        <div className="w-56">
          <Field label="ملاحظة" hint="بتطلع على كشف الحساب">
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        <Button
          type="submit"
          disabled={(!byOwner && !boxId) || !minor || minor === '0' || save.isPending}
        >
          تسجيل
        </Button>
        <Button variant="ghost" onClick={onDone}>
          إلغاء
        </Button>
      </form>
      {save.error && (
        <div className="mt-3">
          <Alert>{errorText(save.error)}</Alert>
        </div>
      )}
    </Card>
  );
}
