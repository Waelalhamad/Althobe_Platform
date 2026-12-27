import { Button } from '@althobe/ui/components';
import { useState } from 'react';
import { AmountButton, AmountPad, useAmountKeys } from '../amount-pad';
import type { PosLookup } from '../api';
import { shopPounds } from '../dollars';
import { formatMoney } from '../format';
import { Sheet } from './PayWays';

/** What each piece of a line is sold for, when it is more than its price (ADR-037). */
export interface OwnPrice {
  currency: 'SYP' | 'USD';
  amount: string;
}

/** What the till charges for a piece with this price of its own: the server's rule. */
export function priced(listed: PosLookup, own: OwnPrice, rate: string): PosLookup {
  return own.currency === 'SYP'
    ? { ...listed, price: own.amount, priceUsd: null }
    : {
        ...listed,
        price: shopPounds(BigInt(own.amount), rate).toString(),
        priceUsd: own.amount,
      };
}

/** بيع بسعر أعلى: which piece, and for how much. For this bill only; the price itself stays. */
export function RaisePrice({
  lines,
  rate,
  onPrice,
  onScan,
  onClose,
}: {
  lines: { listed: PosLookup; own: OwnPrice | null; quantity: number }[];
  rate: string;
  /** Null: back to its price. */
  onPrice: (variantId: string, own: OwnPrice | null) => void;
  onScan: (text: string) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState(lines.length === 1 ? lines[0]! : null);
  const [currency, setCurrency] = useState<'SYP' | 'USD'>('SYP');
  const { typed, type } = useAmountKeys({ asking: picked !== null, onScan, onEscape: onClose });

  if (!picked) {
    return (
      <Sheet title="بيع بسعر أعلى">
        <h3 className="text-lg font-bold">أي قطعة؟</h3>
        <div className="flex max-h-96 flex-col gap-2 overflow-y-auto">
          {lines.map((l) => (
            <button
              key={l.listed.variant.id}
              type="button"
              onClick={() => setPicked(l)}
              className="flex min-h-16 items-center justify-between gap-3 rounded-xl border-2 border-stone bg-white px-4 py-2 text-start hover:border-brand active:bg-blush"
            >
              <span>
                <b>{l.listed.variant.product.nameAr}</b> · {l.listed.variant.title}
              </span>
              <b className="tabular whitespace-nowrap">{formatMoney(l.listed.price, 'SYP')}</b>
            </button>
          ))}
        </div>
        <Button size="lg" variant="secondary" onClick={onClose}>
          رجوع
        </Button>
      </Sheet>
    );
  }

  const { listed } = picked;
  const id = listed.variant.id;
  const amount = BigInt(typed || '0') * 100n;
  const own: OwnPrice = { currency, amount: amount.toString() };
  const list = BigInt(listed.price!);
  const now = amount > 0n ? BigInt(priced(listed, own, rate).price!) : null;
  const less =
    now !== null &&
    (now < list ||
      (currency === 'USD' && listed.priceUsd !== null && amount < BigInt(listed.priceUsd)));
  const far = now !== null && now > list * 10n;
  const ready = now !== null && !less && !far && now > list;

  return (
    <Sheet title="بيع بسعر أعلى">
      <div>
        <b className="text-lg">{listed.variant.product.nameAr}</b> · {listed.variant.title}
        <div className="tabular text-ink-muted">
          سعرها {formatMoney(listed.price, 'SYP')}
          {listed.priceUsd && ` (${formatMoney(listed.priceUsd, 'USD')})`}
        </div>
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <AmountPad
          typed={typed}
          onType={type}
          show={amount > 0n ? formatMoney(amount.toString(), currency) : 'بكم بعتها؟'}
        />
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
            {now === null ? (
              <span className="text-ink-muted">سعر القطعة الواحدة</span>
            ) : less ? (
              <b className="text-bad">أقل من سعرها. التنزيل من «خصم» عند المدير</b>
            ) : far ? (
              <b className="text-bad">أكتر بكتير من سعرها. تأكد من الرقم</b>
            ) : now === list ? (
              <span>هاد سعرها أصلاً</span>
            ) : (
              <>
                {currency === 'USD' && (
                  <div className="tabular text-lg">
                    بالليرة {formatMoney(now.toString(), 'SYP')}
                  </div>
                )}
                <div className="tabular text-2xl font-bold text-ok">
                  زيادة {formatMoney((now - list).toString(), 'SYP')}
                </div>
                {picked.quantity > 1 && <div>على كل قطعة من الـ {picked.quantity}</div>}
              </>
            )}
          </div>
          {picked.own && (
            <Button variant="ghost" onClick={() => onPrice(id, null)}>
              رجّع سعرها الأصلي
            </Button>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="lg"
          className="min-h-16 flex-1 text-xl"
          disabled={!ready}
          onClick={() => onPrice(id, own)}
        >
          ✓ حط هالسعر
        </Button>
        <Button size="lg" variant="secondary" className="min-h-16" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}
