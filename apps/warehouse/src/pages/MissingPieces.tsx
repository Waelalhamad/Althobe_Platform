import { Alert, Button, Card, Field, Input, useToast } from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';
import { errorText } from '../format';
import { missingPiecesQuery } from '../queries';

// «قطعة مش موجودة بالسيستم» (ADR-034): the cashier says what they hold instead of selling it as another
// piece; the stock team enters it and answers, and the answer shows at the till.

/** At the till: what the piece is, in the cashier's own words. */
export function MissingPieceDialog({
  locationId,
  barcode,
  onClose,
}: {
  locationId: string;
  /** What was scanned and not found. */
  barcode?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const send = useMutation({
    mutationFn: async () => api.reportMissingPiece(locationId, text.trim(), barcode),
    onSuccess: async () => {
      toast('وصل الطلب للمخزون');
      await queryClient.invalidateQueries({ queryKey: ['missing-pieces'] });
      onClose();
    },
  });
  return (
    <div
      role="dialog"
      aria-label="قطعة مش موجودة بالسيستم"
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 pt-16 print:hidden"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim().length >= 3 && !send.isPending) send.mutate();
        }}
        className="flex w-full max-w-lg flex-col gap-4 rounded-2xl bg-white p-5"
      >
        <h2 className="text-2xl font-bold">قطعة مش موجودة بالسيستم</h2>
        <p className="text-ink-muted">
          لا تبيعها على إنها قطعة تانية. اكتب شو هي، وفريق المخزون بيدخّلها وبيرجعلك الجواب هون.
        </p>
        {barcode && (
          <p>
            الكود يلي انمسح: <b dir="ltr">{barcode}</b>
          </p>
        )}
        <Field label="شو القطعة؟" hint="النوع واللون والقياس">
          <Input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="مثال: ثوب خليجي سماوي 50"
            maxLength={300}
            className="min-h-14 text-lg"
          />
        </Field>
        {send.isError && <Alert>{errorText(send.error)}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" size="lg" disabled={text.trim().length < 3 || send.isPending}>
            ابعت للمخزون
          </Button>
          <Button size="lg" variant="secondary" onClick={onClose}>
            رجوع
          </Button>
        </div>
      </form>
    </div>
  );
}

const SEEN_KEY = 'althobe.missing.seen';
function seenBefore(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

/** At the till: what the stock team answered, until it is read. */
export function MissingAnswers({ locationId }: { locationId: string }) {
  const { data: pieces = [] } = useQuery(missingPiecesQuery(locationId));
  const [seen, setSeen] = useState(seenBefore);
  const fresh = pieces.filter((p) => p.answer && !seen.includes(p.id));
  if (!fresh.length) return null;
  const read = (id: string) => {
    // Answers leave the list after two days: the last fifty are plenty.
    const next = [...seen, id].slice(-50);
    setSeen(next);
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(next));
    } catch {
      // Private window: it shows again next time.
    }
  };
  return (
    <div className="flex flex-col gap-2">
      {fresh.map((p) => (
        <div
          key={p.id}
          className="flex flex-wrap items-center gap-3 rounded-2xl bg-ok-soft px-4 py-3"
        >
          <span className="text-lg">
            <b>جواب المخزون عن «{p.description}»:</b> {p.answer}
          </span>
          <Button variant="secondary" className="ms-auto" onClick={() => read(p.id)}>
            قرأتها
          </Button>
        </div>
      ))}
    </div>
  );
}

/** On «عمل المخزون»: pieces waiting to be entered, each with its answer. */
export function MissingPiecesCard({ nameOf }: { nameOf: (locationId: string) => string }) {
  const { data: pieces = [] } = useQuery(missingPiecesQuery());
  const waiting = pieces.filter((p) => !p.answer);
  if (!waiting.length) return null;
  return (
    <Card className="mb-6 border-2 border-warn">
      <h2 className="text-lg font-bold">قطع بالمحل ومش موجودة بالسيستم ({waiting.length})</h2>
      <p className="mb-3 text-ink-muted">
        الكاشير ناطر ليبيعها. أدخلها («استلام» أو «نقل») وتأكد إلها سعر، وبعدها جاوبه.
      </p>
      <div className="flex flex-col gap-3">
        {waiting.map((p) => (
          <Waiting key={p.id} piece={p} place={nameOf(p.locationId)} />
        ))}
      </div>
    </Card>
  );
}

function Waiting({
  piece: p,
  place,
}: {
  piece: { id: string; description: string; barcode: string | null; createdAt: string };
  place: string;
}) {
  const queryClient = useQueryClient();
  const [answer, setAnswer] = useState('دخلت عالسيستم، فيك تبيعها');
  const send = useMutation({
    mutationFn: async () => api.answerMissingPiece(p.id, answer.trim()),
    onSettled: async () => queryClient.invalidateQueries({ queryKey: ['missing-pieces'] }),
  });
  return (
    <div className="rounded-xl bg-surface p-3">
      <div className="text-lg font-bold">{p.description}</div>
      <div className="mb-2 text-sm text-ink-muted">
        {place} · {new Date(p.createdAt).toLocaleString('ar-SY-u-nu-latn')}
        {p.barcode && (
          <>
            {' · الكود '}
            <span dir="ltr">{p.barcode}</span>
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Input
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          aria-label={`الجواب عن ${p.description}`}
          maxLength={300}
          className="min-w-60 flex-1"
        />
        <Button onClick={() => send.mutate()} disabled={answer.trim().length < 2 || send.isPending}>
          جاوب الكاشير
        </Button>
      </div>
      {send.isError && (
        <div className="mt-2">
          <Alert>{errorText(send.error)}</Alert>
        </div>
      )}
    </div>
  );
}
