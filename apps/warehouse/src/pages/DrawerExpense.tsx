import { Alert, Button, Chip, ConfirmButton, Field, Input, useToast } from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type DrawerExpenseKind, type Shift } from '../api';
import { CURRENCY_SYMBOL, errorText, formatMoney, toMinorUnits } from '../format';
import { can, meQuery } from '../queries';
import { Sheet } from './PayWays';

const KINDS: { kind: DrawerExpenseKind; name: string }[] = [
  { kind: 'ELECTRICITY', name: '⚡ كهرباء ومولدة' },
  { kind: 'HOSPITALITY', name: '☕ ضيافة وتنظيف' },
  { kind: 'TRANSPORT', name: '🚕 نقل وتوصيل' },
  { kind: 'MAINTENANCE', name: '🔧 صيانة' },
  { kind: 'INTERNET', name: '📶 نت وتلفون' },
  { kind: 'RENT', name: '🏠 إيجار' },
  { kind: 'MARKETING', name: '📣 دعاية' },
  { kind: 'OTHER', name: 'غير شي' },
  { kind: 'OWNER', name: '👤 المالك أخدهن' },
];

/** «مصروف من الدرج» (ADR-047): how much was taken out, on what, and why. */
export function DrawerExpense({ shift, onClose }: { shift: Shift; onClose: () => void }) {
  const { data: user } = useQuery(meQuery);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [currency, setCurrency] = useState<'SYP' | 'USD'>('SYP');
  const [text, setText] = useState('');
  const [kind, setKind] = useState<DrawerExpenseKind | null>(null);
  const [reason, setReason] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const left = BigInt(shift.cash.find((c) => c.currency === currency)!.expected);
  const minor = text.trim() ? toMinorUnits(text, currency) : '0';
  const amount = minor === null ? null : BigInt(minor);
  const after = amount === null ? null : left - amount;
  const money = (v: bigint) => formatMoney(v.toString(), currency);
  const spend = useMutation({
    mutationFn: async () =>
      api.drawerExpense(
        shift.id,
        { kind: kind!, currency, amount: amount!.toString(), reason: reason.trim() },
        key,
      ),
    onSuccess: async () => {
      toast(`انسجّل: طلع ${money(amount!)} من الدرج`);
      onClose();
      await Promise.all(
        ['pos', 'books', 'alerts'].map(async (k) =>
          queryClient.invalidateQueries({ queryKey: [k] }),
        ),
      );
    },
  });
  const ready =
    amount !== null &&
    amount > 0n &&
    after !== null &&
    after >= 0n &&
    kind !== null &&
    reason.trim().length >= 3;
  return (
    <Sheet title="💸 مصروف من الدرج">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex gap-2">
          {(['SYP', 'USD'] as const).map((c) => (
            <Chip
              key={c}
              selected={c === currency}
              onClick={() => {
                setCurrency(c);
                setText('');
              }}
            >
              {c === 'USD' ? 'دولار' : 'ليرة'}
            </Chip>
          ))}
        </div>
        <div className="min-w-48 flex-1">
          <Field label={`كم طلع من الدرج؟ (${CURRENCY_SYMBOL[currency]})`}>
            <Input
              autoFocus
              dir="ltr"
              inputMode="decimal"
              value={text}
              onChange={(e) => setText(e.target.value)}
              className={`min-h-14 text-2xl ${amount === null || after! < 0n ? 'border-bad' : ''}`}
            />
          </Field>
        </div>
      </div>
      {after !== null &&
        (after < 0n ? (
          <Alert>المفروض بالدرج {money(left)} بس. تأكد من الرقم، أو في قبض ما انسجّل.</Alert>
        ) : (
          <p className="tabular text-ink-muted">
            المفروض يضل بالدرج: <b className="text-ink">{money(after)}</b>
          </p>
        ))}
      <div>
        <div className="mb-2 font-bold">على شو؟</div>
        <div className="flex flex-wrap gap-2">
          {KINDS.filter((k) => k.kind !== 'OWNER' || can(user, 'retail.manage')).map((k) => (
            <Chip key={k.kind} selected={k.kind === kind} onClick={() => setKind(k.kind)}>
              {k.name}
            </Chip>
          ))}
        </div>
      </div>
      <Field label="السبب (إجباري)">
        <Input
          value={reason}
          maxLength={300}
          placeholder="مثال: فاتورة المولدة لشهر 12"
          onChange={(e) => setReason(e.target.value)}
          className="min-h-12"
        />
      </Field>
      <p className="text-sm text-ink-muted">
        راتب أو سلفة لموظف؟ سجّلها من «الرواتب والسلف». دفعة لمورد؟ من صفحته. هيك بتنحسب على صاحبها.
      </p>
      {spend.isError && <Alert>{errorText(spend.error)}</Alert>}
      <div className="flex gap-2">
        <ConfirmButton
          size="lg"
          disabled={!ready || spend.isPending}
          onConfirm={() => spend.mutate()}
        >
          سجّل المصروف
        </ConfirmButton>
        <Button size="lg" variant="secondary" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}
