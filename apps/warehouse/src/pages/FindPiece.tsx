import { Button, Input } from '@althobe/ui/components';
import { sound } from '@althobe/ui/sound';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import {
  answerOf,
  byCode,
  differences,
  matchesWords,
  nextQuestion,
  piecesLeft,
  type Answers,
  type Piece,
  type Question,
} from '../find-piece';
import { formatMoney } from '../format';
import { FrontDrawing, hasFrontDrawing, KindDrawing, Swatch } from '../garments';
import { useStorePieces } from '../offline';
import { photoSrc } from '../photo';
import { placementsQuery } from '../queries';
import { useNoResult } from '../usage';

/** How the piece was found, to go back to the last step when it was the wrong one. */
export interface Trail {
  kind: string | null;
  answers: Answers;
  skipped: string[];
}
export const START: Trail = { kind: null, answers: {}, skipped: [] };

/** More cards than this at once are a wall; the list asks for a word instead. */
const MOST_CARDS = 60;

/** The kinds the store holds, most pieces first. */
export function kindsOf(pieces: readonly Piece[]): { kind: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const p of pieces) counts.set(p.kind, (counts.get(p.kind) ?? 0) + p.available);
  return [...counts].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count);
}

export function KindTiles({
  pieces,
  onPick,
}: {
  pieces: readonly Piece[];
  onPick: (kind: string) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-5">
      {kindsOf(pieces).map(({ kind, count }) => (
        <button
          key={kind}
          type="button"
          onClick={() => onPick(kind)}
          className="flex flex-col items-center gap-1 rounded-2xl border-2 border-stone bg-white px-2 py-3 hover:border-brand active:bg-blush"
        >
          <KindDrawing kind={kind} />
          <span className="text-xl font-bold">{kind}</span>
          <span className="tabular text-sm text-ink-muted">{count} قطعة</span>
        </button>
      ))}
    </div>
  );
}

/**
 * لاقي القطعة (ADR-033): a piece whose barcode is gone, found by tapping what it looks like. When one
 * piece is left it is picked by itself. Words work too, and so does a code that still scans.
 */
export function FindPiece({
  locationId,
  start = START,
  onPick,
  onClose,
  onMissing,
}: {
  locationId: string;
  start?: Trail;
  onPick: (piece: Piece, trail: Trail) => void;
  onClose: () => void;
  /** «مش موجودة بالسيستم» (ADR-034): tell the stock team instead of picking another piece. */
  onMissing?: () => void;
}) {
  const pieces = useStorePieces(locationId);
  const { data: shelves } = useQuery(placementsQuery(locationId));
  const [trail, setTrail] = useState<Trail>(start);
  const [text, setText] = useState('');

  const ofKind = (pieces ?? []).filter((p) => trail.kind === null || p.kind === trail.kind);
  const typed = text.trim();
  const left = piecesLeft(ofKind, trail.answers).filter((p) => !typed || matchesWords(p, typed));
  const searching = trail.kind !== null || typed.length >= 2;
  const question =
    trail.kind !== null && !typed ? nextQuestion(left, trail.answers, trail.skipped) : null;
  const nothing = pieces !== null && searching && left.length === 0;
  useNoResult(nothing);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const pick = (piece: Piece, at: Trail) => {
    // Without a price it cannot be sold: shown, so the cashier knows why, never picked.
    if (piece.price === null) sound.bad();
    else onPick(piece, at);
  };
  const go = (next: Trail) => {
    setTrail(next);
    setText('');
    const pool = (pieces ?? []).filter((p) => p.kind === next.kind);
    const rest = piecesLeft(pool, next.answers);
    // Only an answer can end it: a kind with a single piece is still shown first.
    if (rest.length === 1 && Object.keys(next.answers).length > 0 && rest[0]!.price !== null)
      pick(rest[0]!, next);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const exact = byCode(pieces ?? [], typed);
    if (exact) pick(exact, trail);
    else if (left.length === 1 && typed.length >= 2) pick(left[0]!, trail);
  };

  const chips: { id: string; label: string; back: () => void }[] = [
    ...(trail.kind ? [{ id: 'kind', label: trail.kind, back: () => setTrail(START) }] : []),
    ...Object.entries(trail.answers).map(([id, value]) => ({
      id,
      label: value,
      back: () => {
        const answers = { ...trail.answers };
        delete answers[id];
        setTrail({ ...trail, answers });
      },
    })),
  ];

  return (
    <div
      role="dialog"
      aria-label="لاقي القطعة"
      className="fixed inset-0 z-40 flex flex-col gap-4 overflow-y-auto bg-surface p-4 print:hidden sm:p-6"
    >
      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" variant="secondary" onClick={onClose}>
          → رجوع
        </Button>
        <h2 className="text-2xl font-bold">لاقي القطعة</h2>
        <form onSubmit={submit} className="ms-auto min-w-60 flex-1 sm:max-w-md">
          <Input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="أو اكتب: قطري كحلي 56"
            aria-label="بحث"
            className="min-h-12 text-lg"
          />
        </form>
      </div>

      {chips.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {chips.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={c.back}
              aria-label={`شيل ${c.label}`}
              className="min-h-11 rounded-full bg-brand px-4 text-lg font-bold text-white"
            >
              {c.label} <span aria-hidden>✕</span>
            </button>
          ))}
        </div>
      )}

      {pieces === null ? (
        <p className="text-lg text-ink-muted">جارٍ تحميل بضاعة المحل…</p>
      ) : !searching ? (
        <>
          <h3 className="text-2xl font-bold">شو نوع القطعة؟</h3>
          <KindTiles pieces={pieces} onPick={(kind) => go({ ...START, kind })} />
        </>
      ) : nothing ? (
        <div className="rounded-2xl border-2 border-dashed border-mauve bg-white p-8 text-center">
          <p className="text-xl font-bold">ما في هيك قطعة بالمحل حسب السيستم.</p>
          <p className="mt-1 text-ink-muted">
            شيل خيار من فوق وجرّب. وإذا القطعة بإيدك ومو طالعة، خبّر المخزون ليدخّلها.
          </p>
          {onMissing && (
            <Button size="lg" className="mt-4" onClick={onMissing}>
              قطعة مش موجودة بالسيستم
            </Button>
          )}
        </div>
      ) : question ? (
        <Ask
          question={question}
          left={left.length}
          onAnswer={(value) =>
            go({ ...trail, answers: { ...trail.answers, [question.id]: value } })
          }
          onSkip={() => setTrail({ ...trail, skipped: [...trail.skipped, question.id] })}
        />
      ) : (
        <Cards
          pieces={left.slice(0, MOST_CARDS)}
          more={left.length - MOST_CARDS}
          shelfOf={(p) => shelves?.get(p.productId)?.code ?? null}
          onPick={(p) => pick(p, trail)}
        />
      )}
    </div>
  );
}

function Ask({
  question: q,
  left,
  onAnswer,
  onSkip,
}: {
  question: Question;
  left: number;
  onAnswer: (value: string) => void;
  onSkip: () => void;
}) {
  const small = q.kind === 'size' || q.kind === 'colour';
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-3">
        <h3 className="text-2xl font-bold">{q.ask}</h3>
        {left <= 50 && <span className="tabular text-ink-muted">ضل {left} خيار</span>}
      </div>
      <div
        className={`grid gap-3 ${small ? 'grid-cols-3 sm:grid-cols-5 xl:grid-cols-7' : 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4'}`}
      >
        {q.choices.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => onAnswer(value)}
            className={`flex min-h-20 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-stone bg-white p-3 font-bold hover:border-brand active:bg-blush ${
              q.kind === 'size' ? 'tabular text-3xl' : 'text-xl'
            }`}
          >
            {q.kind === 'colour' && <Swatch name={value} className="h-12 w-full" />}
            {q.kind === 'front' && <FrontDrawing value={value} />}
            {value}
          </button>
        ))}
      </div>
      <Button variant="ghost" size="lg" className="self-start" onClick={onSkip}>
        مو متأكد — تخطّى السؤال
      </Button>
    </>
  );
}

/** No photo yet: how it closes says more than its kind, which was chosen already. */
function Placeholder({ piece }: { piece: Piece }) {
  const front = answerOf(piece, 'front');
  return hasFrontDrawing(front) ? (
    <FrontDrawing value={front} />
  ) : (
    <KindDrawing kind={piece.kind} />
  );
}

function Cards({
  pieces,
  more,
  shelfOf,
  onPick,
}: {
  pieces: Piece[];
  more: number;
  shelfOf: (p: Piece) => string | null;
  onPick: (p: Piece) => void;
}) {
  const apart = differences(pieces);
  // A long list of names (perfumes, watches) is read, not looked at: small cards, in order.
  const long = pieces.length > 9 && pieces.every((p) => !p.photoId);
  const cards = pieces.map((p) => ({
    piece: p,
    // What makes this one different, large; the whole description under it.
    name:
      apart
        .map((id) => answerOf(p, id))
        .slice(0, 3)
        .join(' · ') || p.kind,
  }));
  if (long) cards.sort((a, b) => a.name.localeCompare(b.name, 'ar', { numeric: true }));
  return (
    <>
      <h3 className="text-2xl font-bold">أي وحدة؟</h3>
      <div
        className={`grid gap-3 ${long ? 'sm:grid-cols-3 xl:grid-cols-4' : 'sm:grid-cols-2 xl:grid-cols-3'}`}
      >
        {cards.map(({ piece: p, name }) => {
          const shelf = shelfOf(p);
          return (
            <button
              key={p.id}
              type="button"
              disabled={p.price === null}
              onClick={() => onPick(p)}
              className="flex items-center gap-4 rounded-2xl border-2 border-stone bg-white p-3 text-start hover:border-brand active:bg-blush disabled:opacity-50"
            >
              {long ? null : p.photoId ? (
                <img
                  src={photoSrc(p.photoId)}
                  alt=""
                  loading="lazy"
                  className="h-40 w-28 shrink-0 rounded-xl bg-blush object-cover object-top"
                />
              ) : (
                <span className="flex h-40 w-28 shrink-0 items-center justify-center rounded-xl bg-surface">
                  <Placeholder piece={p} />
                </span>
              )}
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-xl font-bold">{name}</span>
                {p.title !== name && <span className="text-sm text-ink-muted">{p.title}</span>}
                {shelf && <span className="font-semibold text-brand">📍 {shelf}</span>}
                <span className="tabular text-2xl font-bold text-ok">
                  {p.price === null ? 'بدون سعر' : formatMoney(p.price, 'SYP')}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {more > 0 && (
        <p className="tabular text-lg text-ink-muted">وفي {more} غيرهم — اكتب كلمة فوق لتقرّب.</p>
      )}
    </>
  );
}
