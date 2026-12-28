import type { Currency } from '../../shared/money.js';

// كشف حساب to send (ADR-040): what a supplier or a customer would recognise. Goods are shown as they
// came and at what they really cost; how the books got there (a stand-in cost, a correction, a receipt
// moved from another supplier) is ours, and is not on it.

export interface StatementItem {
  code: string;
  name: string;
  title: string;
  quantity: number;
  /** Per piece; null when pieces of one design came at different costs. */
  unit: bigint | null;
  amount: bigint;
}

export interface Movement {
  /** YYYY-MM-DD in Damascus: when it happened. */
  date: string;
  /** When the system learned of it: what a confirmation could not know. */
  recordedAt: Date;
  kind: 'GOODS' | 'PAYMENT' | 'SALE' | 'RETURN' | 'ADJUSTMENT';
  /** «فروة», a receipt's number, or a payment's note. */
  text: string;
  /** > 0: more is owed. */
  amount: bigint;
  items: StatementItem[];
}

export interface StatementRow {
  date: string;
  kind: Movement['kind'];
  text: string;
  quantity: number | null;
  amount: bigint;
  balance: bigint;
  items: StatementItem[];
}

export interface Confirmation {
  through: string;
  balance: bigint;
  createdAt: Date;
}

export interface Statement {
  currency: Currency;
  from: string;
  to: string;
  opening: bigint;
  /** More owed, and settled, in the period; opening + owed − settled = closing. */
  owed: bigint;
  settled: bigint;
  closing: bigint;
  rows: StatementRow[];
}

const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const ORDER: Record<Movement['kind'], number> = {
  ADJUSTMENT: 0,
  GOODS: 1,
  SALE: 2,
  RETURN: 3,
  PAYMENT: 4,
};

/** The same design at the same cost on one day is one line, however many receipts it came in. */
function mergeItems(items: StatementItem[]): StatementItem[] {
  const merged = new Map<string, StatementItem>();
  for (const i of items) {
    const key = `${i.code}|${i.unit ?? '-'}`;
    const same = merged.get(key);
    if (same) {
      same.quantity += i.quantity;
      same.amount += i.amount;
    } else merged.set(key, { ...i });
  }
  return [...merged.values()]
    .filter((i) => i.quantity !== 0 || i.amount !== 0n)
    .sort((a, b) => a.name.localeCompare(b.name, 'ar') || a.title.localeCompare(b.title, 'ar'));
}

/**
 * The movements of a period, one row per day and kind of goods, with the balance after each. Right
 * after a confirmation it opens on the balance agreed: what was written later about the days before
 * is shown for itself, and what changed in them as one adjustment.
 */
export function buildStatement(
  currency: Currency,
  movements: Movement[],
  confirmation: Confirmation | null,
  period: { from?: string | undefined; to: string },
): Statement {
  const sorted = movements
    .filter((m) => m.date <= period.to)
    .sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.kind] - ORDER[b.kind]);
  const agreed = confirmation && confirmation.through <= period.to ? confirmation : null;
  const first = sorted[0]?.date ?? period.to;
  // Asked for longer ago than there is anything: from the first movement.
  const asked = period.from && period.from < first ? first : period.from;
  const from = asked ?? (agreed ? nextDay(agreed.through) : first);
  const before = sorted.filter((m) => m.date < from);
  let inside = sorted.filter((m) => m.date >= from);
  let opening = before.reduce((s, m) => s + m.amount, 0n);

  if (agreed && from === nextDay(agreed.through)) {
    const late = before.filter((m) => m.recordedAt > agreed.createdAt);
    const changed = opening - late.reduce((s, m) => s + m.amount, 0n) - agreed.balance;
    opening = agreed.balance;
    inside = [
      ...(changed === 0n
        ? []
        : [
            {
              date: from,
              recordedAt: agreed.createdAt,
              kind: 'ADJUSTMENT' as const,
              text: `تعديل على حساب ما قبل ${from}`,
              amount: changed,
              items: [],
            },
          ]),
      ...late,
      ...inside,
    ];
  }

  const rows: StatementRow[] = [];
  let balance = opening;
  for (const m of inside) {
    const last = rows.find(
      (r) => m.kind === 'GOODS' && r.kind === 'GOODS' && r.date === m.date && r.text === m.text,
    );
    if (last) {
      last.amount += m.amount;
      last.items.push(...m.items);
    } else {
      rows.push({ ...m, items: [...m.items], quantity: null, balance: 0n });
    }
  }
  let owed = 0n;
  let settled = 0n;
  const shown = rows
    .map((r) => ({ ...r, items: mergeItems(r.items) }))
    .filter((r) => r.amount !== 0n);
  for (const r of shown) {
    r.quantity = r.items.length ? r.items.reduce((n, i) => n + i.quantity, 0) : null;
    balance += r.amount;
    r.balance = balance;
    if (r.amount > 0n) owed += r.amount;
    else settled -= r.amount;
  }
  return {
    currency,
    from,
    to: period.to,
    opening,
    owed,
    settled,
    closing: balance,
    rows: shown.map(({ date, kind, text, quantity, amount, balance: b, items }) => ({
      date,
      kind,
      text,
      quantity,
      amount,
      balance: b,
      items,
    })),
  };
}
