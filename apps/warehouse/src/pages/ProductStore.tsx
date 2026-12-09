import { Alert, Button, Card, Field, Input, useToast } from '@althobe/ui/components';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type StoreListing } from '../api';
import { errorText } from '../format';
import { modeQuery } from '../queries';

// كشخة's online store (ADR-024): whether this product is in the store, and how it is named there.

const listingQuery = (productId: string) =>
  queryOptions({
    queryKey: ['store-listing', productId],
    queryFn: async () => api.storeListing(productId),
  });

const PROBLEM: Record<StoreListing['problems'][number], string> = {
  NOT_PUBLISHED: 'غير منشور: الزبون لا يراه.',
  INACTIVE: 'المنتج أو صنفه موقوف، فلا يظهر في المتجر.',
  NO_PRICE: 'لا يظهر حتى يكون له سعر مفرّق سوريا (ل.س).',
};

const textarea =
  'min-h-28 w-full rounded-lg border border-stone bg-white px-3 py-2 outline-none focus:border-brand focus:ring-2 focus:ring-blush';

export function ProductStore({
  productId,
  canPublish,
}: {
  productId: string;
  canPublish: boolean;
}) {
  const { data: listing } = useQuery(listingQuery(productId));
  const { data: mode } = useQuery(modeQuery);
  if (!listing) return null;

  const base = (mode?.storeUrl ?? '/shop/').replace(/\/$/, '');
  const home = base.startsWith('/') ? `${window.location.origin}${base}` : base;
  const shown = listing.problems.length === 0;

  return (
    <Card className="mb-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">المتجر الإلكتروني (كشخة)</h2>
        <span
          className={`rounded-full px-3 py-1 text-sm font-semibold ${
            shown ? 'bg-ok-soft text-ok' : 'bg-blush text-ink-muted'
          }`}
        >
          {shown ? 'ظاهر للزبائن' : 'غير ظاهر'}
        </span>
      </div>

      {listing.problems
        .filter((p) => p !== 'NOT_PUBLISHED' || !canPublish)
        .map((p) => (
          <div key={p} className="mb-2">
            <Alert tone="warn">{PROBLEM[p]}</Alert>
          </div>
        ))}
      {listing.isPublished && !listing.hasPhoto && (
        <div className="mb-2">
          <Alert tone="warn">بلا صورة: أضف صورة حتى يراه الزبون جيداً.</Alert>
        </div>
      )}
      {shown && listing.slug && (
        <p className="mb-3 text-sm">
          <a
            href={`${home}/p/${encodeURIComponent(listing.slug)}`}
            target="_blank"
            rel="noopener"
            className="text-brand underline"
          >
            افتح صفحته في المتجر ↗
          </a>
        </p>
      )}

      {canPublish ? (
        <ListingForm key={listing.title + (listing.description ?? '')} listing={listing} />
      ) : (
        <p className="text-ink-muted">الاسم في المتجر: {listing.title}</p>
      )}
    </Card>
  );
}

function ListingForm({ listing }: { listing: StoreListing }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState(listing.title);
  const [description, setDescription] = useState(listing.description ?? '');

  const save = useMutation({
    mutationFn: async (published: boolean) =>
      api.setStoreListing(listing.productId, {
        published,
        title: title.trim(),
        description: description.trim() || null,
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(['store-listing', listing.productId], saved);
      toast(saved.isPublished ? 'تم الحفظ: المنتج منشور في المتجر' : 'تم الحفظ: المنتج مخفي');
    },
  });

  return (
    <div className="grid gap-3">
      <Field label="الاسم في المتجر" hint={`إن تركته كما هو: «${listing.defaultTitle}»`}>
        <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="الوصف (اختياري)" hint="القماش، المناسبة، نصيحة القياس… يظهر تحت الصور.">
        <textarea
          className={textarea}
          value={description}
          maxLength={4000}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>
      {save.error && <Alert>{errorText(save.error)}</Alert>}
      <div className="flex flex-wrap gap-2">
        {listing.isPublished ? (
          <>
            <Button disabled={save.isPending} onClick={() => save.mutate(true)}>
              حفظ
            </Button>
            <Button
              variant="secondary"
              disabled={save.isPending}
              onClick={() => save.mutate(false)}
            >
              إخفاء من المتجر
            </Button>
          </>
        ) : (
          <Button disabled={save.isPending} onClick={() => save.mutate(true)}>
            نشر في المتجر
          </Button>
        )}
      </div>
    </div>
  );
}
