import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageTitle,
  Select,
  useToast,
} from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, type Shelf } from '../api';
import { errorText, normalizeDigits } from '../format';
import { PAGES } from '../help';
import { locationsQuery, shelvesQuery } from '../queries';

/**
 * «الرفوف» (ADR-025): each location's fixed list of shelves, numbered aisle-cabinet-shelf(-slot):
 * «A-2-3». Made here by the owner (admin.locations.write); staff then choose from it on «الأرصدة».
 */
export function ShelvesPage() {
  const { data: locations = [] } = useQuery(locationsQuery);
  const places = locations.filter((l) => l.kind !== 'TRANSIT');
  const [picked, setPicked] = useState('');
  const locationId = picked || places[0]?.id || '';
  const { data: shelves = [], isLoading } = useQuery({
    ...shelvesQuery(locationId),
    enabled: Boolean(locationId),
  });
  const [showHidden, setShowHidden] = useState(false);
  const shown = shelves.filter((x) => showHidden || x.isActive);
  // One heading per aisle: «الممر A».
  const aisles = [...new Set(shown.map((x) => x.code.split('-')[0]!))];

  return (
    <>
      <PageTitle intro={PAGES.shelves}>الرفوف</PageTitle>
      <Card className="mb-4 grid gap-3 md:grid-cols-3">
        <Field label="المكان">
          <Select value={locationId} onChange={(e) => setPicked(e.target.value)}>
            {places.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <p className="self-end text-sm text-ink-muted md:col-span-2">
          {shelves.filter((x) => x.isActive).length} رف ·{' '}
          {shelves.reduce((n, x) => n + x.productCount, 0)} منتج عليها
        </p>
      </Card>

      {locationId && (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          <Generate locationId={locationId} />
          <AddOne locationId={locationId} />
        </div>
      )}

      {!isLoading && shelves.length === 0 ? (
        <EmptyState title="ما في رفوف بهالمكان لسا">
          رقّمها مرة وحدة من «ترقيم الرفوف» فوق، وبعدها الموظفين بيختاروا منها بـ«الأرصدة».
        </EmptyState>
      ) : (
        <>
          <label className="mb-2 flex items-center gap-2 text-sm text-ink-muted">
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(e) => setShowHidden(e.target.checked)}
            />
            اعرض المخفية كمان
          </label>
          <div className="grid gap-4">
            {aisles.map((aisle) => (
              <Card key={aisle}>
                <h2 className="mb-3 text-lg font-bold">الممر {aisle}</h2>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {shown
                    .filter((x) => x.code.split('-')[0] === aisle)
                    .map((x) => (
                      <ShelfRow key={x.id} shelf={x} locationId={locationId} />
                    ))}
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </>
  );
}

const count = (text: string) => {
  const n = Number(normalizeDigits(text.trim()));
  return Number.isInteger(n) && n >= 0 ? n : NaN;
};

/** Numbers a location's shelves in one go; run again with more to add, nothing is doubled. */
function Generate({ locationId }: { locationId: string }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [aisles, setAisles] = useState('1');
  const [cabinets, setCabinets] = useState('');
  const [shelves, setShelves] = useState('');
  const [slots, setSlots] = useState('0');
  const n = {
    aisles: count(aisles),
    cabinets: count(cabinets),
    shelves: count(shelves),
    slots: count(slots),
  };
  const ready =
    n.aisles >= 1 && n.aisles <= 26 && n.cabinets >= 1 && n.shelves >= 1 && n.slots >= 0;
  const total = ready ? n.aisles * n.cabinets * n.shelves * Math.max(n.slots, 1) : 0;
  const last = ready
    ? `${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[n.aisles - 1]}-${n.cabinets}-${n.shelves}${n.slots ? `-${n.slots}` : ''}`
    : '';
  const save = useMutation({
    mutationFn: async () => api.generateShelves({ locationId, ...n }),
    onSuccess: async (list) => {
      queryClient.setQueryData(shelvesQuery(locationId).queryKey, list);
      await queryClient.invalidateQueries({ queryKey: ['shelves', locationId] });
      toast(`صار بالمكان ${list.length} رف`);
    },
  });
  return (
    <Card>
      <h2 className="mb-1 font-bold">ترقيم الرفوف</h2>
      <p className="mb-3 text-sm text-ink-muted">
        كل رف بياخد رقم: الممر - الخزانة - الرف (- الخانة). مثلاً A-2-3 يعني الممر A، الخزانة 2،
        الرف 3. إذا رجعت رقّمت بأعداد أكبر، بينضاف الناقص بس وما بيتكرر شي.
      </p>
      <form
        className="grid grid-cols-2 gap-3 sm:grid-cols-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="كم ممر" hint="A، B، C…">
          <Input
            dir="ltr"
            inputMode="numeric"
            value={aisles}
            onChange={(e) => setAisles(e.target.value)}
          />
        </Field>
        <Field label="خزائن بكل ممر">
          <Input
            dir="ltr"
            inputMode="numeric"
            value={cabinets}
            onChange={(e) => setCabinets(e.target.value)}
          />
        </Field>
        <Field label="رفوف بكل خزانة">
          <Input
            dir="ltr"
            inputMode="numeric"
            value={shelves}
            onChange={(e) => setShelves(e.target.value)}
          />
        </Field>
        <Field label="خانات بكل رف" hint="0 إذا ما في">
          <Input
            dir="ltr"
            inputMode="numeric"
            value={slots}
            onChange={(e) => setSlots(e.target.value)}
          />
        </Field>
        <div className="col-span-2 flex flex-wrap items-center gap-3 sm:col-span-4">
          <Button type="submit" disabled={!ready || save.isPending}>
            رقّم
          </Button>
          {ready && (
            <span className="text-sm text-ink-muted">
              {total} رف: من A-1-1{n.slots ? '-1' : ''} لـ {last}
            </span>
          )}
        </div>
      </form>
      {save.error && (
        <div className="mt-3">
          <Alert>{errorText(save.error)}</Alert>
        </div>
      )}
    </Card>
  );
}

/** One shelf by hand, for a place that does not follow the numbering. */
function AddOne({ locationId }: { locationId: string }) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const save = useMutation({
    mutationFn: async () => api.addShelf({ locationId, code, label }),
    onSuccess: (list) => {
      queryClient.setQueryData(shelvesQuery(locationId).queryKey, list);
      setCode('');
      setLabel('');
    },
  });
  return (
    <Card>
      <h2 className="mb-1 font-bold">رف لحاله</h2>
      <p className="mb-3 text-sm text-ink-muted">
        لمكان ما بيمشي عالترقيم، متل الواجهة أو المستودع الصغير. أحرف إنكليزية وأرقام بس.
      </p>
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="الرقم">
          <Input
            dir="ltr"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="W-1"
          />
        </Field>
        <Field label="شو عليه (اختياري)">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="الواجهة" />
        </Field>
        <div className="flex items-end">
          <Button type="submit" disabled={!code.trim() || save.isPending}>
            ضيف
          </Button>
        </div>
      </form>
      {save.error && (
        <div className="mt-3">
          <Alert>{errorText(save.error)}</Alert>
        </div>
      )}
    </Card>
  );
}

/** A shelf: what it holds (a word), how many products are on it, hide or bring back. */
function ShelfRow({ shelf, locationId }: { shelf: Shelf; locationId: string }) {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(shelf.label ?? '');
  const save = useMutation({
    mutationFn: async (patch: { label?: string | null; isActive?: boolean }) =>
      api.updateShelf(shelf.id, patch),
    onSuccess: (list) => queryClient.setQueryData(shelvesQuery(locationId).queryKey, list),
  });
  return (
    <div
      className={`flex flex-wrap items-center gap-2 rounded-lg border border-stone/70 p-2 ${shelf.isActive ? '' : 'opacity-50'}`}
    >
      <span dir="ltr" className="tabular w-20 font-bold">
        {shelf.code}
      </span>
      <Input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() =>
          label.trim() !== (shelf.label ?? '') && save.mutate({ label: label.trim() || null })
        }
        placeholder="شو عليه"
        className="min-w-0 flex-1"
      />
      <span className="text-sm text-ink-muted">{shelf.productCount} منتج</span>
      <Button
        variant="ghost"
        disabled={save.isPending || (shelf.isActive && shelf.productCount > 0)}
        title={shelf.isActive && shelf.productCount > 0 ? 'نزّل المنتجات عنه أول' : undefined}
        onClick={() => save.mutate({ isActive: !shelf.isActive })}
      >
        {shelf.isActive ? 'خبّي' : 'رجّع'}
      </Button>
      {save.error && <span className="w-full text-sm text-bad">{errorText(save.error)}</span>}
    </div>
  );
}
