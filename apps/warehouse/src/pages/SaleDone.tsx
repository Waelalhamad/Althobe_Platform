import { Button } from '@althobe/ui/components';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { AmountButton, AmountPad, useAmountKeys } from '../amount-pad';
import type { PosSale } from '../api';
import { notesFor, tendersFor } from '../change';
import { formatMoney, owedOn, wentBack } from '../format';

/** The message leaves by itself after this, unless the change is being counted. */
const STAYS_MS = 20_000;

/**
 * تم البيع: the sale is saved and its receipt is printing. Under it, for whoever wants it, what to give
 * back (ADR-035): shown only, never saved. The next customer's first scan closes it and still counts
 * in full, whatever is open here.
 */
export function SaleDone({
  sale,
  onClose,
  onScan,
}: {
  sale: PosSale;
  onClose: () => void;
  /** Characters of a scan that began here: they belong to the next bill. */
  onScan: (text: string) => void;
}) {
  // The pounds that went in the drawer: a sale on credit, in dollars or by wallet may have only
  // some of its total in them, or none.
  const paid = sale.payments.reduce(
    (sum, p) => (p.method !== 'SHAM_CASH' && p.currency === 'SYP' ? sum + BigInt(p.amount) : sum),
    0n,
  );
  const otherWays = sale.payments.filter((p) => p.method === 'SHAM_CASH' || p.currency !== 'SYP');
  const [picked, setPicked] = useState<bigint | null>(null);
  const [asking, setAsking] = useState(false);
  const counting = asking || picked !== null;
  const { typed, type } = useAmountKeys({
    asking,
    onScan,
    onEscape: onClose,
    // A stray Enter closes the message, but never takes the change away.
    onEnter: () => {
      if (!counting) onClose();
    },
  });
  const given = asking ? (typed ? BigInt(typed) * 100n : null) : picked;

  useEffect(() => {
    if (counting) return;
    const close = setTimeout(onClose, STAYS_MS);
    return () => clearTimeout(close);
    // Only `counting` starts the wait again: the caller's onClose is new at every render.
  }, [counting]);

  const back = given === null ? null : given - paid;
  const notes = back !== null && back > 0n ? notesFor(back) : null;
  return (
    <div
      role="dialog"
      aria-label="تم البيع"
      className="fixed inset-0 z-50 flex flex-col items-center gap-5 overflow-y-auto bg-ok p-6 text-white print:hidden"
    >
      <div className="mt-auto flex flex-col items-center gap-2 text-center">
        <div className="text-3xl font-bold">
          <span aria-hidden>✓ </span>
          تم البيع — فاتورة{' '}
          {sale.offlineNo
            ? `${sale.offlineNo} (بلا نت، بتنبعت لحالها)`
            : `${sale.receiptYear}/${sale.receiptNo}`}
        </div>
        <div className="tabular text-5xl font-bold">{formatMoney(sale.total, 'SYP')}</div>
        {otherWays.map((p) =>
          wentBack(p) ? (
            <div
              key={`${p.method}-${p.currency}`}
              className="tabular rounded-xl bg-white px-6 py-2 text-3xl font-bold text-ok"
            >
              رجّعله {formatMoney(p.amount.slice(1), p.currency)}
            </div>
          ) : (
            <div key={`${p.method}-${p.currency}`} className="tabular text-2xl">
              {p.method === 'SHAM_CASH' ? 'شام كاش' : 'دفع'}: {formatMoney(p.amount, p.currency)}
            </div>
          ),
        )}
        {sale.change !== '0' && (
          <div className="tabular rounded-xl bg-white px-6 py-2 text-3xl font-bold text-ok">
            رجّعله {formatMoney(sale.change, 'SYP')}
          </div>
        )}
        {sale.onAccount !== '0' && (
          <div className="text-2xl">
            على حساب {sale.party?.nameAr}: {owedOn(sale)}
          </div>
        )}
        {sale.member && (
          <div className="text-2xl">
            {sale.member.nameAr}: {sale.pointsEarned > 0 ? `+${sale.pointsEarned} نقطة · ` : ''}
            رصيده {sale.member.points} نقطة
          </div>
        )}
      </div>

      {paid > 0n && sale.change === '0' && (
        <div className="flex w-full max-w-2xl flex-col gap-3 rounded-2xl bg-white p-4 text-ink">
          <h2 className="text-center text-xl font-bold">
            {BigInt(sale.total) === paid
              ? 'أعطاك أكتر؟'
              : `دفع ${formatMoney(paid.toString(), 'SYP')} كاش. أعطاك أكتر؟`}
          </h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {tendersFor(paid).map((v) => (
              <AmountButton
                key={v.toString()}
                on={!asking && picked === v}
                onClick={() => {
                  setAsking(false);
                  type('');
                  setPicked(v);
                }}
              >
                {formatMoney(v.toString(), 'SYP')}
              </AmountButton>
            ))}
            <AmountButton
              on={asking}
              onClick={() => {
                setAsking(true);
                type('');
              }}
            >
              مبلغ تاني
            </AmountButton>
          </div>
          {/* Beside each other, so the answer is on the screen of a small laptop too. */}
          <div className={asking ? 'grid items-center gap-3 sm:grid-cols-2' : 'contents'}>
            {asking && (
              <AmountPad
                typed={typed}
                onType={type}
                show={given === null ? 'كم أعطاك؟' : formatMoney(given.toString(), 'SYP')}
              />
            )}
            {back !== null && (
              <div
                role="status"
                className={`rounded-xl p-3 text-center ${back < 0n ? 'bg-bad-soft text-bad' : 'bg-ok-soft text-ok'}`}
              >
                <div className="text-lg">
                  {back < 0n ? 'لسا ناقص' : back === 0n ? 'ما في باقي' : 'رجّعله'}
                </div>
                {back !== 0n && (
                  <div className="tabular text-6xl font-bold">
                    {formatMoney((back < 0n ? -back : back).toString(), 'SYP')}
                  </div>
                )}
                {notes && (
                  <div className="tabular text-xl" dir="ltr">
                    {notes
                      .map((n) => (n.count > 1 ? `${n.count} × ${n.note}` : `${n.note}`))
                      .join(' + ')}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="mb-auto flex flex-wrap justify-center gap-3">
        <Button size="lg" variant="secondary" className="min-h-16 px-10 text-2xl" onClick={onClose}>
          زبون جديد
        </Button>
        {/* Kept on this computer only, until it is sent: nothing to open yet. */}
        {!sale.offlineNo && (
          <Link
            to="/pos/receipts/$saleId"
            params={{ saleId: sale.id }}
            search={{ print: false, pdf: true }}
          >
            <Button size="lg" variant="secondary" className="min-h-16 text-xl">
              📄 PDF للزبون
            </Button>
          </Link>
        )}
      </div>
    </div>
  );
}
