import { bySize } from './size-order';

// Finding a piece whose barcode is gone (ADR-033), by what anyone can see on it: its kind, colour,
// size, the front, the sleeve… Only what the store holds is offered, and only questions that tell the
// pieces left apart, so every answer leads somewhere.

export interface Piece {
  id: string;
  sku: string;
  barcode: string;
  codes: string[];
  /** ثوب، يلك، عطر… */
  kind: string;
  title: string;
  size: string | null;
  productId: string;
  photoId: string | null;
  /** SYP minor units; null: no retail price yet. */
  price: string | null;
  available: number;
  options: { group: string; key: string | null; value: string }[];
}

export type QuestionKind = 'colour' | 'size' | 'front' | 'words';

export interface Question {
  id: string;
  ask: string;
  kind: QuestionKind;
  choices: string[];
}

export type Answers = Record<string, string>;

/** Asked in this order, whenever they tell the pieces left apart. */
const FIRST = ['fabric', 'colour', 'size'];
/** Few enough to look at one by one. */
export const FEW = 6;
/** The answer for a piece that has nothing written for a question (a thobe with no zip or button). */
export const NONE = 'غير هيك';

interface Facet {
  id: string;
  ask: string;
  kind: QuestionKind;
  value: string;
  /** Asked in this order when two questions tell the pieces apart as well. */
  rank: number;
}

function facetOf({ group, key, value }: Piece['options'][number]): Facet {
  if (key === 'COLOUR' || group.startsWith('اللون'))
    return { id: 'colour', ask: 'شو اللون؟', kind: 'colour', value, rank: 0 };
  if (key === 'SIZE' || group.startsWith('قياس') || group.startsWith('القياس'))
    return { id: 'size', ask: 'شو القياس؟', kind: 'size', value, rank: 1 };
  // A thobe closes with a zip or with buttons: one look at the front answers both.
  if (key === 'ZIPPER' || group === 'السحاب')
    return {
      id: 'front',
      ask: 'كيف الصدر؟',
      kind: 'front',
      value: value === 'مدفون' || value === 'ظاهر' ? `سحاب ${value}` : value,
      rank: 2,
    };
  if (key === 'BUTTON' || group === 'الزر')
    return {
      id: 'front',
      ask: 'كيف الصدر؟',
      kind: 'front',
      value: value.startsWith('زر') ? value : `زر ${value}`,
      rank: 2,
    };
  if (key === 'SLEEVE' || group === 'الكم')
    return { id: 'sleeve', ask: 'كيف الكم؟', kind: 'words', value, rank: 3 };
  if (key === 'CUT' || group === 'القصة')
    return { id: 'cut', ask: 'شو القصة؟', kind: 'words', value, rank: 5 };
  // Asked first (nextQuestion), but on a card what the eye catches comes before it.
  if (key === 'FABRIC' || group === 'القماش')
    return { id: 'fabric', ask: 'شو القماش؟', kind: 'words', value, rank: 9 };
  if (group.startsWith('موديل'))
    return { id: group, ask: 'أي موديل؟', kind: 'words', value, rank: 4 };
  return { id: group, ask: `${group}؟`, kind: 'words', value, rank: 6 };
}

export function facetsOf(piece: Piece): Map<string, Facet> {
  return new Map(piece.options.map(facetOf).map((f) => [f.id, f]));
}

export const answerOf = (piece: Piece, question: string) =>
  facetsOf(piece).get(question)?.value ?? NONE;

export function piecesLeft(pieces: readonly Piece[], answers: Answers): Piece[] {
  const given = Object.entries(answers);
  if (given.length === 0) return [...pieces];
  return pieces.filter((p) => {
    const facets = facetsOf(p);
    return given.every(([id, value]) => (facets.get(id)?.value ?? NONE) === value);
  });
}

/**
 * What to ask next about the pieces left, or null when looking at them is quicker. The fabric comes
 * first, as the shop looks for a piece (2026-12-27), then the colours there are in it, then the
 * size. After them, whichever question leaves the fewest pieces
 * whatever the answer; one many pieces have nothing written for counts for less.
 */
export function nextQuestion(
  left: readonly Piece[],
  answers: Answers,
  skipped: readonly string[] = [],
): Question | null {
  if (left.length <= FEW) return null;
  const all = left.map(facetsOf);
  const seen = new Map<string, Facet>();
  for (const facets of all) for (const f of facets.values()) if (!seen.has(f.id)) seen.set(f.id, f);

  const open = [...seen.values()]
    .filter((f) => !(f.id in answers) && !skipped.includes(f.id))
    .map((f) => {
      const counts = new Map<string, number>();
      for (const facets of all) {
        const value = facets.get(f.id)?.value ?? NONE;
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
      const squares = [...counts.values()].reduce((s, n) => s + n * n, 0);
      return {
        facet: f,
        counts,
        // How many pieces are left on average after the answer.
        cost: squares / left.length + (counts.get(NONE) ?? 0) / 2,
      };
    })
    // One answer tells nothing; an answer per piece (34 perfumes, 34 names) is the list itself.
    .filter(({ counts }) => counts.size > 1 && counts.size < left.length);
  if (open.length === 0) return null;

  const best =
    FIRST.map((id) => open.find((o) => o.facet.id === id)).find(Boolean) ??
    open.sort((a, b) => a.cost - b.cost || a.facet.rank - b.facet.rank)[0]!;
  const choices = [...best.counts].sort(([a, n], [b, m]) =>
    // «غير هيك» is always the last way out.
    a === NONE ? 1 : b === NONE ? -1 : best.facet.kind === 'size' ? bySize(a, b) : m - n,
  );
  return {
    id: best.facet.id,
    ask: best.facet.ask,
    kind: best.facet.kind,
    choices: choices.map(([value]) => value),
  };
}

/** What tells these pieces apart, for their cards: what they all share is not worth reading. */
export function differences(left: readonly Piece[]): string[] {
  const values = new Map<string, Set<string>>();
  const rank = new Map<string, number>();
  for (const p of left) {
    const facets = facetsOf(p);
    for (const f of facets.values()) rank.set(f.id, f.rank);
    for (const id of new Set([...values.keys(), ...facets.keys()])) {
      const set = values.get(id) ?? new Set<string>();
      set.add(facets.get(id)?.value ?? NONE);
      values.set(id, set);
    }
  }
  return [...values]
    .filter(([id, set]) => set.size > 1 || left.some((p) => !facetsOf(p).has(id)))
    .filter(([id]) => !left.every((p) => answerOf(p, id) === answerOf(left[0]!, id)))
    .map(([id]) => id)
    .sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
}

/** أ إ آ ا, ة ه, ى ي, ٥ 5: written either way, it is the same word. */
export function plain(text: string): string {
  return text
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[ً-ْ]/g, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .trim();
}

/** Every word somewhere in the piece's name, look or codes: «قطري كحلي 56». */
export function matchesWords(piece: Piece, text: string): boolean {
  const all = plain(
    `${piece.kind} ${piece.title} ${piece.sku} ${piece.barcode} ${piece.codes.join(' ')}`,
  );
  return plain(text)
    .split(/\s+/)
    .every((word) => all.includes(word));
}

/** The piece a scanned or typed code names exactly. */
export function byCode(pieces: readonly Piece[], text: string): Piece | undefined {
  const code = plain(text);
  return pieces.find(
    (p) => p.barcode === code || p.sku.toLowerCase() === code || p.codes.includes(code),
  );
}
