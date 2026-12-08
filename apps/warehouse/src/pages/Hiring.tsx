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
import { useState, type FormEvent, type ReactNode } from 'react';
import {
  api,
  type ApplicationStatus,
  type Job,
  type JobApplication,
  type JobInput,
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

function Applications() {
  const [jobId, setJobId] = useState('');
  const [status, setStatus] = useState<ApplicationStatus | ''>('');
  const [q, setQ] = useState('');
  const params = { jobId, status, q: q.trim() };
  const { data: jobs = [] } = useQuery({ queryKey: ['jobs'], queryFn: api.jobs });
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
                <th className="p-3 text-start">الاسم</th>
                <th className="p-3 text-start">الوظيفة</th>
                <th className="p-3 text-start">العمر</th>
                <th className="p-3 text-start">المدينة</th>
                <th className="p-3 text-start">الخبرة</th>
                <th className="p-3 text-start">الحالة</th>
                <th className="p-3 text-start">وصل</th>
              </tr>
            </thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id} className="border-b border-stone/60 last:border-0 hover:bg-blush/40">
                  <td className="tabular p-3">{a.number}</td>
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
                  <td className="p-3">{years(a.experienceYears)}</td>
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

function years(n: number): string {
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
          <p className="mt-1 text-sm">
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

function JobForm({ job, onDone }: { job?: Job; onDone: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<JobInput>({
    title: job?.title ?? '',
    place: job?.place ?? '',
    workType: job?.workType ?? 'FULL_TIME',
    description: job?.description ?? '',
    requirements: job?.requirements ?? '',
  });
  const set = (patch: Partial<JobInput>) => setForm((f) => ({ ...f, ...patch }));
  const save = useMutation({
    mutationFn: async () => (job ? api.updateJob(job.id, form) : api.createJob(form)),
    onSuccess: async (j) => {
      await queryClient.invalidateQueries({ queryKey: ['jobs'] });
      toast(job ? `تم حفظ «${j.title}»` : `انحفظت «${j.title}» كمسودة. انشرها لتطلع للناس.`);
      onDone();
    },
  });
  const ready = form.title.trim() && form.place.trim() && form.description.trim();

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
              <Item label="الدراسة">{EDUCATION[a.education] ?? a.education}</Item>
              <Item label="سنين الخبرة">{years(a.experienceYears)}</Item>
              <Item label="عم يشتغل هلق">{a.currentlyWorking ? 'إي' : 'لا'}</Item>
              <Item label="الراتب المتوقع">{a.expectedSalary}</Item>
              <Item label="بيقدر يبلّش">{a.availableFrom}</Item>
              <Item label="وصل الطلب">{dateTime.format(new Date(a.createdAt))}</Item>
            </dl>
          </Card>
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
