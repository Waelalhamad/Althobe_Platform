import { Button } from '@althobe/ui/components';
import { useState } from 'react';
import { AmountButton, AmountPad, useAmountKeys } from '../amount-pad';
import type { PosLookup } from '../api';
import { shopPounds, withPercent } from '../dollars';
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

/** A percentage above this is a mistake: the server refuses ten times the price. */
const MOST_PERCENT = 900;

/**
 * بيع بسعر أعلى: which piece, or the whole bill, and for how much: an amount, or a percentage on top.
 * For this bill only; the price itself stays.
 */
export function RaisePrice({
  lines,
  rate,
  onPrice,
  onScan,
  onClose,
}: {
  lines: { listed: PosLookup; own: OwnPrice | null; quantity: number }[];
  rate: string;
  /** What each of these pieces is sold for now; null: back to its price. */
  onPrice: (prices: Map<string, OwnPrice | null>) => void;
  onScan: (text: string) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState(lines.length === 1 ? lines : null);
  const [way, setWay] = useState<'SYP' | 'USD' | '%'>('SYP');
  const { typed, type } = useAmountKeys({ asking: picked !== null, onScan, onEscape: onClose });

  if (!picked) {
    return (
      <Sheet title="بيع بسعر أعلى">
        <button
          type="button"
          onClick={() => {
            setPicked(lines);
            setWay('%');
          }}
          className="min-h-16 rounded-xl border-2 border-brand bg-blush px-4 py-2 text-start text-lg font-bold active:bg-mauve"
        >
          ٪ نسبة على كل الفاتورة
        </button>
        <h3 className="text-lg font-bold">أو قطعة وحدة:</h3>
        <div className="flex max-h-96 flex-col gap-2 overflow-y-auto">
          {lines.map((l) => (
            <button
              key={l.listed.variant.id}
              type="button"
              onClick={() => setPicked([l])}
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

  const one = picked.length === 1 ? picked[0]! : null;
  const percent = way === '%' ? Number(typed || '0') : 0;
  const amount = BigInt(typed || '0') * 100n;
  const given = way === '%' ? percent > 0 : amount > 0n;
  const far = way === '%' && percent > MOST_PERCENT;
  const raised = picked.map(({ listed, quantity }) => {
    const own: OwnPrice =
      way === '%' ? withPercent(listed, far ? 0 : percent) : { currency: way, amount: `${amount}` };
    const list = BigInt(listed.price!);
    const now = BigInt(priced(listed, own, rate).price!);
    return {
      id: listed.variant.id,
      own,
      list,
      now,
      less: now < list || (way === 'USD' && !!listed.priceUsd && amount < BigInt(listed.priceUsd)),
      far: now > list * 10n,
      quantity: BigInt(quantity),
    };
  });
  const tooFar = far || raised.some((r) => r.far);
  const less = !tooFar && raised.some((r) => r.less);
  const before = raised.reduce((sum, r) => sum + r.list * r.quantity, 0n);
  const after = raised.reduce((sum, r) => sum + r.now * r.quantity, 0n);
  const ready = given && !less && !tooFar && after > before;
  const listedUsd = one?.listed.priceUsd;

  return (
    <Sheet title="بيع بسعر أعلى">
      <div>
        {one ? (
          <>
            <b className="text-lg">{one.listed.variant.product.nameAr}</b> ·{' '}
            {one.listed.variant.title}
          </>
        ) : (
          <b className="text-lg">كل الفاتورة — {picked.reduce((n, l) => n + l.quantity, 0)} قطعة</b>
        )}
        <div className="tabular text-ink-muted">
          {one ? 'سعرها' : 'بأسعارها'}{' '}
          {formatMoney((one ? one.listed.price! : before).toString(), 'SYP')}
          {listedUsd && ` (${formatMoney(listedUsd, 'USD')})`}
        </div>
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <AmountPad
          typed={typed}
          onType={type}
          show={
            way === '%'
              ? percent > 0
                ? `${percent} %`
                : 'كم بالمية؟'
              : amount > 0n
                ? formatMoney(amount.toString(), way)
                : 'بكم بعتها؟'
          }
        />
        <div className="flex flex-col gap-3">
          {one && (
            <div className="grid grid-cols-3 gap-2">
              {(['SYP', 'USD', '%'] as const).map((w) => (
                <AmountButton
                  key={w}
                  on={way === w}
                  onClick={() => {
                    setWay(w);
                    type('');
                  }}
                >
                  {w === 'SYP' ? 'بالليرة' : w === 'USD' ? 'بالدولار' : '٪ نسبة'}
                </AmountButton>
              ))}
            </div>
          )}
          {way === '%' && (
            <div className="grid grid-cols-3 gap-2">
              {[5, 10, 15, 20, 25, 50].map((n) => (
                <AmountButton key={n} on={percent === n} onClick={() => type(String(n))}>
                  +{n}%
                </AmountButton>
              ))}
            </div>
          )}
          <div role="status" className="rounded-xl bg-surface p-4 text-center">
            {!given ? (
              <span className="text-ink-muted">
                {way !== '%'
                  ? 'سعر القطعة الواحدة'
                  : one
                    ? 'بتنزاد على سعرها'
                    : 'بتنزاد على سعر كل قطعة'}
              </span>
            ) : tooFar ? (
              <b className="text-bad">أكتر بكتير من السعر. تأكد من الرقم</b>
            ) : less ? (
              <b className="text-bad">أقل من سعرها. التنزيل من «خصم» عند المدير</b>
            ) : after === before ? (
              <span>
                {way === '%' ? 'النسبة قليلة، ما بتغيّر السعر بالليرة' : 'هاد سعرها أصلاً'}
              </span>
            ) : (
              <>
                {(way !== 'SYP' || !one) && (
                  <div className="tabular text-lg">
                    {one ? 'سعرها صار' : 'الفاتورة صارت'}{' '}
                    {formatMoney((one ? raised[0]!.now : after).toString(), 'SYP')}
                    {one &&
                      way === '%' &&
                      raised[0]!.own.currency === 'USD' &&
                      ` (${formatMoney(raised[0]!.own.amount, 'USD')})`}
                  </div>
                )}
                <div className="tabular text-2xl font-bold text-ok">
                  زيادة{' '}
                  {formatMoney(
                    (one ? raised[0]!.now - raised[0]!.list : after - before).toString(),
                    'SYP',
                  )}
                </div>
                {one && one.quantity > 1 && <div>على كل قطعة من الـ {one.quantity}</div>}
                {!one && picked.some((l) => l.own) && (
                  <div>بتنحسب من الأسعار الأصلية، بدل أي زيادة قبلها</div>
                )}
              </>
            )}
          </div>
          {picked.some((l) => l.own) && (
            <Button
              variant="ghost"
              onClick={() => onPrice(new Map(raised.map((r) => [r.id, null])))}
            >
              {one ? 'رجّع سعرها الأصلي' : 'رجّع الأسعار الأصلية'}
            </Button>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="lg"
          className="min-h-16 flex-1 text-xl"
          disabled={!ready}
          onClick={() =>
            // A piece the percentage is too small to move stays at its own price.
            onPrice(new Map(raised.map((r) => [r.id, r.now > r.list ? r.own : null])))
          }
        >
          {one ? '✓ حط هالسعر' : '✓ زيد كل الفاتورة'}
        </Button>
        <Button size="lg" variant="secondary" className="min-h-16" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}
