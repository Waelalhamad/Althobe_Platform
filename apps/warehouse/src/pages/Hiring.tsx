import {
  Alert,
  Button,
  Card,
  Chip,
  EmptyState,
  Field,
  Input,
  PageTitle,
  Select,
  useToast,
} from '@althobe/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  api,
  type ApplicationStatus,
  type ConfigurableField,
  type FieldMode,
  type Job,
  type JobApplication,
  type JobInput,
  type JobQuestion,
  type JobStatus,
} from '../api';
import { APPLICATION_STATUS, EDUCATION, errorText, JOB_STATUS, WORK_TYPE } from '../format';
import { PAGES } from '../help';
import { modeQuery } from '../queries';

const STATUSES = Object.keys(APPLICATION_STATUS) as ApplicationStatus[];
const STATUS_TONE: Record<ApplicationStatus, string> = {
  NEW: 'bg-brand text-white',
  REVIEWING: 'bg-warn-soft text-warn',
  INTERVIEW: 'bg-blush text-brand',
  ACCEPTED: 'bg-ok-soft text-ok',
  REJECTED: 'bg-stone/40 text-ink-muted',
};
const textarea =
  'w-full rounded-lg border border-stone bg-white px-3 py-2 outline-none focus:border-brand focus:ring-2 focus:ring-blush';
const dateTime = new Intl.DateTimeFormat('ar-SY-u-nu-latn', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Damascus',
});

function StatusBadge({ status }: { status: ApplicationStatus }) {
  return (
    <span className={`rounded-full px-3 py-1 text-sm font-semibold ${STATUS_TONE[status]}`}>
      {APPLICATION_STATUS[status]}
    </span>
  );
}

/** The careers page's address: its own domain once set, else /jobs/ on this server. */
function useCareersUrl(): string {
  const { data: mode } = useQuery(modeQuery);
  const url = mode?.careersUrl ?? '/jobs/';
  return url.startsWith('/') ? `${window.location.origin}${url}` : url;
}

/**
 * التوظيف لكشخة (ADR-023): the applications that came from the careers page, and the jobs
 * published there. Applications are personal data: only hiring.manage reaches this page.
 */
export function HiringPage() {
  const [tab, setTab] = useState<'applications' | 'jobs'>('applications');
  const careersUrl = useCareersUrl();
  return (
    <>
      <PageTitle
        intro={PAGES.hiring}
        actions={
          <a href={careersUrl} target="_blank" rel="noopener" className="text-brand underline">
            صفحة الوظائف للناس ←
          </a>
        }
      >
        التوظيف
      </PageTitle>
      <div className="mb-4 flex gap-2">
        <Chip selected={tab === 'applications'} onClick={() => setTab('applications')}>
          الطلبات
        </Chip>
        <Chip selected={tab === 'jobs'} onClick={() => setTab('jobs')}>
          الوظائف
        </Chip>
      </div>
      {tab === 'applications' ? <Applications /> : <Jobs />}
    </>
  );
}

/** A filter typed on one of the chosen job's questions: a number range, or one answer. */
type AnswerFilter = { min: string; max: string; equals: string };

function answerFilters(job: Job | undefined, typed: Record<string, AnswerFilter>): string {
  if (!job) return '';
  const num = (t: string) => (t.trim() && Number.isFinite(Number(t)) ? Number(t) : undefined);
  const list = job.questions.flatMap((q) => {
    const f = typed[q.id];
    if (!f) return [];
    const filter = {
      question: q.id,
      ...(q.type === 'NUMBER' && num(f.min) !== undefined ? { min: num(f.min) } : {}),
      ...(q.type === 'NUMBER' && num(f.max) !== undefined ? { max: num(f.max) } : {}),
      ...(q.type === 'CHOICE' && f.equals ? { equals: f.equals } : {}),
      ...(q.type === 'YES_NO' && f.equals ? { equals: f.equals === 'yes' } : {}),
    };
    return Object.keys(filter).length > 1 ? [filter] : [];
  });
  return list.length ? JSON.stringify(list) : '';
}

/** A short answer: «182», «L», «نعم». */
function answerText(v: string | number | boolean | undefined): string | null {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 'نعم' : 'لا';
  return String(v);
}

function Applications() {
  const [jobId, setJobId] = useState('');
  const [status, setStatus] = useState<ApplicationStatus | ''>('');
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState<Record<string, AnswerFilter>>({});
  const { data: jobs = [] } = useQuery({ queryKey: ['jobs'], queryFn: api.jobs });
  const job = jobs.find((j) => j.id === jobId);
  // Answers mean something only within one job: its filters go when the job changes.
  useEffect(() => setTyped({}), [jobId]);
  const params = { jobId, status, q: q.trim(), answers: answerFilters(job, typed) };
  const filterable = (job?.questions ?? []).filter((x) =>
    ['NUMBER', 'CHOICE', 'YES_NO'].includes(x.type),
  );
  const shortAnswers = filterable.slice(0, 4);
  const setFilter = (id: string, patch: Partial<AnswerFilter>) =>
    setTyped((t) => ({ ...t, [id]: { min: '', max: '', equals: '', ...t[id], ...patch } }));
  const { data: list = [], isLoading } = useQuery({
    queryKey: ['applications', params],
    queryFn: async () => api.applications(params),
  });

  return (
    <>
      <Card className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-48">
          <Field label="الوظيفة">
            <Select value={jobId} onChange={(e) => setJobId(e.target.value)}>
              <option value="">كل الوظائف</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="w-44">
          <Field label="الحالة">
            <Select
              value={status}
              onChange={(e) => setStatus(e.target.value as ApplicationStatus | '')}
            >
              <option value="">الكل</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {APPLICATION_STATUS[s]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="min-w-56 flex-1">
          <Field label="بحث">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="الاسم، الهاتف، المدينة، أو رقم الطلب"
            />
          </Field>
        </div>
        {filterable.length > 0 && (
          <div className="flex w-full flex-wrap items-end gap-3 border-t border-stone/60 pt-3">
            {filterable.map((x) => (
              <div key={x.id} className={x.type === 'NUMBER' ? 'w-52' : 'w-40'}>
                <Field label={x.label}>
                  {x.type === 'NUMBER' ? (
                    <div className="flex items-center gap-1">
                      <Input
                        dir="ltr"
                        inputMode="numeric"
                        placeholder="من"
                        value={typed[x.id]?.min ?? ''}
                        onChange={(e) => setFilter(x.id, { min: e.target.value })}
                      />
                      <Input
                        dir="ltr"
                        inputMode="numeric"
                        placeholder="لـ"
                        value={typed[x.id]?.max ?? ''}
                        onChange={(e) => setFilter(x.id, { max: e.target.value })}
                      />
                    </div>
                  ) : (
                    <Select
                      value={typed[x.id]?.equals ?? ''}
                      onChange={(e) => setFilter(x.id, { equals: e.target.value })}
                    >
                      <option value="">الكل</option>
                      {(x.type === 'YES_NO'
                        ? [
                            ['yes', 'نعم'],
                            ['no', 'لا'],
                          ]
                        : (x.options ?? []).map((o) => [o, o])
                      ).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              </div>
            ))}
          </div>
        )}
      </Card>

      {!isLoading && list.length === 0 ? (
        <EmptyState title="ما في طلبات">
          {jobs.some((j) => j.status === 'OPEN')
            ? 'الطلبات بتطلع هون أول ما حدا يقدّم من صفحة الوظائف.'
            : 'انشر وظيفة من «الوظائف»، وبعدها الناس بتقدر تقدّم عليها.'}
        </EmptyState>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-start">
            <thead className="border-b border-stone text-sm text-ink-muted">
              <tr>
                <th className="p-3 text-start">#</th>
                <th className="w-16 p-3" />
                <th className="p-3 text-start">الاسم</th>
                <th className="p-3 text-start">الوظيفة</th>
                <th className="p-3 text-start">العمر</th>
                <th className="p-3 text-start">المدينة</th>
                {shortAnswers.length > 0 ? (
                  <th className="p-3 text-start">
                    {shortAnswers.map((x) => x.label.replace(/\s*\(.*\)$/, '')).join(' · ')}
                  </th>
                ) : (
                  <th className="p-3 text-start">الخبرة</th>
                )}
                <th className="p-3 text-start">الحالة</th>
                <th className="p-3 text-start">وصل</th>
              </tr>
            </thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id} className="border-b border-stone/60 last:border-0 hover:bg-blush/40">
                  <td className="tabular p-3">{a.number}</td>
                  <td className="p-2">
                    {a.photos[0] && (
                      <Link
                        to="/hiring/applications/$applicationId"
                        params={{ applicationId: a.id }}
                      >
                        <img
                          src={api.applicationPhotoUrl(a.id, a.photos[0].id)}
                          alt=""
                          loading="lazy"
                          className="size-12 rounded-lg object-cover"
                        />
                      </Link>
                    )}
                  </td>
                  <td className="p-3 font-semibold">
                    <Link
                      to="/hiring/applications/$applicationId"
                      params={{ applicationId: a.id }}
                      className="text-brand hover:underline"
                    >
                      {a.fullName}
                    </Link>
                    {a.hasCv && <span className="ms-2 text-sm text-ink-muted">📎</span>}
                  </td>
                  <td className="p-3">{a.job.title}</td>
                  <td className="tabular p-3">{a.age}</td>
                  <td className="p-3">{a.city}</td>
                  {shortAnswers.length > 0 ? (
                    <td className="tabular p-3">
                      {shortAnswers.map((x) => answerText(a.answers[x.id]) ?? '—').join(' · ')}
                    </td>
                  ) : (
                    <td className="p-3">{years(a.experienceYears)}</td>
                  )}
                  <td className="p-3">
                    <StatusBadge status={a.status} />
                  </td>
                  <td className="p-3 text-sm text-ink-muted">
                    {dateTime.format(new Date(a.createdAt))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function years(n: number | null): string {
  if (n === null) return '—';
  if (n === 0) return 'بدون خبرة';
  if (n === 1) return 'سنة';
  if (n === 2) return 'سنتين';
  return `${n} سنين`;
}

// ─── Jobs ────────────────────────────────────────────────────────────────────────────────────

function Jobs() {
  const { data: jobs = [], isLoading } = useQuery({ queryKey: ['jobs'], queryFn: api.jobs });
  const [editing, setEditing] = useState<Job | 'new' | null>(null);

  return (
    <>
      {editing ? (
        <JobForm job={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />
      ) : (
        <div className="mb-4">
          <Button onClick={() => setEditing('new')}>+ وظيفة جديدة</Button>
        </div>
      )}
      {!isLoading && jobs.length === 0 && !editing && (
        <EmptyState title="ما في وظائف لسا">
          اكتب أول وظيفة، وانشرها لتطلع على صفحة الوظائف.
        </EmptyState>
      )}
      <div className="grid gap-3">
        {jobs.map((j) => (
          <JobCard key={j.id} job={j} onEdit={() => setEditing(j)} />
        ))}
      </div>
    </>
  );
}

function JobCard({ job, onEdit }: { job: Job; onEdit: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const careersUrl = useCareersUrl();
  // The job's own link, for an advert: its address when it has one, else its id.
  const link = `${careersUrl.replace(/\/$/, '')}/${job.slug ?? job.id}`;
  const status = useMutation({
    mutationFn: async (next: JobStatus) => api.setJobStatus(job.id, next),
    onSuccess: async (j) => {
      await queryClient.invalidateQueries({ queryKey: ['jobs'] });
      toast(j.status === 'OPEN' ? `نُشرت «${j.title}»` : `«${j.title}»: ${JOB_STATUS[j.status]}`);
    },
  });
  const tone =
    job.status === 'OPEN'
      ? 'bg-ok-soft text-ok'
      : job.status === 'DRAFT'
        ? 'bg-warn-soft text-warn'
        : 'bg-stone/40 text-ink-muted';

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold">{job.title}</h2>
            <span className={`rounded-full px-3 py-0.5 text-sm font-semibold ${tone}`}>
              {JOB_STATUS[job.status]}
            </span>
          </div>
          <p className="text-ink-muted">
            {job.place} · {WORK_TYPE[job.workType]}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <a
              href={link}
              target="_blank"
              rel="noopener"
              dir="ltr"
              className="text-brand underline"
            >
              {link.replace(/^https?:\/\//, '')}
            </a>
            <button
              type="button"
              className="text-ink-muted hover:text-brand"
              onClick={() =>
                void navigator.clipboard.writeText(link).then(() => toast('انسخ الرابط'))
              }
            >
              نسخ
            </button>
            {job.status !== 'OPEN' && (
              <span className="text-ink-muted">(ما بيفتح للناس قبل النشر)</span>
            )}
          </p>
          <p className="mt-1 text-sm">
            {job.questions.length > 0 && <>{job.questions.length} سؤال خاص · </>}
            {job.counts.total} طلب
            {job.counts.NEW > 0 && (
              <span className="font-semibold text-brand"> · {job.counts.NEW} جديد</span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {job.status !== 'OPEN' && (
            <Button disabled={status.isPending} onClick={() => status.mutate('OPEN')}>
              {job.status === 'CLOSED' ? 'افتحها من جديد' : 'انشر'}
            </Button>
          )}
          {job.status === 'OPEN' && (
            <Button
              variant="secondary"
              disabled={status.isPending}
              onClick={() => status.mutate('CLOSED')}
            >
              سكّرها
            </Button>
          )}
          <Button variant="ghost" onClick={onEdit}>
            تعديل
          </Button>
        </div>
      </div>
      {status.error && (
        <div className="mt-3">
          <Alert>{errorText(status.error)}</Alert>
        </div>
      )}
    </Card>
  );
}

/** The standard fields a job may ask differently, in the order of the careers form. */
const FIELDS: { field: ConfigurableField; label: string; usual: FieldMode }[] = [
  { field: 'whatsapp', label: 'رقم واتساب', usual: 'OPTIONAL' },
  { field: 'email', label: 'الإيميل', usual: 'OPTIONAL' },
  { field: 'education', label: 'المؤهل الدراسي', usual: 'REQUIRED' },
  { field: 'experienceYears', label: 'سنين الخبرة', usual: 'REQUIRED' },
  { field: 'currentlyWorking', label: 'عم يشتغل هلق؟', usual: 'REQUIRED' },
  { field: 'experience', label: 'الخبرات السابقة', usual: 'OPTIONAL' },
  { field: 'skills', label: 'المهارات', usual: 'OPTIONAL' },
  { field: 'expectedSalary', label: 'الراتب المتوقع', usual: 'OPTIONAL' },
  { field: 'availableFrom', label: 'إيمت بيقدر يبلّش', usual: 'OPTIONAL' },
  { field: 'cv', label: 'السيرة الذاتية', usual: 'OPTIONAL' },
  { field: 'message', label: 'كلمة إلنا', usual: 'OPTIONAL' },
];
const MODE_LABEL: Record<FieldMode, string> = {
  REQUIRED: 'إجباري',
  OPTIONAL: 'اختياري',
  HIDDEN: 'مخفي',
};
const QUESTION_TYPE: Record<JobQuestion['type'], string> = {
  TEXT: 'نص قصير',
  NUMBER: 'رقم',
  CHOICE: 'اختيار من قائمة',
  YES_NO: 'نعم / لا',
  PHOTOS: 'صورة أو صور',
};

/** A question id: made once, kept through every edit (answers are stored by it). */
const newQuestionId = () => Math.random().toString(36).slice(2, 10).padEnd(6, '0');

/** A question as typed: numbers and choices as text until saved. */
type QuestionDraft = Omit<JobQuestion, 'min' | 'max' | 'options' | 'hint'> & {
  hint: string;
  min: string;
  max: string;
  options: string;
};

const toDraft = (q: JobQuestion): QuestionDraft => ({
  id: q.id,
  label: q.label,
  type: q.type,
  required: q.required,
  hint: q.hint ?? '',
  min: q.min === undefined ? '' : String(q.min),
  max: q.max === undefined ? '' : String(q.max),
  options: (q.options ?? []).join('\n'),
});

function fromDraft(d: QuestionDraft): JobQuestion {
  const num = (t: string) => (t.trim() === '' ? undefined : Number(t.trim()));
  return {
    id: d.id,
    label: d.label.trim(),
    type: d.type,
    required: d.required,
    ...(d.hint.trim() ? { hint: d.hint.trim() } : {}),
    ...(d.type === 'NUMBER' || d.type === 'PHOTOS'
      ? {
          ...(num(d.min) !== undefined ? { min: num(d.min) } : {}),
          ...(num(d.max) !== undefined ? { max: num(d.max) } : {}),
        }
      : {}),
    ...(d.type === 'CHOICE'
      ? {
          options: d.options
            .split(/[\n،,/]/)
            .map((o) => o.trim())
            .filter(Boolean),
        }
      : {}),
  };
}

function JobForm({ job, onDone }: { job?: Job; onDone: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const careersUrl = useCareersUrl();
  const [form, setForm] = useState<Omit<JobInput, 'questions'>>({
    title: job?.title ?? '',
    place: job?.place ?? '',
    workType: job?.workType ?? 'FULL_TIME',
    description: job?.description ?? '',
    requirements: job?.requirements ?? '',
    slug: job?.slug ?? '',
    // Only what differs from the usual is kept.
    fieldModes: Object.fromEntries(
      FIELDS.filter((f) => job && job.fieldModes[f.field] !== f.usual).map((f) => [
        f.field,
        job!.fieldModes[f.field],
      ]),
    ),
    successMessage: job?.successMessage ?? '',
  });
  const [questions, setQuestions] = useState<QuestionDraft[]>((job?.questions ?? []).map(toDraft));
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const modeOf = (f: (typeof FIELDS)[number]) => form.fieldModes[f.field] ?? f.usual;
  const setMode = (f: (typeof FIELDS)[number], mode: FieldMode) =>
    set({
      fieldModes: Object.fromEntries(
        Object.entries({ ...form.fieldModes, [f.field]: mode }).filter(
          ([field, m]) => FIELDS.find((x) => x.field === field)?.usual !== m,
        ),
      ),
    });
  const body = (): JobInput => ({ ...form, questions: questions.map(fromDraft) });
  const save = useMutation({
    mutationFn: async () => (job ? api.updateJob(job.id, body()) : api.createJob(body())),
    onSuccess: async (j) => {
      await queryClient.invalidateQueries({ queryKey: ['jobs'] });
      toast(job ? `تم حفظ «${j.title}»` : `انحفظت «${j.title}» كمسودة. انشرها لتطلع للناس.`);
      onDone();
    },
  });
  const ready =
    form.title.trim() &&
    form.place.trim() &&
    form.description.trim() &&
    questions.every((q) => q.label.trim());
  const slugPreview = `${careersUrl.replace(/\/$/, '')}/${form.slug.trim().toLowerCase() || '…'}`;

  return (
    <Card className="mb-4">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-3 sm:grid-cols-3"
      >
        <Field label="اسم الوظيفة" hint="مثل: بائع في المتجر">
          <Input value={form.title} onChange={(e) => set({ title: e.target.value })} required />
        </Field>
        <Field label="المكان" hint="مثل: دمشق — متجر كشخة">
          <Input value={form.place} onChange={(e) => set({ place: e.target.value })} required />
        </Field>
        <Field label="الدوام">
          <Select
            value={form.workType}
            onChange={(e) => set({ workType: e.target.value as JobInput['workType'] })}
          >
            <option value="FULL_TIME">{WORK_TYPE.FULL_TIME}</option>
            <option value="PART_TIME">{WORK_TYPE.PART_TIME}</option>
          </Select>
        </Field>
        <div className="sm:col-span-3">
          <Field label="شو الشغل" hint="المهام، ساعات الدوام، وأي شي بيهم المتقدّم">
            <textarea
              className={textarea}
              rows={5}
              value={form.description}
              onChange={(e) => set({ description: e.target.value })}
              required
            />
          </Field>
        </div>
        <div className="sm:col-span-3">
          <Field label="الشروط (اختياري)" hint="كل شرط على سطر">
            <textarea
              className={textarea}
              rows={4}
              value={form.requirements}
              onChange={(e) => set({ requirements: e.target.value })}
            />
          </Field>
        </div>
        <Field
          label="رابط الوظيفة (اختياري)"
          hint={`أحرف إنكليزية وأرقام و-، مثل model. الرابط: ${slugPreview}`}
        >
          <Input
            dir="ltr"
            value={form.slug}
            onChange={(e) => set({ slug: e.target.value })}
            placeholder="model"
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="رسالة بعد التقديم (اختياري)" hint="بتطلع للمتقدّم بدل الرسالة العادية">
            <textarea
              className={textarea}
              rows={2}
              value={form.successMessage}
              onChange={(e) => set({ successMessage: e.target.value })}
            />
          </Field>
        </div>

        <div className="sm:col-span-3">
          <h3 className="mt-2 mb-2 font-bold">الحقول الأساسية بهالوظيفة</h3>
          <p className="mb-2 text-sm text-ink-muted">
            الاسم والجنس والعمر والمدينة والهاتف دايماً إجباريين. الباقي بتختار إذا إجباري أو
            اختياري أو مخفي.
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {FIELDS.map((f) => (
              <div
                key={f.field}
                className="flex items-center justify-between gap-2 rounded-lg border border-stone/60 px-3 py-1.5"
              >
                <span>{f.label}</span>
                <div className="flex gap-1">
                  {(['REQUIRED', 'OPTIONAL', 'HIDDEN'] as const).map((m) => (
                    <Chip key={m} selected={modeOf(f) === m} onClick={() => setMode(f, m)}>
                      {MODE_LABEL[m]}
                    </Chip>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="sm:col-span-3">
          <QuestionsEditor questions={questions} onChange={setQuestions} />
        </div>

        <div className="flex gap-2 sm:col-span-3">
          <Button type="submit" disabled={!ready || save.isPending}>
            حفظ
          </Button>
          <Button variant="ghost" onClick={onDone}>
            إلغاء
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

/**
 * «أسئلة إضافية»: the job's own questions, under the standard fields on the careers form. Moved
 * by dragging (a computer) or with the arrows (a phone, where dragging does not work).
 */
function QuestionsEditor({
  questions,
  onChange,
}: {
  questions: QuestionDraft[];
  onChange: (list: QuestionDraft[]) => void;
}) {
  const [dragging, setDragging] = useState<number | null>(null);
  const update = (i: number, patch: Partial<QuestionDraft>) =>
    onChange(questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= questions.length || from === to) return;
    const next = [...questions];
    next.splice(to, 0, next.splice(from, 1)[0]!);
    onChange(next);
  };
  const add = () =>
    onChange([
      ...questions,
      {
        id: newQuestionId(),
        label: '',
        type: 'TEXT',
        required: false,
        hint: '',
        min: '',
        max: '',
        options: '',
      },
    ]);

  return (
    <div>
      <h3 className="mt-2 mb-2 font-bold">أسئلة إضافية</h3>
      <p className="mb-2 text-sm text-ink-muted">
        بتطلع للمتقدّم بقسم «معلومات خاصة بالوظيفة» تحت الحقول الأساسية. اسحب السؤال لترتّبه.
      </p>
      <div className="grid gap-2">
        {questions.map((q, i) => (
          <div
            key={q.id}
            draggable
            onDragStart={() => setDragging(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragging !== null) move(dragging, i);
              setDragging(null);
            }}
            onDragEnd={() => setDragging(null)}
            className={`grid gap-2 rounded-lg border p-3 sm:grid-cols-12 ${
              dragging === i ? 'border-brand opacity-50' : 'border-stone/70'
            }`}
          >
            <div className="flex items-center gap-1 sm:col-span-1">
              <span className="cursor-grab text-xl text-ink-muted" title="اسحب لترتّب">
                ⋮⋮
              </span>
              <div className="flex flex-col">
                <button
                  type="button"
                  className="text-xs text-ink-muted hover:text-brand"
                  onClick={() => move(i, i - 1)}
                  aria-label="لفوق"
                >
                  ▲
                </button>
                <button
                  type="button"
                  className="text-xs text-ink-muted hover:text-brand"
                  onClick={() => move(i, i + 1)}
                  aria-label="لتحت"
                >
                  ▼
                </button>
              </div>
            </div>
            <div className="sm:col-span-4">
              <Field label="السؤال">
                <Input
                  value={q.label}
                  onChange={(e) => update(i, { label: e.target.value })}
                  placeholder="مثل: طولك (سم)"
                />
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="النوع">
                <Select
                  value={q.type}
                  onChange={(e) => update(i, { type: e.target.value as JobQuestion['type'] })}
                >
                  {Object.entries(QUESTION_TYPE).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="flex items-end gap-2 sm:col-span-4">
              <label className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  checked={q.required}
                  onChange={(e) => update(i, { required: e.target.checked })}
                  className="size-4"
                />
                إجباري
              </label>
              <Button variant="ghost" onClick={() => onChange(questions.filter((_, j) => j !== i))}>
                احذف
              </Button>
            </div>
            {(q.type === 'NUMBER' || q.type === 'PHOTOS') && (
              <>
                <div className="sm:col-span-3 sm:col-start-2">
                  <Field label={q.type === 'PHOTOS' ? 'أقل عدد صور' : 'أصغر رقم (اختياري)'}>
                    <Input
                      dir="ltr"
                      inputMode="numeric"
                      value={q.min}
                      onChange={(e) => update(i, { min: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-3">
                  <Field label={q.type === 'PHOTOS' ? 'أكتر عدد صور (لـ10)' : 'أكبر رقم (اختياري)'}>
                    <Input
                      dir="ltr"
                      inputMode="numeric"
                      value={q.max}
                      onChange={(e) => update(i, { max: e.target.value })}
                    />
                  </Field>
                </div>
              </>
            )}
            {q.type === 'CHOICE' && (
              <div className="sm:col-span-6 sm:col-start-2">
                <Field label="الخيارات" hint="كل خيار على سطر، أو بينهم فاصلة أو /">
                  <textarea
                    className={textarea}
                    rows={2}
                    value={q.options}
                    onChange={(e) => update(i, { options: e.target.value })}
                  />
                </Field>
              </div>
            )}
            <div className="sm:col-span-5">
              <Field label="ملاحظة تحت الحقل (اختياري)">
                <Input value={q.hint} onChange={(e) => update(i, { hint: e.target.value })} />
              </Field>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2">
        <Button variant="secondary" onClick={add}>
          + إضافة سؤال
        </Button>
      </div>
    </div>
  );
}

// ─── One application ─────────────────────────────────────────────────────────────────────────

export function ApplicationPage() {
  const { applicationId } = useParams({ from: '/app/hiring/applications/$applicationId' });
  const { data: a, error } = useQuery({
    queryKey: ['application', applicationId],
    queryFn: async () => api.application(applicationId),
  });

  if (error) return <Alert>{errorText(error)}</Alert>;
  if (!a) return null;
  return (
    <>
      <Link to="/hiring" className="text-sm text-brand">
        → التوظيف
      </Link>
      <PageTitle actions={<StatusBadge status={a.status} />}>
        {a.fullName} <span className="tabular text-lg text-ink-muted">· طلب {a.number}</span>
      </PageTitle>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="grid gap-4 lg:col-span-2">
          <Card>
            <h2 className="mb-3 font-bold">{a.job.title}</h2>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              <Item label="الجنس">{a.gender === 'MALE' ? 'ذكر' : 'أنثى'}</Item>
              <Item label="العمر">{a.age}</Item>
              <Item label="المدينة">{a.city}</Item>
              <Item label="الدراسة">
                {a.education ? (EDUCATION[a.education] ?? a.education) : null}
              </Item>
              <Item label="سنين الخبرة">{years(a.experienceYears)}</Item>
              <Item label="عم يشتغل هلق">
                {a.currentlyWorking === null ? null : a.currentlyWorking ? 'إي' : 'لا'}
              </Item>
              <Item label="الراتب المتوقع">{a.expectedSalary}</Item>
              <Item label="بيقدر يبلّش">{a.availableFrom}</Item>
              <Item label="وصل الطلب">{dateTime.format(new Date(a.createdAt))}</Item>
            </dl>
          </Card>
          <OwnAnswers application={a} />
          {a.experience && <TextCard title="الخبرة">{a.experience}</TextCard>}
          {a.skills && <TextCard title="المهارات">{a.skills}</TextCard>}
          {a.message && <TextCard title="رسالته إلنا">{a.message}</TextCard>}
        </div>
        <div className="grid content-start gap-4">
          <Card>
            <h2 className="mb-3 font-bold">التواصل</h2>
            <div className="grid gap-2">
              <a href={`tel:${a.phone}`} dir="ltr" className="text-end text-lg font-semibold">
                {a.phone}
              </a>
              <a
                href={whatsappLink(a.whatsapp ?? a.phone)}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-10 items-center justify-center rounded-lg bg-ok px-4 font-semibold text-white"
              >
                راسله واتساب
              </a>
              {a.email && (
                <a href={`mailto:${a.email}`} dir="ltr" className="text-end text-brand">
                  {a.email}
                </a>
              )}
              {a.hasCv && (
                <a
                  href={`/api/v1/hiring/applications/${a.id}/cv`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex min-h-10 items-center justify-center rounded-lg border border-stone px-4 font-semibold hover:bg-blush"
                >
                  📎 افتح السيرة الذاتية
                </a>
              )}
            </div>
          </Card>
          <Decision application={a} />
        </div>
      </div>
    </>
  );
}

/** The answers to the job's own questions, and its photos as a gallery that opens large. */
function OwnAnswers({ application: a }: { application: JobApplication }) {
  const [open, setOpen] = useState<string | null>(null);
  const questions = a.job.questions;
  // Answers and photos for questions the job no longer has are still shown.
  const gone = Object.keys(a.answers).filter((id) => !questions.some((q) => q.id === id));
  const lost = a.photos.filter((p) => !questions.some((q) => q.id === p.questionId));
  const photosOf = (id: string) => a.photos.filter((p) => p.questionId === id);
  if (!questions.length && !gone.length && !a.photos.length) return null;
  const all = a.photos;
  const index = open ? all.findIndex((p) => p.id === open) : -1;
  const step = (by: number) => setOpen(all[(index + by + all.length) % all.length]!.id);

  const gallery = (list: { id: string }[]) => (
    <div className="flex flex-wrap gap-2">
      {list.map((p) => (
        <button key={p.id} type="button" onClick={() => setOpen(p.id)}>
          <img
            src={api.applicationPhotoUrl(a.id, p.id)}
            alt=""
            loading="lazy"
            className="size-32 rounded-lg object-cover hover:opacity-90"
          />
        </button>
      ))}
    </div>
  );

  return (
    <Card>
      <h2 className="mb-3 font-bold">معلومات خاصة بالوظيفة</h2>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {questions
          .filter((q) => q.type !== 'PHOTOS')
          .map((q) => (
            <Item key={q.id} label={q.label}>
              {answerText(a.answers[q.id])}
            </Item>
          ))}
        {gone.map((id) => (
          <Item key={id} label="سؤال محذوف">
            {answerText(a.answers[id])}
          </Item>
        ))}
      </dl>
      {questions
        .filter((q) => q.type === 'PHOTOS')
        .map((q) => (
          <div key={q.id} className="mt-4">
            <h3 className="mb-2 text-sm text-ink-muted">{q.label}</h3>
            {photosOf(q.id).length ? gallery(photosOf(q.id)) : <p>—</p>}
          </div>
        ))}
      {lost.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-sm text-ink-muted">صور لأسئلة محذوفة</h3>
          {gallery(lost)}
        </div>
      )}
      {open && index >= 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setOpen(null)}
          role="dialog"
          aria-label="صورة"
        >
          <img
            src={api.applicationPhotoUrl(a.id, open)}
            alt=""
            className="max-h-full max-w-full rounded-lg object-contain"
            onClick={(e) => e.stopPropagation()}
          />
          {all.length > 1 && (
            <>
              <button
                type="button"
                className="absolute top-1/2 right-4 rounded-full bg-white/20 px-4 py-2 text-2xl text-white"
                onClick={(e) => {
                  e.stopPropagation();
                  step(-1);
                }}
                aria-label="السابقة"
              >
                ›
              </button>
              <button
                type="button"
                className="absolute top-1/2 left-4 rounded-full bg-white/20 px-4 py-2 text-2xl text-white"
                onClick={(e) => {
                  e.stopPropagation();
                  step(1);
                }}
                aria-label="التالية"
              >
                ‹
              </button>
            </>
          )}
          <button
            type="button"
            className="absolute top-4 left-4 rounded-full bg-white/20 px-3 py-1 text-xl text-white"
            onClick={() => setOpen(null)}
            aria-label="إغلاق"
          >
            ×
          </button>
        </div>
      )}
    </Card>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="font-medium">{children || '—'}</dd>
    </div>
  );
}

function TextCard({ title, children }: { title: string; children: string }) {
  return (
    <Card>
      <h2 className="mb-2 font-bold">{title}</h2>
      <p className="whitespace-pre-line">{children}</p>
    </Card>
  );
}

/** wa.me wants the number in international form, digits only; a local 09… is Syrian. */
function whatsappLink(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = `963${digits.slice(1)}`;
  return `https://wa.me/${digits}`;
}

function Decision({ application: a }: { application: JobApplication }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [notes, setNotes] = useState(a.notes ?? '');
  const update = useMutation({
    mutationFn: async (patch: { status?: ApplicationStatus; notes?: string }) =>
      api.updateApplication(a.id, patch),
    onSuccess: async (next, patch) => {
      queryClient.setQueryData(['application', a.id], next);
      await queryClient.invalidateQueries({ queryKey: ['applications'] });
      await queryClient.invalidateQueries({ queryKey: ['jobs'] });
      await queryClient.invalidateQueries({ queryKey: ['hiring-new'] });
      toast(patch.status ? `صار الطلب: ${APPLICATION_STATUS[next.status]}` : 'انحفظت الملاحظات');
    },
  });

  return (
    <Card>
      <h2 className="mb-3 font-bold">القرار</h2>
      <div className="mb-4 flex flex-wrap gap-2">
        {STATUSES.filter((s) => s !== 'NEW').map((s) => (
          <Chip
            key={s}
            selected={a.status === s}
            disabled={update.isPending}
            onClick={() => update.mutate({ status: s })}
          >
            {APPLICATION_STATUS[s]}
          </Chip>
        ))}
      </div>
      <Field label="ملاحظاتك" hint="ما بيشوفها المتقدّم">
        <textarea
          className={textarea}
          rows={4}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>
      <div className="mt-2">
        <Button
          variant="secondary"
          disabled={update.isPending || notes === (a.notes ?? '')}
          onClick={() => update.mutate({ notes })}
        >
          احفظ الملاحظات
        </Button>
      </div>
      {update.error && (
        <div className="mt-3">
          <Alert>{errorText(update.error)}</Alert>
        </div>
      )}
    </Card>
  );
}
