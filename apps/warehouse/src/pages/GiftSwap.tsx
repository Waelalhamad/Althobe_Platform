import { Alert, Button, Chip, Field, Input, Select, useToast } from '@althobe/ui/components';
import { sound } from '@althobe/ui/sound';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Gift, type Variant } from '../api';
import { errorText, formatQuantity, variantName } from '../format';
import { balancesQuery, myLocationsQuery } from '../queries';
import { useWorking } from '../update';
import { Sheet } from './PayWays';
import { PiecePicker } from './PiecePicker';

const FAULTY = 'عيب بالقطعة';
const REASONS = ['القياس', 'اللون', FAULTY, 'غيّر رأيه'];

/** «تبديل هدية» (ADR-043): what they brought back, what they take, where, and why. */
export function GiftSwap({ gift, onClose }: { gift: Gift; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const held = gift.lines.filter((l) => l.variant && l.quantity > 0);
  const [backId, setBackId] = useState(held.length === 1 ? held[0]!.variant!.id : '');
  const [to, setTo] = useState<Variant | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('');
  const [chosen, setChosen] = useState(gift.locationId);
  const [key] = useState(() => crypto.randomUUID());
  const { data: locations = [] } = useQuery(myLocationsQuery);
  const { data: rows = [] } = useQuery(balancesQuery(chosen));
  useWorking(true);

  const back = held.find((l) => l.variant!.id === backId);
  const free = (id: string) =>
    rows.find((r) => r.variant.id === id)?.balance.availableQuantity ?? 0;
  const n = Number(quantity);
  const damaged = reason === FAULTY;
  const same = to !== null && to.id === backId && !damaged;
  const short = to !== null && n > free(to.id);
  const valid =
    back !== undefined &&
    to !== null &&
    reason !== '' &&
    !same &&
    !short &&
    Number.isInteger(n) &&
    n >= 1 &&
    n <= back.quantity;

  const swap = useMutation({
    mutationFn: async () =>
      api.swapGift(
        gift.sessionId,
        {
          variantId: backId,
          toVariantId: to!.id,
          locationId: chosen,
          quantity: n,
          reason,
          damaged,
        },
        key,
      ),
    onSuccess: async () => {
      sound.ok();
      toast('تبدّلت الهدية — المخزون صار مزبوط');
      onClose();
      await Promise.all(
        ['gifts', 'gift', 'balances', 'movements', 'summary'].map(async (k) =>
          queryClient.invalidateQueries({ queryKey: [k] }),
        ),
      );
    },
    onError: () => sound.bad(),
  });

  return (
    <Sheet title={`تبديل هدية — ${gift.recipient.name}`}>
      <div>
        <div className="mb-2 font-bold">شو رجّع؟</div>
        <div className="flex flex-wrap gap-2">
          {held.map((l) => (
            <Chip
              key={l.variant!.id}
              selected={l.variant!.id === backId}
              onClick={() => {
                setBackId(l.variant!.id);
                setQuantity('1');
              }}
            >
              {variantName(l.variant!)}
              {l.quantity > 1 && ` × ${formatQuantity(l.quantity)}`}
            </Chip>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-2 font-bold">ليش؟</div>
        <div className="flex flex-wrap gap-2">
          {REASONS.map((r) => (
            <Chip key={r} selected={r === reason} onClick={() => setReason(r)}>
              {r}
            </Chip>
          ))}
        </div>
        {damaged && (
          <p className="mt-2 text-sm text-ink-muted">يلي رجع بينكتب تالف، وما بيرجع للبيع.</p>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <Field label="وين عم يصير التبديل؟">
            <Select value={chosen} onChange={(e) => setChosen(e.target.value)}>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {back && back.quantity > 1 && (
          <div className="w-28">
            <Field label="كم قطعة؟">
              <Input
                type="number"
                min={1}
                max={back.quantity}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </Field>
          </div>
        )}
      </div>
      <PiecePicker
        title="شو أخد بدالها؟"
        hint="امسح القطعة الجديدة أو اكتب اسمها"
        value={to}
        onChange={setTo}
        stockOf={free}
        onlyInStock
      />
      {same && <Alert>هي نفس القطعة يلي رجعت.</Alert>}
      {short && <Alert>الموجود منها بهالمكان {formatQuantity(free(to.id))} بس.</Alert>}
      {swap.isError && <Alert>{errorText(swap.error)}</Alert>}
      <div className="flex gap-3">
        <Button size="lg" disabled={!valid || swap.isPending} onClick={() => swap.mutate()}>
          🔁 بدّل
        </Button>
        <Button size="lg" variant="secondary" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}
