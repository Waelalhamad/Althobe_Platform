import { Button } from '@althobe/ui/components';
import { useEffect, useRef, useState } from 'react';
import type { PosSale } from '../api';
import { keyIntoAmount, MOST_DIGITS, notesFor, tendersFor } from '../change';
import { formatMoney } from '../format';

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
  // What went in the drawer: a sale on credit may have only some of its total, or none.
  const paid = sale.payments.reduce(
    (sum, p) => (p.currency === 'SYP' ? sum + BigInt(p.amount) : sum),
    0n,
  );
  const [given, setGiven] = useState<bigint | null>(null);
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');
  // A scanner's keys come faster than the screen is drawn: they are counted here.
  const buffer = useRef('');
  const type = (text: string) => {
    buffer.current = text;
    setTyped(text);
    setGiven(text ? BigInt(text) * 100n : null);
  };
  const counting = asking || given !== null;

  useEffect(() => {
    if (counting) return;
    const close = setTimeout(onClose, STAYS_MS);
    return () => clearTimeout(close);
    // Only `counting` starts the wait again: the caller's onClose is new at every render.
  }, [counting]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length === 1) {
        e.preventDefault();
        if (!asking) {
          onScan(e.key);
          return;
        }
        const next = keyIntoAmount(buffer.current, e.key);
        if ('scan' in next) onScan(next.scan);
        else type(next.typed);
      } else if (e.key === 'Backspace' && asking) {
        type(buffer.current.slice(0, -1));
      } else if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'Enter') {
        // Not a second press of the button used last; and it never takes the change away.
        e.preventDefault();
        if (!counting) onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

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
        {sale.onAccount !== '0' && (
          <div className="text-2xl">
            على حساب {sale.party?.nameAr}: {formatMoney(sale.onAccount, 'SYP')}
          </div>
        )}
        {sale.member && (
          <div className="text-2xl">
            {sale.member.nameAr}: {sale.pointsEarned > 0 ? `+${sale.pointsEarned} نقطة · ` : ''}
            رصيده {sale.member.points} نقطة
          </div>
        )}
      </div>

      {paid > 0n && (
        <div className="flex w-full max-w-2xl flex-col gap-3 rounded-2xl bg-white p-4 text-ink">
          <h2 className="text-center text-xl font-bold">
            {sale.onAccount === '0'
              ? 'أعطاك أكتر؟'
              : `دفع ${formatMoney(paid.toString(), 'SYP')} كاش. أعطاك أكتر؟`}
          </h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {tendersFor(paid).map((v) => (
              <button
                key={v.toString()}
                type="button"
                aria-pressed={!asking && given === v}
                onClick={() => {
                  setAsking(false);
                  buffer.current = '';
                  setTyped('');
                  setGiven(v);
                }}
                className={`tabular min-h-16 rounded-xl border-2 px-2 text-xl font-bold ${
                  !asking && given === v
                    ? 'border-ok bg-ok-soft text-ok'
                    : 'border-stone bg-white hover:border-brand active:bg-blush'
                }`}
              >
                {formatMoney(v.toString(), 'SYP')}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={asking}
              onClick={() => {
                setAsking(true);
                type('');
              }}
              className={`min-h-16 rounded-xl border-2 px-2 text-lg font-bold ${
                asking ? 'border-ok bg-ok-soft text-ok' : 'border-stone bg-white hover:border-brand'
              }`}
            >
              مبلغ تاني
            </button>
          </div>
          {/* Beside each other, so the answer is on the screen of a small laptop too. */}
          <div className={asking ? 'grid items-center gap-3 sm:grid-cols-2' : 'contents'}>
            {asking && (
              <div className="mx-auto w-full max-w-xs">
                <div
                  aria-label="أعطاك"
                  className="tabular mb-2 rounded-xl border-2 border-stone py-2 text-center text-3xl font-bold"
                >
                  {typed ? formatMoney((BigInt(typed) * 100n).toString(), 'SYP') : 'كم أعطاك؟'}
                </div>
                <div className="grid grid-cols-3 gap-2" dir="ltr">
                  {['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', '⌫'].map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() =>
                        type(
                          k === '⌫'
                            ? typed.slice(0, -1)
                            : (typed + k).replace(/^0+/, '').slice(0, MOST_DIGITS),
                        )
                      }
                      className="min-h-14 rounded-xl border border-stone bg-white text-2xl font-bold active:bg-blush"
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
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

      <Button
        size="lg"
        variant="secondary"
        className="mb-auto min-h-16 px-10 text-2xl"
        onClick={onClose}
      >
        زبون جديد
      </Button>
    </div>
  );
}
