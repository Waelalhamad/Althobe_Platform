import { Alert, Card, ConfirmButton, Field, Input, useToast } from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';
import { errorText, normalizeDigits } from '../format';
import { can, meQuery, shopRateQuery } from '../queries';

const clean = (text: string) => normalizeDigits(text).replace(/[,\s]/g, '');
const isRate = (text: string) => /^\d{1,12}(\.\d{1,6})?$/.test(text) && Number(text) > 0;

/**
 * سعر الدولار بالمحل (ADR-028, ADR-048): بيع, what the dollar prices become in pounds; and شراء, what a
 * customer's dollars are taken at. Saved together, after saying how many prices and labels move.
 */
export function ShopRateCard({ locationId }: { locationId: string | undefined }) {
  const { data: user } = useQuery(meQuery);
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: shop } = useQuery(shopRateQuery);
  // Null: untouched, so what is saved shows.
  const [sellText, setSell] = useState<string | null>(null);
  const [buyText, setBuy] = useState<string | null>(null);
  const saved = (rate: string | null | undefined) => (rate ? String(Number(rate)) : '');
  const sell = clean(sellText ?? saved(shop?.rate));
  const buy = clean(buyText ?? saved(shop?.buyRate));
  const canSet = can(user, 'admin.rates.write');
  const oldPound = [sell, buy].find((r) => isRate(r) && Number(r) >= 1000);
  const above = isRate(sell) && isRate(buy) && Number(buy) > Number(sell);
  const below = isRate(sell) && isRate(buy) && Number(buy) < Number(sell) * 0.75;
  const changed =
    Number(sell) !== Number(shop?.rate) || Number(buy) !== Number(shop?.buyRate) || !shop?.own;
  const valid = isRate(sell) && isRate(buy) && !above && !below && !oldPound;
  const { data: preview } = useQuery({
    queryKey: ['pricing', 'preview', locationId, sell],
    queryFn: async () => api.shopRatePreview(locationId!, sell),
    enabled: canSet && valid && Boolean(locationId) && Number(sell) !== Number(shop?.rate),
  });
  const save = useMutation({
    mutationFn: async () => api.setShopRate(sell, Number(buy) === Number(sell) ? null : buy),
    onSuccess: async (r) => {
      setSell(null);
      setBuy(null);
      queryClient.setQueryData(shopRateQuery.queryKey, r);
      await queryClient.invalidateQueries({ queryKey: ['pricing'] });
      toast(`انحفظ سعر الدولار: بيع ${Number(r.rate)}، شراء ${Number(r.buyRate)}`);
    },
  });
  return (
    <Card className="mb-4">
      <h2 className="text-lg font-bold">💵 سعر الدولار بالمحل</h2>
      <p className="mb-3 text-ink-muted">
        {shop?.own
          ? 'عليه ماشي الكاشير. ما بيتغيّر لما يتغيّر صرف الحسابات.'
          : 'لسا ماشي على صرف الحسابات: كل ما تغيّر، بتتغيّر أسعار المحل والستيكرات. ثبّته من هون.'}
      </p>
      <div className="grid gap-4 sm:grid-cols-2 sm:max-w-2xl">
        <Field label="بيع (ل.س لكل 1 $)" hint="عليه بتنحسب أسعار القطع بالليرة">
          <Input
            dir="ltr"
            inputMode="decimal"
            disabled={!canSet}
            value={sellText ?? saved(shop?.rate)}
            placeholder="144"
            onChange={(e) => setSell(e.target.value)}
            className={`min-h-14 text-2xl ${sell && !isRate(sell) ? 'border-bad' : ''}`}
          />
        </Field>
        <Field label="شراء (ل.س لكل 1 $)" hint="عليه منرجّع ليرة للزبون إذا دفع دولار زيادة">
          <Input
            dir="ltr"
            inputMode="decimal"
            disabled={!canSet}
            value={buyText ?? saved(shop?.buyRate)}
            placeholder="140"
            onChange={(e) => setBuy(e.target.value)}
            className={`min-h-14 text-2xl ${above || below || (buy && !isRate(buy)) ? 'border-bad' : ''}`}
          />
        </Field>
      </div>
      {canSet && changed && (
        <div className="mt-3 flex flex-col items-start gap-3">
          {oldPound && (
            <p className="text-warn">
              هاد يبدو سعر الليرة القديمة. بالليرة الجديدة: حوالي{' '}
              {Math.round(Number(oldPound) / 100)}.
            </p>
          )}
          {above && <p className="font-bold text-bad">الشراء لازم يكون متل البيع أو أقل.</p>}
          {below && !oldPound && (
            <p className="font-bold text-bad">الشراء أقل بكتير من البيع. تأكد من الرقم.</p>
          )}
          {preview && (
            <p className="font-semibold">
              {preview.products
                ? `رح يتغيّر سعر ${preview.products} منتج، وبدهن ${preview.pieces} ستيكر جديد.`
                : 'ما بيتغيّر ولا سعر، وما في ستيكرات بدها تغيير.'}
            </p>
          )}
          <ConfirmButton disabled={!valid || save.isPending} onConfirm={() => save.mutate()}>
            احفظ السعر
          </ConfirmButton>
        </div>
      )}
      {save.error && (
        <div className="mt-3">
          <Alert>{errorText(save.error)}</Alert>
        </div>
      )}
    </Card>
  );
}
