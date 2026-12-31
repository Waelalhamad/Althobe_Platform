import { Alert, Button, ConfirmButton } from '@althobe/ui/components';
import { useEffect, useState } from 'react';
import { AmountButton, AmountPad, useAmountKeys } from '../amount-pad';
import type { Payment, Wallet } from '../api';
import { settle, tooMuchBack, type Bill } from '../dollars';
import { formatMoney } from '../format';
import { WalletWarning } from './CollectDebt';
import { Sheet, WalletQr } from './PayWays';

type Way = 'CASH:SYP' | 'CASH:USD' | 'SHAM_CASH:SYP' | 'SHAM_CASH:USD';
type Amounts = Partial<Record<Way, bigint>>;

const WAYS: { way: Way; name: string }[] = [
  { way: 'CASH:USD', name: '💵 كاش دولار' },
  { way: 'CASH:SYP', name: '💵 كاش ليرة' },
  { way: 'SHAM_CASH:SYP', name: '📱 شام كاش ليرة' },
  { way: 'SHAM_CASH:USD', name: '📱 شام كاش دولار' },
];
const currencyOf = (way: Way) => (way.endsWith('USD') ? 'USD' : 'SYP');
const money = (amount: bigint, currency: 'SYP' | 'USD') => formatMoney(amount.toString(), currency);

/** The first payment, begun in another dialog and finished here. */
export const startWith = (p: Payment): Amounts => ({
  [`${p.method}:${p.currency}` as Way]: BigInt(p.amount),
});

/**
 * دفع مشكّل (ADR-044): dollars, pounds and Sham Cash together, in any amounts. Each way has its own
 * amount; the screen says what is left, or what to give back and lets the cashier say in which money.
 */
export function MixedPay({
  bill,
  wallet,
  start = {},
  busy,
  error,
  onPay,
  onScan,
  onClose,
}: {
  bill: Bill;
  /** The shop's Sham Cash wallet, when it is on. */
  wallet: Wallet | null;
  start?: Amounts;
  busy: boolean;
  error: string | null;
  /** `changeUsd`: dollars given back from the drawer, cents; the server says the pounds. */
  onPay: (payments: Payment[], changeUsd: bigint) => void;
  onScan: (text: string) => void;
  onClose: () => void;
}) {
  const ways = WAYS.filter(({ way }) => way.startsWith('CASH') || wallet !== null);
  const [amounts, setAmounts] = useState<Amounts>(start);
  // Begun elsewhere: the next way is the one to fill.
  const [way, setWay] = useState<Way>(() => ways.find((w) => !start[w.way])!.way);
  const [backIn, setBackIn] = useState<'SYP' | 'USD' | null>(null);
  const { typed, type } = useAmountKeys({ asking: true, onScan, onEscape: onClose });
  useEffect(() => {
    // The first key replaces what was there, and another amount is another change to give.
    if (typed) setAmounts((a) => ({ ...a, [way]: 0n }));
    setBackIn(null);
  }, [typed]);
  // What is typed is the chosen way's amount; before a key is pressed it is what was there.
  const all: Amounts = typed ? { ...amounts, [way]: BigInt(typed) * 100n } : amounts;
  const of = (w: Way) => all[w] ?? 0n;
  const put = (next: Amounts) => {
    setAmounts(next);
    type('');
    setBackIn(null);
  };
  const choose = (w: Way) => {
    setAmounts(all);
    type('');
    setWay(w);
  };

  const pounds = of('CASH:SYP') + of('SHAM_CASH:SYP');
  const dollars = of('CASH:USD') + of('SHAM_CASH:USD');
  const { left, back } = settle(bill, pounds, dollars);
  const tooMuch = back.length > 0 && tooMuchBack(back[0]!.syp, bill.rate);
  const choosing = back.length > 1 && !tooMuch;
  const given = choosing ? back.find((b) => (b.usd > 0n ? 'USD' : 'SYP') === backIn) : back[0];
  const something = pounds + dollars > 0n;
  const ready = something && !left && !tooMuch && (!choosing || given !== undefined);
  const sham = of('SHAM_CASH:SYP') + of('SHAM_CASH:USD') > 0n;

  /** All that is left, in this way: whole notes from a hand, the exact amount in the app. */
  const rest = (w: Way): bigint => {
    if (!left) return 0n;
    const step = w === 'SHAM_CASH:USD' ? 1n : w === 'CASH:SYP' ? 1_000n : 100n;
    const amount = currencyOf(w) === 'USD' ? left.usd : left.syp;
    return ((amount + step - 1n) / step) * step;
  };
  const pay = () =>
    onPay(
      ways
        .filter((w) => of(w.way) > 0n)
        .map((w) => ({
          method: w.way.startsWith('CASH') ? 'CASH' : 'SHAM_CASH',
          currency: currencyOf(w.way),
          amount: of(w.way).toString(),
        })),
      given?.usd ?? 0n,
    );
  const backText = (b: { usd: bigint; syp: bigint }) =>
    [b.usd > 0n && money(b.usd, 'USD'), b.syp > 0n && money(b.syp, 'SYP')]
      .filter(Boolean)
      .join(' + ');
  const nothingYet = settle(bill, 0n, 0n).left;

  return (
    <Sheet title="دفع بأكتر من طريقة">
      {nothingYet && (
        <div className="tabular text-xl">
          المطلوب <b className="text-3xl">{money(nothingYet.syp, 'SYP')}</b>{' '}
          <span className="text-ink-muted">({money(nothingYet.usd, 'USD')})</span>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          {ways.map(({ way: w, name }) => {
            const on = w === way;
            return (
              <div key={w} className="flex gap-2">
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => choose(w)}
                  className={`flex min-h-14 flex-1 items-center justify-between gap-2 rounded-xl border-2 px-3 text-start ${
                    on ? 'border-brand bg-blush' : 'border-stone bg-white'
                  }`}
                >
                  <span className="font-medium">{name}</span>
                  <b className="tabular text-xl">
                    {of(w) > 0n ? money(of(w), currencyOf(w)) : '—'}
                  </b>
                </button>
                {of(w) > 0n ? (
                  <Button
                    variant="ghost"
                    aria-label={`امسح ${name}`}
                    onClick={() => put({ ...all, [w]: 0n })}
                  >
                    ✕
                  </Button>
                ) : (
                  left && (
                    <Button
                      variant="secondary"
                      aria-label={`الباقي ${name}`}
                      onClick={() => {
                        put({ ...all, [w]: rest(w) });
                        setWay(w);
                      }}
                    >
                      الباقي
                    </Button>
                  )
                )}
              </div>
            );
          })}
        </div>
        <AmountPad
          typed={typed}
          onType={(text) => {
            // «⌫» on an amount that was there clears it.
            if (text === '') put({ ...all, [way]: 0n });
            else type(text);
          }}
          show={of(way) > 0n ? money(of(way), currencyOf(way)) : 'كم دفع؟'}
        />
      </div>
      <div role="status" className="rounded-xl bg-surface p-4 text-center">
        {tooMuch ? (
          <b className="text-bad">المبلغ أكبر بكتير من الفاتورة</b>
        ) : left ? (
          <>
            <div className="text-lg">{something ? 'ضل عليه' : 'اكتب كم دفع بكل طريقة'}</div>
            {something && (
              <div className="tabular text-3xl font-bold">
                {money(left.syp, 'SYP')}{' '}
                <span className="text-xl font-medium text-ink-muted">
                  أو {money(left.usd, 'USD')}
                </span>
              </div>
            )}
          </>
        ) : choosing ? (
          <>
            <div className="mb-2 text-lg font-bold">كيف رجّعتله الباقي؟</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {back.map((b) => {
                const key = b.usd > 0n ? 'USD' : 'SYP';
                return (
                  <AmountButton key={key} on={backIn === key} onClick={() => setBackIn(key)}>
                    {backText(b)}
                  </AmountButton>
                );
              })}
            </div>
          </>
        ) : given ? (
          <>
            <div className="text-lg">رجّعله</div>
            <div className="tabular text-4xl font-bold">{backText(given)}</div>
          </>
        ) : (
          <b className="text-xl text-ok">✓ المبلغ كامل، ما في باقي</b>
        )}
      </div>
      {wallet && (sham || way.startsWith('SHAM')) && (
        <div className="flex flex-wrap items-center gap-4">
          <WalletQr address={wallet.address} className="size-40" />
          <div className="min-w-48 flex-1">
            <b>{wallet.ownerName}</b>
            <WalletWarning />
          </div>
        </div>
      )}
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        {sham ? (
          <ConfirmButton
            size="lg"
            className="min-h-16 flex-1 text-xl"
            disabled={!ready || busy}
            onConfirm={pay}
          >
            {busy ? 'لحظة…' : '✓ وصل المبلغ — اطبع الفاتورة'}
          </ConfirmButton>
        ) : (
          <button
            type="button"
            disabled={!ready || busy}
            onClick={pay}
            className="min-h-16 flex-1 rounded-2xl bg-ok px-4 text-xl font-bold text-white disabled:bg-mauve disabled:opacity-60"
          >
            {busy ? 'لحظة…' : '✓ تم الدفع — اطبع الفاتورة'}
          </button>
        )}
        <Button size="lg" variant="secondary" className="min-h-16" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}
