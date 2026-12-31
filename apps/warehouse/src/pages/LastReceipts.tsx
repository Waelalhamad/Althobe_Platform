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
import { sound } from '@althobe/ui/sound';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { api, type PosSale } from '../api';
import { errorText, formatMoney, owedOn, payWayName, wentBack } from '../format';
import { refreshPack } from '../offline';
import { can, meQuery } from '../queries';
import { Sheet } from './PayWays';
import { currentShiftQuery } from './Pos';

// آخر الفواتير (ADR-041): everything that is done to a receipt starts here. A mistake is cancelled or
// put right; what a customer brings back is swapped or refunded. They are not the same thing.

const CANCEL_REASONS = ['تدريب موظف', 'فاتورة مكررة', 'الزبون غيّر رأيه', 'انعملت بالغلط'];
const EDIT_REASONS = ['قطعة أو قياس غلط', 'نسينا قطعة', 'طريقة الدفع غلط', 'السعر غلط'];

const receiptNo = (s: { receiptYear: number; receiptNo: number }) =>
  `${s.receiptYear}/${s.receiptNo}`;
const when = (at: string) => {
  const d = new Date(at);
  const time = d.toLocaleTimeString('ar-SY-u-nu-latn', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? `اليوم ${time}`
    : `${d.toLocaleDateString('ar-SY-u-nu-latn', { day: 'numeric', month: 'numeric' })} · ${time}`;
};

/** What was paid, as it came in: «2,900 ل.س كاش», «7,000 ل.س شام كاش». */
export function paidText(sale: PosSale): string[] {
  const paid = sale.payments.map((p) => {
    const amount =
      p.method === 'CASH' && p.currency === 'SYP'
        ? (BigInt(p.amount) - BigInt(sale.change)).toString()
        : p.amount;
    return wentBack({ amount })
      ? `ناقص ${formatMoney(amount.slice(1), p.currency)} رجعوا إله (${payWayName(p)})`
      : `${formatMoney(amount, p.currency)} (${payWayName(p)})`;
  });
  // Pounds given back when no pounds came in: they are not in any payment.
  if (
    sale.change !== '0' &&
    !sale.payments.some((p) => p.method === 'CASH' && p.currency === 'SYP')
  )
    paid.push(`ناقص ${formatMoney(sale.change, 'SYP')} رجعوا إله (كاش ليرة)`);
  if (sale.onAccount !== '0')
    paid.push(`${owedOn(sale)} على حساب ${sale.party?.nameAr ?? 'الزبون'}`);
  return paid;
}

function Reason({
  choices,
  value,
  onChange,
}: {
  choices: string[];
  value: string;
  onChange: (text: string) => void;
}) {
  return (
    <div>
      <div className="mb-2 text-lg font-bold">ليش؟</div>
      <div className="mb-2 flex flex-wrap gap-2">
        {choices.map((c) => (
          <Chip key={c} selected={value === c} onClick={() => onChange(c)}>
            {c}
          </Chip>
        ))}
      </div>
      <Field label="أو اكتب السبب">
        <Input value={value} maxLength={300} onChange={(e) => onChange(e.target.value)} />
      </Field>
    </div>
  );
}

/** إلغاء: the sale never was. What to do with the money is said before it is confirmed. */
function CancelSheet({
  sale,
  shiftId,
  storeId,
  onClose,
}: {
  sale: PosSale;
  shiftId: string;
  storeId: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const cancel = useMutation({
    mutationFn: async () => api.cancelSale(sale.id, { shiftId, reason: reason.trim() }, key),
    onSuccess: async () => {
      sound.ok();
      toast(`انلغت فاتورة ${receiptNo(sale)}، والقطع رجعت للمتجر`);
      void refreshPack(storeId);
      await queryClient.invalidateQueries({ queryKey: ['pos'] });
      onClose();
    },
    onError: () => sound.bad(),
  });
  return (
    <Sheet title={`إلغاء فاتورة ${receiptNo(sale)}`}>
      <p className="text-lg">
        كأنها ما صارت: القطع بترجع للمتجر، وما بتنحسب مبيع ولا مرتجع.
        <span className="block text-ink-muted">
          إذا البيعة صحيحة والزبون رجّع قطعة، هاد «إرجاع» مو إلغاء.
        </span>
      </p>
      <div className="rounded-xl bg-warn-soft p-4">
        <div className="font-bold text-warn">إذا دفع فعلاً، رجّعله:</div>
        {paidText(sale).map((p) => (
          <div key={p} className="tabular text-2xl font-bold">
            {p}
          </div>
        ))}
        {sale.payments.some((p) => p.method === 'SHAM_CASH') && (
          <p className="mt-1">شام كاش بيرجع من تطبيق المحل، إذا كان وصل. السيستم ما بيحوّله.</p>
        )}
      </div>
      <Reason choices={CANCEL_REASONS} value={reason} onChange={setReason} />
      {cancel.error && <Alert>{errorText(cancel.error)}</Alert>}
      <div className="flex flex-wrap gap-2">
        <ConfirmButton
          size="lg"
          variant="danger"
          disabled={reason.trim().length < 2 || cancel.isPending}
          onConfirm={() => cancel.mutate()}
        >
          ✕ الغِ الفاتورة
        </ConfirmButton>
        <Button size="lg" variant="secondary" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}

/** تعديل: its pieces go back on the till, and the right sale replaces it when it is paid. */
function EditSheet({ sale, onClose }: { sale: PosSale; onClose: () => void }) {
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  return (
    <Sheet title={`تعديل فاتورة ${receiptNo(sale)}`}>
      <p className="text-lg">
        قطعها بتنفتح بالكاشير. صحّح يلي بدك ياه وادفع متل العادة، والقديمة بتنلغى لحالها.
        <span className="block text-ink-muted">إذا تراجعت قبل الدفع، بتضل القديمة متل ما هي.</span>
      </p>
      <Reason choices={EDIT_REASONS} value={reason} onChange={setReason} />
      <div className="flex flex-wrap gap-2">
        <Button
          size="lg"
          disabled={reason.trim().length < 2}
          onClick={() =>
            void navigate({ to: '/pos', search: { edit: sale.id, reason: reason.trim() } })
          }
        >
          ✏️ افتحها بالكاشير
        </Button>
        <Button size="lg" variant="secondary" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}

function ReceiptCard({
  sale,
  mayCancel,
  mayEdit,
  onCancel,
  onEdit,
  onReturn,
}: {
  sale: PosSale;
  mayCancel: boolean;
  mayEdit: boolean;
  onCancel: () => void;
  onEdit: () => void;
  onReturn: () => void;
}) {
  const back = sale.lines.reduce((n, l) => n + l.refunded, 0);
  const pieces = sale.lines.reduce((n, l) => n + l.quantity, 0);
  const whole = back === 0 && !sale.exchange;
  return (
    <Card className={sale.cancelled ? 'opacity-70' : undefined}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-56 flex-1">
          <div className="tabular flex flex-wrap items-center gap-2">
            <Link
              to="/pos/receipts/$saleId"
              params={{ saleId: sale.id }}
              search={{ print: false }}
              className={`text-xl font-bold text-brand ${sale.cancelled ? 'line-through' : ''}`}
            >
              فاتورة {receiptNo(sale)}
            </Link>
            <span className="text-ink-muted">{when(sale.createdAt)}</span>
            {sale.cancelled && (
              <span className="rounded-full bg-bad-soft px-3 py-0.5 font-bold text-bad">ملغاة</span>
            )}
            {!sale.cancelled && back > 0 && (
              <span className="rounded-full bg-warn-soft px-3 py-0.5 font-bold text-warn">
                {back === pieces ? 'رجعت كلها' : `رجع منها ${back}`}
              </span>
            )}
          </div>
          <ul className="mt-1">
            {sale.lines.slice(0, 3).map((l) => (
              <li key={l.lineNo}>
                {l.quantity > 1 && <b className="tabular">{l.quantity} × </b>}
                <b>{l.variant.productName}</b>{' '}
                <span className="text-ink-muted">{l.variant.title}</span>
              </li>
            ))}
            {sale.lines.length > 3 && (
              <li className="text-ink-muted">و{sale.lines.length - 3} غيرهن</li>
            )}
          </ul>
          {sale.cancelled && (
            <p className="mt-1 text-sm text-ink-muted">
              لغاها {sale.cancelled.by}: {sale.cancelled.reason}
              {sale.cancelled.replacedBy &&
                ` · الصحيحة فاتورة ${receiptNo(sale.cancelled.replacedBy)}`}
            </p>
          )}
        </div>
        <div className="text-end">
          <div className={`tabular text-2xl font-bold ${sale.cancelled ? 'line-through' : ''}`}>
            {formatMoney(sale.total, 'SYP')}
          </div>
          <div className="tabular text-sm text-ink-muted">{paidText(sale).join(' + ')}</div>
        </div>
      </div>
      {!sale.cancelled && back < pieces && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-stone pt-3">
          {whole && (
            <>
              <Button variant="secondary" disabled={!mayCancel} onClick={onCancel}>
                ✕ إلغاء
              </Button>
              <Button variant="secondary" disabled={!mayEdit} onClick={onEdit}>
                ✏️ تعديل
              </Button>
            </>
          )}
          <Button variant="secondary" onClick={onReturn}>
            ↩ الزبون رجّع قطعة
          </Button>
          {whole && !mayCancel && (
            <span className="self-center text-sm text-ink-muted">
              {mayEdit ? 'الإلغاء عند المدير' : 'الإلغاء والتعديل عند المدير'}
            </span>
          )}
        </div>
      )}
    </Card>
  );
}

/** The store's last receipts, or the ones found by a number or by scanning a piece. */
export function LastReceipts({
  storeId,
  onReturn,
}: {
  storeId: string;
  onReturn: (saleId: string) => void;
}) {
  const { data: user } = useQuery(meQuery);
  const { data: shift } = useQuery(currentShiftQuery(storeId));
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const [open, setOpen] = useState<{ what: 'CANCEL' | 'EDIT'; sale: PosSale } | null>(null);
  const {
    data: sales,
    error,
    isFetching,
  } = useQuery({
    queryKey: ['pos', 'last-receipts', storeId, asked],
    queryFn: async () =>
      asked === ''
        ? api.posSales({ locationId: storeId })
        : // A receipt has at most 7 digits; anything longer, or with letters, is a piece's code.
          /^(\d{4}\/)?\d{1,7}$/.test(asked)
          ? api.posSales({ receipt: asked })
          : api.posSales({ barcode: asked, locationId: storeId }),
    // Never the list from before: a newer receipt would push the rows down under a finger.
    staleTime: 0,
    gcTime: 0,
  });
  const manager = can(user, 'retail.manage');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAsked(text.trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)));
  };
  return (
    <>
      <form onSubmit={submit} className="mb-4 flex flex-wrap gap-2">
        <Input
          autoFocus
          dir="ltr"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value === '') setAsked('');
          }}
          placeholder="رقم الفاتورة، أو امسح القطعة…"
          aria-label="رقم الفاتورة أو باركود القطعة"
          className="min-h-14 min-w-60 flex-1 text-xl"
        />
        <Button type="submit" size="lg" disabled={!text.trim()}>
          ابحث
        </Button>
        {asked && (
          <Button
            size="lg"
            variant="secondary"
            onClick={() => {
              setText('');
              setAsked('');
            }}
          >
            آخر الفواتير
          </Button>
        )}
      </form>
      {error && <Alert>{errorText(error)}</Alert>}
      {!shift && !isFetching && (
        <div className="mb-3">
          <Alert tone="warn">ما في وردية مفتوحة. افتح وردية لتلغي أو تعدّل أو ترجّع.</Alert>
        </div>
      )}
      {!sales && isFetching && <p className="text-ink-muted">جارٍ التحميل…</p>}
      {sales?.length === 0 && (
        <p className="font-bold text-bad">
          {asked ? 'ما لقيت فاتورة. تأكد من الرقم، أو امسح القطعة نفسها.' : 'ما في فواتير بعد.'}
        </p>
      )}
      <div className="flex flex-col gap-3">
        {sales?.map((s) => (
          <ReceiptCard
            key={s.id}
            sale={s}
            mayCancel={Boolean(shift) && manager}
            mayEdit={Boolean(shift) && (manager || s.shiftId === shift?.id)}
            onCancel={() => setOpen({ what: 'CANCEL', sale: s })}
            onEdit={() => setOpen({ what: 'EDIT', sale: s })}
            onReturn={() => onReturn(s.id)}
          />
        ))}
      </div>
      {open?.what === 'CANCEL' && shift && (
        <CancelSheet
          sale={open.sale}
          shiftId={shift.id}
          storeId={storeId}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.what === 'EDIT' && <EditSheet sale={open.sale} onClose={() => setOpen(null)} />}
    </>
  );
}
