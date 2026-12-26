import {
  Alert,
  Button,
  Card,
  Code,
  Field,
  Input,
  PageTitle,
  Select,
  useToast,
} from '@althobe/ui/components';
import { sound } from '@althobe/ui/sound';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { api, type Variant } from '../api';
import { errorText, formatQuantity, variantName } from '../format';
import { PAGES } from '../help';
import { balancesQuery, myLocationsQuery } from '../queries';
import { useWorking } from '../update';
import { useNoResult } from '../usage';

const route = getRouteApi('/app/recode');

/** «بدّل الكود» (ADR-032): from the code on the bag to the code of what is really in it. */
export function RecodePage() {
  const { locationId: chosen, variantId } = route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: locations = [] } = useQuery(myLocationsQuery);
  const locationId = chosen ?? locations.find((l) => l.kind === 'STORE')?.id ?? locations[0]?.id;
  const { data: rows = [] } = useQuery({
    ...balancesQuery(locationId ?? ''),
    enabled: Boolean(locationId),
  });
  const [picked, setPicked] = useState<Variant | null>(null);
  const [to, setTo] = useState<Variant | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [last, setLast] = useState<Variant | null>(null);

  useWorking(picked !== null || to !== null);

  const quantityAt = (id: string) => rows.find((r) => r.variant.id === id)?.balance.quantity ?? 0;
  const from = picked ?? rows.find((r) => r.variant.id === variantId)?.variant ?? null;
  const most = from ? quantityAt(from.id) : 0;
  const n = Number(quantity);
  const valid =
    from !== null && to !== null && from.id !== to.id && Number.isInteger(n) && n >= 1 && n <= most;

  const recode = useMutation({
    mutationFn: async () =>
      api.recode(
        {
          fromVariantId: from!.id,
          toVariantId: to!.id,
          locationId: locationId!,
          quantity: n,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        key,
      ),
    onSuccess: async () => {
      sound.ok();
      toast('تبدّل الكود — المخزون صار مزبوط');
      setLast(to);
      setPicked(null);
      setTo(null);
      setQuantity('1');
      setNote('');
      setKey(crypto.randomUUID());
      await queryClient.invalidateQueries({ queryKey: ['balances'] });
      await navigate({ to: '/recode', search: { locationId } });
    },
    onError: () => sound.bad(),
  });

  return (
    <>
      <PageTitle intro={PAGES.recode}>بدّل الكود</PageTitle>
      <div className="mb-4 max-w-xs">
        <Field label="وين القطعة؟">
          <Select
            value={locationId ?? ''}
            onChange={(e) => {
              setPicked(null);
              void navigate({ to: '/recode', search: { locationId: e.target.value } });
            }}
          >
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nameAr}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {last && (
        <div className="mb-4">
          <Alert tone="ok">
            تبدّل الكود إلى «{variantName(last)}». الصق عليها الملصق الصح:{' '}
            <Link
              to="/labels"
              search={{ categoryId: undefined, productIds: last.product.id }}
              className="underline"
            >
              اطبع ملصق ←
            </Link>
          </Alert>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <PiecePicker
          title="الكود الغلط"
          hint="يلي مكتوب عالكيس أو الملصق"
          value={from}
          onChange={setPicked}
          stockOf={quantityAt}
          onlyInStock
        />
        <PiecePicker
          title="الكود الصح"
          hint="القطعة يلي جوّا فعلاً"
          value={to}
          onChange={setTo}
          stockOf={quantityAt}
        />
      </div>

      {from && to && (
        <Card className="mt-4 max-w-2xl">
          {from.id === to.id ? (
            <Alert>الكودين نفس بعض.</Alert>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-28">
                  <Field label="كم قطعة؟">
                    <Input
                      type="number"
                      min={1}
                      max={most}
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                    />
                  </Field>
                </div>
                <div className="min-w-48 flex-1">
                  <Field label="ملاحظة (اختياري)">
                    <Input value={note} onChange={(e) => setNote(e.target.value)} />
                  </Field>
                </div>
              </div>
              {valid && (
                <div className="my-3 flex flex-col gap-1">
                  <Change name={variantName(from)} before={most} after={most - n} />
                  <Change
                    name={variantName(to)}
                    before={quantityAt(to.id)}
                    after={quantityAt(to.id) + n}
                  />
                </div>
              )}
              {n > most && <p className="my-3 font-bold text-bad">الموجود {most} بس.</p>}
              {recode.isError && (
                <div className="my-3">
                  <Alert>{errorText(recode.error)}</Alert>
                </div>
              )}
              <Button
                size="lg"
                disabled={!valid || recode.isPending}
                onClick={() => recode.mutate()}
              >
                بدّل الكود
              </Button>
            </>
          )}
        </Card>
      )}
    </>
  );
}

function Change({ name, before, after }: { name: string; before: number; after: number }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2">
      <bdi>{name}</bdi>
      <span className="tabular">
        كان {formatQuantity(before)}، بيصير <b>{formatQuantity(after)}</b>
      </span>
    </div>
  );
}

/** One piece, by scanning its code or by words (قطري كحلي 56). */
function PiecePicker({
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
