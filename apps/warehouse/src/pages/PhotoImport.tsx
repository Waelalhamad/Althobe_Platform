import { Alert, Button, Card, PageTitle } from '@althobe/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useRef, useState, type DragEvent } from 'react';
import { api, type Photo, type Product } from '../api';
import { errorText } from '../format';
import { PAGES } from '../help';
import { photoSrc, shrinkPhoto } from '../photo';
import { inOrder, shotOf, type Shot } from '../photo-names';
import { modeQuery, productsQuery } from '../queries';
import { useWorking } from '../update';
import { useCatalogueRefresh } from './catalogue-parts';

// صور المنتجات دفعة وحدة (ADR-033): a folder of photos named by product code goes to the right
// products by itself: THW-2P-MA-…-BTR-main.jpg. Each is shrunk here before it leaves, and the server
// keeps the file's name, so stopping, closing the page or sending the folder again loses nothing.

/** Every file under what was dropped, folders inside folders too. */
async function filesOf(event: DragEvent): Promise<File[]> {
  const out: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      out.push(
        await new Promise<File>((resolve, reject) =>
          (entry as FileSystemFileEntry).file(resolve, reject),
        ),
      );
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // A folder is read a hundred files at a time, until it gives none.
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      if (some.length === 0) return;
      for (const e of some) await walk(e);
    }
  };
  const entries = [...event.dataTransfer.items].map((i) => i.webkitGetAsEntry());
  for (const e of entries) if (e) await walk(e);
  return out;
}

interface Sent {
  product: Product;
  photos: Photo[];
}

export function PhotoImportPage() {
  const { data: mode } = useQuery(modeQuery);
  const { data: products } = useQuery(productsQuery());
  const { data: already } = useQuery({ queryKey: ['photo-files'], queryFn: api.photoFiles });
  const queryClient = useQueryClient();
  const refresh = useCatalogueRefresh();
  const input = useRef<HTMLInputElement>(null);
  const stop = useRef(false);
  const [files, setFiles] = useState<File[]>([]);
  const [reading, setReading] = useState(false);
  const [all, setAll] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<{ name: string; why: string }[]>([]);
  const [sent, setSent] = useState<Sent[]>([]);
  useWorking(progress !== null);

  const byCode = new Map((products ?? []).map((p) => [p.code.toUpperCase(), p]));
  const have = new Set((already ?? []).map((f) => `${f.productId} ${f.sourceName}`));
  const groups = new Map<string, (Shot & { file: File })[]>();
  const unknown = new Set<string>();
  let odd = 0;
  let colour = 0;
  for (const file of files) {
    const shot = shotOf(file.name);
    if (!shot) {
      if (file.type.startsWith('image/')) odd++;
      continue;
    }
    // A white card held up for the colour: for the photographer, not for the shop.
    if (shot.shows === 'ref') {
      colour++;
      continue;
    }
    if (!byCode.has(shot.code)) {
      unknown.add(shot.code);
      continue;
    }
    groups.set(shot.code, [...(groups.get(shot.code) ?? []), { ...shot, file }]);
  }
  const jobs = [...groups].flatMap(([code, shots]) => {
    const product = byCode.get(code)!;
    return [...shots]
      .sort(inOrder)
      .slice(0, all ? undefined : 2)
      .filter((s) => !have.has(`${product.id} ${s.file.name}`))
      .map((shot) => ({ product, shot }));
  });

  const run = async () => {
    stop.current = false;
    setFailed([]);
    setSent([]);
    setProgress({ done: 0, total: jobs.length });
    let done = 0;
    for (const { product, shot } of jobs) {
      if (stop.current) break;
      try {
        const small = await shrinkPhoto(shot.file);
        const photo = await api.uploadPhoto(product.id, { ...small, sourceName: shot.file.name });
        setSent((list) => {
          const at = list.findIndex((s) => s.product.id === product.id);
          return at === -1
            ? [...list, { product, photos: [photo] }]
            : list.map((s, i) => (i === at ? { ...s, photos: [...s.photos, photo] } : s));
        });
      } catch (error) {
        setFailed((list) => [...list, { name: shot.file.name, why: errorText(error) }]);
      }
      setProgress({ done: ++done, total: jobs.length });
    }
    setProgress(null);
    await queryClient.invalidateQueries({ queryKey: ['photo-files'] });
    await refresh();
  };

  if (mode && !mode.photos) {
    return <Alert tone="warn">الصور غير مفعّلة على هذا الخادم.</Alert>;
  }
  const loading = !products || !already;
  return (
    <>
      <PageTitle intro={PAGES.photoImport}>صور المنتجات دفعة وحدة</PageTitle>

      {!progress && (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            setReading(true);
            void filesOf(e)
              .then(setFiles)
              .finally(() => setReading(false));
          }}
          className="mb-4 flex min-h-56 flex-col items-center justify-center gap-3 rounded-2xl border-4 border-dashed border-mauve bg-white p-6 text-center"
        >
          <div className="text-2xl font-bold">اسحب مجلد الصور لهون</div>
          <div className="text-ink-muted">
            كل صورة اسمها كود المنتج، مثل{' '}
            <span dir="ltr">THW-2P-MA-GU-ZAH-FK-RAY-BTR-main.jpg</span>
          </div>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-label="مجلد الصور"
            // Not in React's types: chooses a folder with everything in it.
            {...({ webkitdirectory: '' } as object)}
            onChange={(e) => setFiles([...(e.target.files ?? [])])}
          />
          <Button size="lg" disabled={reading} onClick={() => input.current?.click()}>
            {reading ? 'عم نقرا المجلد…' : 'أو اختار المجلد'}
          </Button>
        </div>
      )}

      {files.length > 0 && !progress && (
        <Card className="mb-4 flex flex-col gap-3">
          {loading ? (
            <p className="text-ink-muted">جارٍ التحميل…</p>
          ) : (
            <>
              <div className="tabular text-xl font-bold">
                {jobs.length > 0
                  ? `${jobs.length} صورة جاهزة لـ ${new Set(jobs.map((j) => j.product.id)).size} منتج`
                  : 'ما في صور جديدة: كلها مرفوعة قبل، أو أكوادها مو موجودة.'}
              </div>
              <label className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  className="size-5 accent-brand"
                  checked={all}
                  onChange={(e) => setAll(e.target.checked)}
                />
                ارفع كل الصور (ياقة وكم وسحّاب). بدونها منرفع أول صورتين لكل منتج، وبتخلص أسرع.
              </label>
              {colour > 0 && (
                <p className="tabular text-ink-muted">
                  {colour} صورة ref تركناها: هي لضبط اللون بس.
                </p>
              )}
              {odd > 0 && (
                <p className="tabular text-ink-muted">{odd} صورة اسمها مو بهالشكل، فتركناها.</p>
              )}
              {unknown.size > 0 && (
                <details>
                  <summary className="tabular cursor-pointer font-bold text-warn">
                    {unknown.size} كود مو موجود بالسيستم
                  </summary>
                  <p dir="ltr" className="mt-2 text-sm">
                    {[...unknown].join(', ')}
                  </p>
                </details>
              )}
              <Button
                size="lg"
                className="self-start"
                disabled={jobs.length === 0}
                onClick={() => void run()}
              >
                ارفع الصور
              </Button>
            </>
          )}
        </Card>
      )}

      {progress && (
        <Card className="mb-4 flex flex-col gap-3">
          <div className="tabular text-xl font-bold">
            {progress.done} من {progress.total}
          </div>
          <div className="h-4 overflow-hidden rounded-full bg-blush">
            <div
              className="h-full bg-brand"
              style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }}
            />
          </div>
          <p className="text-ink-muted">
            خلّي الصفحة مفتوحة. إذا انقطعت، ارجع اسحب نفس المجلد وبيكمّل من وين وقف.
          </p>
          <Button
            variant="secondary"
            className="self-start"
            onClick={() => {
              stop.current = true;
            }}
          >
            وقّف
          </Button>
        </Card>
      )}

      {failed.length > 0 && (
        <div className="mb-4">
          <Alert>
            <div className="tabular">
              {failed.length} صورة ما انرفعت: {failed[0]!.why}. اسحب المجلد مرة تانية لتنرفع لحالها.
            </div>
          </Alert>
        </div>
      )}

      {sent.length > 0 && (
        <>
          <h2 className="mb-1 text-lg font-bold">راجع الصورة الرئيسية</h2>
          <p className="mb-3 text-ink-muted">
            إذا الصورة فيها ورقة بيضا أو مو واضحة، اكبس على الصورة التانية لتصير هي الرئيسية.
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {sent.map((s) => (
              <Review key={s.product.id} sent={s} onChanged={refresh} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** A product's new photos: the first is what the till shows; a tap on another puts it first. */
function Review({ sent, onChanged }: { sent: Sent; onChanged: () => Promise<unknown> }) {
  const [main, setMain] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const first = main ?? sent.photos[0]!.id;
  const choose = (id: string) => {
    if (id === first) return;
    api
      .updatePhoto(id, { move: 'first' })
      .then(async () => {
        setMain(id);
        setError(null);
        await onChanged();
      })
      .catch((e: unknown) => setError(errorText(e)));
  };
  const others = sent.photos.filter((p) => p.id !== first);
  return (
    <Card className="flex flex-col gap-2 p-2">
      <img
        src={photoSrc(first)}
        alt=""
        loading="lazy"
        className="aspect-[3/4] w-full rounded-lg bg-blush object-cover object-top"
      />
      <div className="flex gap-2 overflow-x-auto">
        {others.map((p) => (
          <button key={p.id} type="button" aria-label="خليها الرئيسية" onClick={() => choose(p.id)}>
            <img
              src={photoSrc(p.id)}
              alt=""
              loading="lazy"
              className="h-16 w-12 rounded border-2 border-stone object-cover object-top hover:border-brand"
            />
          </button>
        ))}
      </div>
      <Link
        to="/products/$productId"
        params={{ productId: sent.product.id }}
        className="text-sm font-medium text-brand"
      >
        {sent.product.category.nameAr} · {sent.product.title}
      </Link>
      {error && <p className="text-sm text-bad">{error}</p>}
    </Card>
  );
}
