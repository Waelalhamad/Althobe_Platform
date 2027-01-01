import { Alert, Button, ConfirmButton } from '@althobe/ui/components';
import { toSVG } from 'bwip-js/browser';
import { useState, type ReactNode } from 'react';
import { AmountButton, AmountPad, useAmountKeys } from '../amount-pad';
import type { Payment, Wallet } from '../api';
import { dollarTenders, poundsOwed } from '../dollars';
import { formatMoney } from '../format';

// The two other ways to pay (ADR-036), each over the till. Scanning a piece while one is open closes
// it and puts the piece on the bill: nothing scanned is ever money.

interface PayProps {
  /** The bill in SYP minor units, and in dollar cents. */
  due: bigint;
  dollars: bigint;
  rate: string;
  /** What dollars over the bill are bought at (ADR-048). */
  buyRate: string;
  busy: boolean;
  error: string | null;
  onPay: (payments: Payment[]) => void;
  /** ADR-044: the rest is not pounds in cash: go on with this much paid. */
  onMix: (paid: Payment) => void;
  onScan: (text: string) => void;
  onClose: () => void;
}

const usd = (cents: bigint) => formatMoney(cents.toString(), 'USD');
const syp = (minor: bigint) => formatMoney(minor.toString(), 'SYP');
const paying = (...all: Payment[]) => all.filter((p) => p.amount !== '0');

export function Sheet({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div
      role="dialog"
      aria-label={title}
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-ink/40 p-3 print:hidden"
    >
      <div className="my-auto flex w-full max-w-2xl flex-col gap-4 rounded-2xl bg-white p-5">
        <h2 className="text-2xl font-bold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** الدفع بالدولار: how many dollars went into the drawer, and the pounds that go with them. */
export function DollarPay({
  due,
  dollars,
  rate,
  buyRate,
  busy,
  error,
  onPay,
  onMix,
  onScan,
  onClose,
}: PayProps) {
  // Dollars come in whole notes; a discount's cents are paid in pounds.
  const whole = (dollars / 100n) * 100n;
  const [picked, setPicked] = useState(whole > 0n ? whole : 100n);
  const [asking, setAsking] = useState(false);
  const [giveBack, setGiveBack] = useState<'USD' | 'SYP' | null>(null);
  const { typed, type } = useAmountKeys({ asking, onScan, onEscape: onClose });
  const got = asking ? BigInt(typed || '0') * 100n : picked;
  const pick = (cents: bigint) => {
    setAsking(false);
    type('');
    setPicked(cents);
    setGiveBack(null);
  };

  const owed = poundsOwed(due, dollars, got, rate, buyRate);
  // Given back in dollars: only what covers the bill stays in the drawer.
  const kept = ((dollars + 99n) / 100n) * 100n;
  const backInDollars = got - kept;
  const tooMuch = got - dollars > 100_000n;
  const choose = backInDollars > 0n && !tooMuch;
  const taken = choose && giveBack === 'USD' ? kept : got;
  const rest = poundsOwed(due, dollars, taken, rate, buyRate);
  const ready = got > 0n && !tooMuch && (!choose || giveBack !== null);

  return (
    <Sheet title="الدفع بالدولار">
      <div className="tabular text-xl">
        المطلوب <b className="text-3xl">{usd(dollars)}</b>{' '}
        <span className="text-ink-muted">({syp(due)})</span>
      </div>
      <h3 className="text-lg font-bold">كم دولار أعطاك؟</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {[...(whole > 0n ? [whole] : []), ...dollarTenders(dollars)].map((v) => (
          <AmountButton key={v.toString()} on={!asking && picked === v} onClick={() => pick(v)}>
            {usd(v)}
          </AmountButton>
        ))}
        <AmountButton
          on={asking}
          onClick={() => {
            setAsking(true);
            type('');
            setGiveBack(null);
          }}
        >
          مبلغ تاني
        </AmountButton>
      </div>
      <div className={asking ? 'grid items-center gap-3 sm:grid-cols-2' : 'contents'}>
        {asking && (
          <AmountPad typed={typed} onType={type} show={got > 0n ? usd(got) : 'كم دولار؟'} />
        )}
        <div role="status" className="rounded-xl bg-surface p-4 text-center">
          {got === 0n ? (
            <span className="text-ink-muted">اكتب كم دولار أعطاك</span>
          ) : tooMuch ? (
            <b className="text-bad">المبلغ أكبر بكتير من الفاتورة</b>
          ) : owed > 0n ? (
            <>
              <div className="text-lg">وبيكمّل بالليرة</div>
              <div className="tabular text-4xl font-bold">{syp(owed)}</div>
              <Button
                variant="ghost"
                onClick={() => onMix({ method: 'CASH', currency: 'USD', amount: got.toString() })}
              >
                بيكمّل بطريقة تانية
              </Button>
            </>
          ) : choose ? (
            <>
              <div className="mb-2 text-lg font-bold">كيف رجّعتله الباقي؟</div>
              <div className="grid gap-2">
                <AmountButton on={giveBack === 'USD'} onClick={() => setGiveBack('USD')}>
                  {usd(backInDollars)}
                  {poundsOwed(due, dollars, kept, rate, buyRate) < 0n &&
                    ` + ${syp(-poundsOwed(due, dollars, kept, rate, buyRate))}`}
                </AmountButton>
                <AmountButton on={giveBack === 'SYP'} onClick={() => setGiveBack('SYP')}>
                  {syp(-owed)}
                </AmountButton>
              </div>
            </>
          ) : owed < 0n ? (
            <>
              <div className="text-lg">رجّعله بالليرة</div>
              <div className="tabular text-4xl font-bold">{syp(-owed)}</div>
            </>
          ) : (
            <b className="text-xl text-ok">✓ المبلغ كامل، ما في باقي</b>
          )}
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() =>
            onPay(
              paying(
                { method: 'CASH', currency: 'USD', amount: taken.toString() },
                { method: 'CASH', currency: 'SYP', amount: (rest > 0n ? rest : 0n).toString() },
              ),
            )
          }
          className="min-h-16 flex-1 rounded-2xl bg-ok px-4 text-xl font-bold text-white disabled:bg-mauve disabled:opacity-60"
        >
          {busy ? 'لحظة…' : '✓ تم الدفع — اطبع الفاتورة'}
        </button>
        <Button size="lg" variant="secondary" className="min-h-16" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}

/** The wallet's QR code, as the app itself draws it: the address and nothing more. */
export function WalletQr({ address, className }: { address: string; className?: string }) {
  return (
    <div
      dir="ltr"
      role="img"
      aria-label="رمز شام كاش"
      className={className}
      // bwip-js output: a trusted SVG made from 32 validated hexadecimal digits.
      dangerouslySetInnerHTML={{
        __html: toSVG({ bcid: 'qrcode', text: address, scale: 4 }).replace(
          '<svg ',
          '<svg shape-rendering="crispEdges" width="100%" height="100%" ',
        ),
      }}
    />
  );
}

/**
 * شام كاش: the customer scans and sends, the cashier sees it arrive on the shop's phone, and only
 * then confirms. Part of the bill may be sent, and the rest paid in pounds.
 */
export function ShamCashPay({
  wallet,
  due,
  dollars,
  rate,
  busy,
  error,
  onPay,
  onMix,
  onScan,
  onClose,
}: PayProps & { wallet: Wallet }) {
  const [currency, setCurrency] = useState<'SYP' | 'USD'>('SYP');
  const [part, setPart] = useState(false);
  const { typed, type } = useAmountKeys({ asking: part, onScan, onEscape: onClose });
  const full = currency === 'SYP' ? due : dollars;
  const sent = part ? BigInt(typed || '0') * 100n : full;
  const over = sent > full;
  const rest = currency === 'SYP' ? due - sent : poundsOwed(due, dollars, sent, rate);
  const money = (v: bigint) => formatMoney(v.toString(), currency);
  const ready = sent > 0n && !over;

  return (
    <Sheet title="الدفع بشام كاش">
      <div className="grid gap-5 sm:grid-cols-[15rem_1fr]">
        <div className="flex flex-col items-center gap-2">
          <WalletQr address={wallet.address} className="size-60" />
          <b>{wallet.ownerName}</b>
        </div>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            {(['SYP', 'USD'] as const).map((c) => (
              <AmountButton
                key={c}
                on={currency === c}
                onClick={() => {
                  setCurrency(c);
                  type('');
                }}
              >
                {c === 'SYP' ? 'بالليرة' : 'بالدولار'}
              </AmountButton>
            ))}
          </div>
          <div role="status" className="rounded-xl bg-surface p-4 text-center">
            <div className="text-lg">الزبون بيحوّل</div>
            <div className={`tabular text-4xl font-bold ${over ? 'text-bad' : ''}`}>
              {sent > 0n ? money(sent) : 'كم حوّل؟'}
            </div>
            {over && <div className="font-bold text-bad">أكتر من الفاتورة ({money(full)})</div>}
            {ready && rest > 0n && (
              <div className="tabular mt-1 text-xl">
                وبيدفع كاش <b>{syp(rest)}</b>
                <Button
                  variant="ghost"
                  onClick={() => onMix({ method: 'SHAM_CASH', currency, amount: sent.toString() })}
                >
                  بيكمّل بطريقة تانية
                </Button>
              </div>
            )}
          </div>
          {part && <AmountPad typed={typed} onType={type} show={sent > 0n ? money(sent) : '—'} />}
          <Button
            variant="ghost"
            onClick={() => {
              setPart((p) => !p);
              type('');
            }}
          >
            {part ? 'بيحوّل المبلغ كامل' : 'بيحوّل قسم، والباقي كاش'}
          </Button>
        </div>
      </div>
      <Alert tone="warn">
        استنى لتشوف المبلغ واصل على <b>موبايل المحل</b>. صورة الشاشة من الزبون ما بتكفي.
      </Alert>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <ConfirmButton
          size="lg"
          className="min-h-16 flex-1 text-xl"
          disabled={!ready || busy}
          onConfirm={() =>
            onPay(
              paying(
                { method: 'SHAM_CASH', currency, amount: sent.toString() },
                { method: 'CASH', currency: 'SYP', amount: (rest > 0n ? rest : 0n).toString() },
              ),
            )
          }
        >
          {busy ? 'لحظة…' : '✓ وصل المبلغ — اطبع الفاتورة'}
        </ConfirmButton>
        <Button size="lg" variant="secondary" className="min-h-16" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}
