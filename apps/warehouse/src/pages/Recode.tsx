import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  PageTitle,
  Select,
  useToast,
} from '@althobe/ui/components';
import { sound } from '@althobe/ui/sound';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { api, type Variant } from '../api';
import { errorText, formatQuantity, variantName } from '../format';
import { PAGES } from '../help';
import { balancesQuery, myLocationsQuery } from '../queries';
import { useWorking } from '../update';
import { PiecePicker } from './PiecePicker';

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
