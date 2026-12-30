import { Alert, Button, Chip, ConfirmButton, Field, Input } from '@althobe/ui/components';
import { sound } from '@althobe/ui/sound';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Party, type Wallet } from '../api';
import {
  errorText,
  formatMoney,
  fromMinorUnits,
  fromUsdCents,
  toMinorUnits,
  toUsdCents,
} from '../format';
import { ratesQuery } from '../queries';
import { Sheet, WalletQr } from './PayWays';

/** Seen on the shop's phone, not on the customer's: the system cannot see the wallet (ADR-036). */
export function WalletWarning() {
  return (
    <Alert tone="warn">
      استنى لتشوف المبلغ واصل على <b>موبايل المحل</b>. صورة الشاشة من الزبون ما بتكفي.
    </Alert>
  );
}

/**
 * قبض دين بشام كاش (ADR-042): a customer sends all or part of what they owe to the shop's wallet, in
 * pounds or dollars. It never touches the drawer.
 */
export function CollectDebt({
  party,
  wallet,
  onOther,
  onClose,
}: {
  party: Party;
  wallet: Wallet;
  /** To choose another customer, where one was chosen. */
  onOther?: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: rates = [] } = useQuery(ratesQuery);
  // The balance as it is now: another till may have sold to them a moment ago.
  const { data: now, error: loadError } = useQuery({
    queryKey: ['parties', 'one', party.id],
    queryFn: async () => api.party(party.id),
    staleTime: 0,
  });
  const [currency, setCurrency] = useState<'SYP' | 'USD'>(party.currency === 'USD' ? 'USD' : 'SYP');
  const [typed, setTyped] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const owed = BigInt(now?.balance ?? '0');
  const rateOf = (c: string) => (c === 'USD' ? '1' : rates.find((r) => r.currency === c)?.rate);
  /** One currency in the other at the owner's rate, which is what the server settles at. */
  const convert = (minor: string, from: 'SYP' | 'USD', to: 'SYP' | 'USD'): string | null => {
    if (from === to) return minor;
    const [a, b] = [rateOf(from), rateOf(to)];
    return a && b ? fromUsdCents(toUsdCents(minor, from, a), to, b) : null;
  };
  const own = party.currency as 'SYP' | 'USD';
  const all = owed > 0n ? convert(owed.toString(), own, currency) : null;
  const minor = typed.trim() ? toMinorUnits(typed, currency) : null;
  const settles = minor ? convert(minor, currency, own) : null;
  const over = settles !== null && BigInt(settles) > owed;
  const collect = useMutation({
    mutationFn: async () => api.settleParty(party.id, { wallet: currency, amount: minor! }, key),
    onSuccess: async () => {
      sound.ok();
      await queryClient.invalidateQueries({ queryKey: ['parties'] });
      void queryClient.invalidateQueries({ queryKey: ['books'] });
    },
    onError: () => sound.bad(),
  });

  if (collect.isSuccess) {
    const left = BigInt(collect.data.balance);
    return (
      <Sheet title="تم القبض بشام كاش">
        <div role="status" className="rounded-xl bg-ok-soft p-5 text-center text-ok">
          <div className="tabular text-4xl font-bold">✓ {formatMoney(minor, currency)}</div>
          <div className="mt-2 text-xl text-ink">
            {left > 0n ? (
              <>
                ضل على {party.nameAr}:{' '}
                <b className="tabular">{formatMoney(left.toString(), party.currency)}</b>
              </>
            ) : (
              <b>{party.nameAr} سكّر كل حسابه</b>
            )}
          </div>
        </div>
        <Button size="lg" onClick={onClose}>
          تمام
        </Button>
      </Sheet>
    );
  }

  return (
    <Sheet title="قبض دين بشام كاش">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface p-3">
        <div className="text-lg">
          <b>{party.nameAr}</b>
          {now && (
            <div className="tabular">
              {owed > 0n ? (
                <>
                  عليه: <b>{formatMoney(owed.toString(), party.currency)}</b>
                </>
              ) : (
                'ما عليه دين'
              )}
            </div>
          )}
        </div>
        {onOther && (
          <Button variant="ghost" onClick={onOther}>
            غيّر الزبون
          </Button>
        )}
      </div>
      {loadError && <Alert>{errorText(loadError)}</Alert>}
      {owed > 0n && (
        <>
          <div className="grid gap-5 sm:grid-cols-[15rem_1fr]">
            <div className="flex flex-col items-center gap-2">
              <WalletQr address={wallet.address} className="size-60" />
              <b>{wallet.ownerName}</b>
            </div>
            <div className="flex flex-col gap-3">
              <div className="flex gap-2">
                {(['SYP', 'USD'] as const).map((c) => (
                  <Chip
                    key={c}
                    selected={currency === c}
                    onClick={() => {
                      setCurrency(c);
                      setTyped('');
                    }}
                  >
                    {c === 'SYP' ? 'حوّل ليرة' : 'حوّل دولار'}
                  </Chip>
                ))}
              </div>
              <Field label="كم وصل على موبايل المحل؟">
                <Input
                  dir="ltr"
                  inputMode="decimal"
                  value={typed}
                  placeholder="0"
                  onChange={(e) => setTyped(e.target.value)}
                  className={`min-h-14 text-2xl ${(typed && !minor) || over ? 'border-bad' : ''}`}
                />
              </Field>
              {all !== null && (
                <Button variant="secondary" onClick={() => setTyped(fromMinorUnits(all, currency))}>
                  كل الدين: {formatMoney(all, currency)}
                </Button>
              )}
              {over ? (
                <p className="font-bold text-bad">أكتر من يلي عليه. تأكد من الرقم.</p>
              ) : (
                settles !== null && (
                  <p className="tabular text-lg">
                    {currency !== own && <>بينزل من حسابه {formatMoney(settles, own)}. </>}
                    بيضل عليه <b>{formatMoney((owed - BigInt(settles)).toString(), own)}</b>
                  </p>
                )
              )}
            </div>
          </div>
          <WalletWarning />
        </>
      )}
      {collect.error && <Alert>{errorText(collect.error)}</Alert>}
      <div className="flex flex-wrap gap-2">
        {owed > 0n && (
          <ConfirmButton
            size="lg"
            className="min-h-16 flex-1 text-xl"
            disabled={!minor || minor === '0' || settles === null || over || collect.isPending}
            onConfirm={() => collect.mutate()}
          >
            {collect.isPending ? 'لحظة…' : '✓ وصل المبلغ — سجّله'}
          </ConfirmButton>
        )}
        <Button size="lg" variant="secondary" className="min-h-16" onClick={onClose}>
          رجوع
        </Button>
      </div>
    </Sheet>
  );
}
