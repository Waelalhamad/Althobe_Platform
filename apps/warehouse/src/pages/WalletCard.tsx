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
import { api, type Shift } from '../api';
import { CURRENCY_SYMBOL, errorText, formatMoney, toMinorUnits } from '../format';
import { can, meQuery } from '../queries';
import { Sheet } from './PayWays';

/** شام كاش بالوردية (ADR-036, ADR-045): what it took, what is left in it, and taking it out. */
export function WalletCard({ shift }: { shift: Shift }) {
  const { data: user } = useQuery(meQuery);
  const [taking, setTaking] = useState(false);
  const left = shift.walletLeft?.filter((v) => v.left !== '0') ?? [];
  if (shift.wallet.length === 0 && left.length === 0) return null;
  return (
    <Card className="mb-4">
      <h2 className="mb-2 text-lg font-bold">📱 شام كاش</h2>
      <div className="flex flex-wrap items-start gap-x-10 gap-y-3">
        <div>
          <div className="text-ink-muted">مبيعات هالوردية</div>
          {shift.wallet.length === 0 && <div className="text-2xl font-bold">—</div>}
          {shift.wallet.map((v) => (
            <div key={v.currency} className="tabular text-2xl font-bold">
              {formatMoney(v.net, v.currency)}{' '}
              <span className="text-base font-normal text-ink-muted">
                ({v.count} {v.count === 1 ? 'حركة' : 'حركات'})
              </span>
            </div>
          ))}
        </div>
        {shift.walletLeft && (
          <div>
            <div className="text-ink-muted">باقي بالمحفظة هلق</div>
            {left.length === 0 && <div className="text-2xl font-bold">فاضية</div>}
            {left.map((v) => (
              <div
                key={v.currency}
                className={`tabular text-2xl font-bold ${v.left.startsWith('-') ? 'text-bad' : ''}`}
              >
                {formatMoney(v.left, v.currency)}
              </div>
            ))}
          </div>
        )}
        {left.some((v) => !v.left.startsWith('-')) && can(user, 'retail.manage') && (
          <Button size="lg" className="print:hidden" onClick={() => setTaking(true)}>
            ⬇ سحبت للدرج
          </Button>
        )}
      </div>
      <p className="mt-2 text-ink-muted">
        {shift.walletLeft
          ? 'الباقي هو كل المحفظة: المبيعات والديون يلي انقبضت، ناقص يلي انسحب. قارنه مع تطبيق شام كاش. مو بالدرج، فلا تعدّه معه.'
          : 'مو بالدرج، فلا تعدّه معه.'}
      </p>
      {taking && <Withdraw shift={shift} onClose={() => setTaking(false)} />}
    </Card>
  );
}

function Withdraw({ shift, onClose }: { shift: Shift; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const boxes = shift.walletLeft!.filter((v) => BigInt(v.left) > 0n);
  const [currency, setCurrency] = useState(boxes[0]!.currency);
  const [amountText, setAmount] = useState('');
  const [feeText, setFee] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const left = BigInt(boxes.find((v) => v.currency === currency)!.left);
  const amount = amountText.trim() ? toMinorUnits(amountText, currency) : '0';
  const fee = feeText.trim() ? toMinorUnits(feeText, currency) : '0';
  const after = amount === null || fee === null ? null : left - BigInt(amount) - BigInt(fee);
  const money = (v: bigint) => formatMoney(v.toString(), currency);
  const withdraw = useMutation({
    mutationFn: async () =>
      api.withdrawWallet(shift.id, { currency, amount: amount!, fee: fee! }, key),
    onSuccess: async () => {
      toast('انسجّل: نقص من المحفظة وزاد عالدرج');
      onClose();
      await queryClient.invalidateQueries({ queryKey: ['pos'] });
      void queryClient.invalidateQueries({ queryKey: ['books'] });
    },
  });
  return (
    <Sheet title="سحبت من شام كاش للدرج">
      {boxes.length > 1 && (
        <div className="flex gap-2">
          {boxes.map((v) => (
            <Chip
              key={v.currency}
              selected={v.currency === currency}
              onClick={() => {
                setCurrency(v.currency);
                setAmount('');
                setFee('');
              }}
            >
              {v.currency === 'USD' ? 'دولار' : 'ليرة'}
            </Chip>
          ))}
        </div>
      )}
      <p className="tabular text-xl">
        بالمحفظة: <b>{money(left)}</b>
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`كم حطيت بالدرج؟ (${CURRENCY_SYMBOL[currency]})`}>
          <Input
            autoFocus
            dir="ltr"
            inputMode="decimal"
            value={amountText}
            onChange={(e) => setAmount(e.target.value)}
            className={`min-h-14 text-2xl ${amount === null ? 'border-bad' : ''}`}
          />
        </Field>
        <Field label={`عمولة السحب (${CURRENCY_SYMBOL[currency]})`} hint="إذا ما في، خليها فاضية">
          <Input
            dir="ltr"
            inputMode="decimal"
            value={feeText}
            placeholder="0"
            onChange={(e) => setFee(e.target.value)}
            className={`min-h-14 text-2xl ${fee === null ? 'border-bad' : ''}`}
          />
        </Field>
      </div>
      {after !== null &&
        (after < 0n ? (
          <Alert>
            أكتر من يلي بالمحفظة. إذا التطبيق فيه أكتر، ففي قبض ما انسجّل بالسيستم أو انسجّل على
            صندوق تاني.
          </Alert>
        ) : (
          <p className="tabular text-lg">
            بيضل بالمحفظة: <b>{money(after)}</b>
          </p>
        ))}
      {withdraw.isError && <Alert>{errorText(withdraw.error)}</Alert>}
      <div className="flex gap-2">
        <ConfirmButton
          size="lg"
          disabled={!amount || amount === '0' || after === null || after < 0n || withdraw.isPending}
          onConfirm={() => withdraw.mutate()}
        >
          سجّل السحب
        </ConfirmButton>
        <Button size="lg" variant="secondary" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}
