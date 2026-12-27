import { useEffect, useRef, useState, type ReactNode } from 'react';
import { keyIntoAmount, MOST_DIGITS } from './change';

// Asking for an amount at the till without a text box (ADR-035, ADR-036): a scanner types like a
// keyboard, and a barcode in a money box was once a sale paid with 2,000,000,024,837 ل.س.

/**
 * The keys while a till dialog is open. Digits are the amount only while `asking`; anything else
 * typed is a scan, handed over whole to go on the bill.
 */
export function useAmountKeys({
  asking,
  onScan,
  onEscape,
  onEnter,
}: {
  asking: boolean;
  onScan: (text: string) => void;
  onEscape: () => void;
  onEnter?: () => void;
}) {
  const [typed, setTyped] = useState('');
  // A scanner's keys come faster than the screen is drawn: they are counted here.
  const buffer = useRef('');
  const type = (text: string) => {
    buffer.current = text;
    setTyped(text);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length === 1) {
        e.preventDefault();
        const next = asking ? keyIntoAmount(buffer.current, e.key) : { scan: e.key };
        if ('scan' in next) onScan(next.scan);
        else type(next.typed);
      } else if (e.key === 'Backspace' && asking) {
        type(buffer.current.slice(0, -1));
      } else if (e.key === 'Escape') {
        onEscape();
      } else if (e.key === 'Enter') {
        // Never a second press of the button used last: every scan ends with an Enter.
        e.preventDefault();
        onEnter?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  return { typed, type };
}

export function AmountPad({
  typed,
  onType,
  show,
}: {
  typed: string;
  onType: (text: string) => void;
  /** The amount as money, or what to ask while there is none. */
  show: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-xs">
      <div className="tabular mb-2 rounded-xl border-2 border-stone py-2 text-center text-3xl font-bold">
        {show}
      </div>
      <div className="grid grid-cols-3 gap-2" dir="ltr">
        {['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', '⌫'].map((k) => (
          <button
            key={k}
            type="button"
            onClick={() =>
              onType(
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
  );
}

/** One amount to tap. */
export function AmountButton({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`tabular min-h-16 rounded-xl border-2 px-2 text-xl font-bold ${
        on
          ? 'border-ok bg-ok-soft text-ok'
          : 'border-stone bg-white hover:border-brand active:bg-blush'
      }`}
    >
      {children}
    </button>
  );
}
