import { Alert, Button, Card, Code, Input } from '@althobe/ui/components';
import { sound } from '@althobe/ui/sound';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, type Variant } from '../api';
import { errorText, formatQuantity, variantName } from '../format';
import { useNoResult } from '../usage';

/** One piece, by scanning its code or by words (قطري كحلي 56). */
export function PiecePicker({
  title,
  hint,
  value,
  onChange,
  stockOf,
  onlyInStock = false,
}: {
  title: string;
  hint: string;
  value: Variant | null;
  onChange: (v: Variant | null) => void;
  stockOf: (id: string) => number;
  onlyInStock?: boolean;
}) {
  const [text, setText] = useState('');
  const [changing, setChanging] = useState(false);
  const find = useMutation({
    mutationFn: async (q: string) => api.variants({ q }),
    onSuccess: (all, q) => {
      const usable = all.filter((v) => !onlyInStock || stockOf(v.id) > 0);
      const exact = usable.find((v) => v.barcode === q || v.sku.toLowerCase() === q.toLowerCase());
      const only = exact ?? (usable.length === 1 ? usable[0] : undefined);
      if (only) pick(only);
      else if (usable.length === 0) sound.bad();
    },
  });
  const pick = (v: Variant) => {
    sound.ok();
    onChange(v);
    setText('');
    setChanging(false);
    find.reset();
  };
  const results = (find.data ?? []).filter((v) => !onlyInStock || stockOf(v.id) > 0);
  const nothing = find.isSuccess && results.length === 0;
  useNoResult(nothing);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) find.mutate(text.trim());
  };

  return (
    <Card>
      <h2 className="text-lg font-bold">{title}</h2>
      <p className="mb-3 text-sm text-ink-muted">{hint}</p>
      {value && !changing ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-blush p-3">
          <div>
            <div className="font-bold">{variantName(value)}</div>
            <Code>{value.sku}</Code>
            <div className="tabular text-sm text-ink-muted">
              الموجود هون: {formatQuantity(stockOf(value.id))}
            </div>
          </div>
          <Button variant="ghost" onClick={() => setChanging(true)}>
            غيّرها
          </Button>
        </div>
      ) : (
        <>
          <form onSubmit={submit} className="flex gap-2">
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="امسح، أو اكتب مثلاً: إماراتي فضي 64"
              aria-label={title}
              className="min-h-12"
            />
            <Button type="submit" variant="secondary" disabled={find.isPending}>
              ابحث
            </Button>
          </form>
          {find.isError && (
            <div className="mt-2">
              <Alert>{errorText(find.error)}</Alert>
            </div>
          )}
          {nothing && (
            <p className="mt-2 font-bold text-bad">
              {onlyInStock && find.data.length > 0
                ? 'هالقطعة رصيدها 0 بهالمكان.'
                : 'ما لقيت قطعة بهالاسم.'}
            </p>
          )}
          <div className="mt-2 flex max-h-80 flex-col gap-1 overflow-y-auto">
            {results.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => pick(v)}
                className="tabular flex justify-between gap-2 rounded-lg border border-stone bg-white p-2 text-start hover:border-brand"
              >
                <span>{variantName(v)}</span>
                <span className="text-ink-muted">{formatQuantity(stockOf(v.id))}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}
