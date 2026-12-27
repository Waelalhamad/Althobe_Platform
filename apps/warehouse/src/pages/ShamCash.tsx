import {
  Alert,
  Card,
  ConfirmButton,
  Field,
  Input,
  PageTitle,
  useToast,
} from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Wallet } from '../api';
import { errorText } from '../format';
import { PAGES } from '../help';
import { walletQuery } from '../queries';
import { WalletQr } from './PayWays';

const ADDRESS = /^[0-9a-f]{32}$/i;

/** شام كاش (ADR-036), the owner only: the wallet customers' money goes to. */
export function ShamCashPage() {
  const { data: wallet, isPending } = useQuery(walletQuery);
  return (
    <>
      <PageTitle intro={PAGES.shamCash}>شام كاش</PageTitle>
      {isPending ? (
        <p className="text-ink-muted">جارٍ التحميل…</p>
      ) : (
        <WalletForm key={wallet?.address ?? 'new'} wallet={wallet ?? null} />
      )}
    </>
  );
}

function WalletForm({ wallet }: { wallet: Wallet | null }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [address, setAddress] = useState(wallet?.address ?? '');
  const [ownerName, setOwnerName] = useState(wallet?.ownerName ?? '');
  const [isActive, setIsActive] = useState(wallet?.isActive ?? true);
  const right = ADDRESS.test(address.trim());
  const save = useMutation({
    mutationFn: async () =>
      api.setWallet({
        address: address.trim().toLowerCase(),
        ownerName: ownerName.trim(),
        isActive,
      }),
    onSuccess: async () => {
      toast('انحفظ، والكاشير بيستعمله من هلق');
      await queryClient.invalidateQueries({ queryKey: ['pos', 'wallet'] });
    },
  });
  return (
    <Card className="grid max-w-3xl gap-6 md:grid-cols-[1fr_15rem]">
      <div className="flex flex-col gap-4">
        <Field label="عنوان المحفظة" hint="32 حرف ورقم، مكتوب تحت الـQR بالتطبيق">
          <Input dir="ltr" value={address} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <Field label="اسم صاحب الحساب" hint="بيطلع للزبون تحت الـQR ليتأكد">
          <Input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} maxLength={80} />
        </Field>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-5 accent-brand"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          الدفع بشام كاش شغّال بالكاشير
        </label>
        {save.isError && <Alert>{errorText(save.error)}</Alert>}
        <div>
          <ConfirmButton
            disabled={!right || ownerName.trim().length < 2 || save.isPending}
            onConfirm={() => save.mutate()}
          >
            حفظ
          </ConfirmButton>
        </div>
      </div>
      <div className="flex flex-col items-center gap-2 text-center">
        {right ? (
          <>
            <WalletQr address={address.trim().toLowerCase()} className="size-52" />
            <p className="text-sm text-ink-muted">
              امسحه من تطبيق شام كاش وتأكد إنه حسابكم قبل الحفظ.
            </p>
          </>
        ) : (
          <p className="text-ink-muted">الـQR بيطلع هون بس تكتب العنوان.</p>
        )}
      </div>
    </Card>
  );
}
