import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, errorText, WORK_TYPE, type Application, type Job } from './api';
import { CvError, readCv } from './cv';

// Two screens, so no router: /jobs/ lists the open jobs, /jobs/<id> is one job and its form.
const BASE = '/jobs/';

/** Under /jobs on the system's domain; at / on the careers domain (the server maps it). */
const underBase = () => /^\/jobs(\/|$)/.test(window.location.pathname);

function jobIdFromUrl(): string | null {
  const rest = window.location.pathname.replace(underBase() ? /^\/jobs\/?/ : /^\/+/, '');
  return /^[0-9a-f-]{36}$/i.test(rest) ? rest : null;
}

/** Links keep the address people see: /jobs/<id> here, /<id> on the careers domain. */
function hrefFor(id: string | null): string {
  const prefix = underBase() ? BASE : '/';
  return id ? `${prefix}${id}` : prefix;
}

export function App() {
  const [jobId, setJobId] = useState(jobIdFromUrl);
  useEffect(() => {
    const onPop = () => setJobId(jobIdFromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = (id: string | null) => {
    window.history.pushState(null, '', hrefFor(id));
    setJobId(id);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="bg-charcoal text-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-4">
          <a
            href={hrefFor(null)}
            onClick={(e) => {
              e.preventDefault();
              go(null);
            }}
          >
            <img src={`${BASE}kashkha-logo.svg`} alt="كشخة" className="h-12 w-auto" />
          </a>
          <span className="text-lg font-semibold text-bronze">الوظائف</span>
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 px-5 py-8">
        {jobId ? <JobScreen id={jobId} onBack={() => go(null)} /> : <JobList onOpen={go} />}
      </main>
      <footer className="bg-charcoal py-5 text-center text-sm text-white/70">
        كشخة · من الثوب العربي
      </footer>
    </div>
  );
}

function useLoad<T>(load: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data?: T; error?: unknown }>({});
  useEffect(() => {
    let live = true;
    setState({});
    load().then(
      (data) => live && setState({ data }),
      (error: unknown) => live && setState({ error }),
    );
    return () => {
      live = false;
    };
    // Reloads when the key changes; `load` is a fresh closure each render.
  }, [key]);
  return state;
}

// ─── The list ────────────────────────────────────────────────────────────────────────────────

function JobList({ onOpen }: { onOpen: (id: string) => void }) {
  const { data: jobs, error } = useLoad(api.jobs, 'jobs');
  return (
    <>
      <section className="mb-8">
        <h1 className="text-3xl font-bold text-charcoal">اشتغل معنا بكشخة</h1>
        <p className="mt-2 max-w-2xl text-lg text-ink-muted">
          نحنا عم ندوّر على ناس بتحب الشغل وبتعرف تستقبل الزبون. اختار الوظيفة المناسبة إلك وقدّم
          طلبك، ومنتواصل معك.
        </p>
      </section>
      {error !== undefined && <Notice>{errorText(error)}</Notice>}
      {!jobs && error === undefined && <p className="text-ink-muted">عم نحمّل الوظائف…</p>}
      {jobs?.length === 0 && (
        <Notice tone="calm">
          ما في وظائف مفتوحة هلق. ارجع زورنا بعدين، منعلن عن الوظائف الجديدة هون.
        </Notice>
      )}
      <div className="grid gap-4">
        {jobs?.map((j) => (
          <a
            key={j.id}
            href={hrefFor(j.id)}
            onClick={(e) => {
              e.preventDefault();
              onOpen(j.id);
            }}
            className="group block rounded-2xl border border-stone bg-white p-5 shadow-sm transition hover:border-bronze hover:shadow-md"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold text-charcoal">{j.title}</h2>
                <p className="mt-1 text-ink-muted">
                  📍 {j.place} · {WORK_TYPE[j.workType]}
                </p>
              </div>
              <span className="rounded-full bg-bronze px-5 py-2 font-semibold text-white group-hover:bg-bronze-dark">
                التفاصيل والتقديم
              </span>
            </div>
          </a>
        ))}
      </div>
    </>
  );
}

// ─── One job and its form ────────────────────────────────────────────────────────────────────

function JobScreen({ id, onBack }: { id: string; onBack: () => void }) {
  const { data: job, error } = useLoad(async () => api.job(id), id);
  const [done, setDone] = useState<number | null>(null);

  const back = (
    <button type="button" onClick={onBack} className="mb-4 text-bronze hover:underline">
      → كل الوظائف
    </button>
  );
  if (error !== undefined) {
    return (
      <>
        {back}
        <Notice>{errorText(error)}</Notice>
      </>
    );
  }
  if (!job) return <p className="text-ink-muted">عم نحمّل…</p>;
  if (done !== null) return <Done number={done} job={job} onBack={onBack} />;

  return (
    <>
      {back}
      <article className="mb-6 rounded-2xl border border-stone bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold text-charcoal">{job.title}</h1>
        <p className="mt-1 text-ink-muted">
          📍 {job.place} · {WORK_TYPE[job.workType]}
        </p>
        <p className="mt-4 whitespace-pre-line text-lg leading-8">{job.description}</p>
        {job.requirements && (
          <>
            <h2 className="mt-5 font-bold text-charcoal">الشروط</h2>
            <ul className="mt-2 list-disc ps-6 leading-8">
              {job.requirements
                .split('\n')
                .map((r) => r.replace(/^[-•*\s]+/, '').trim())
                .filter(Boolean)
                .map((r) => (
                  <li key={r}>{r}</li>
                ))}
            </ul>
          </>
        )}
      </article>
      <ApplyForm job={job} onDone={setDone} />
    </>
  );
}

const EMPTY: Application = {
  fullName: '',
  gender: '',
  age: '',
  city: '',
  phone: '',
  whatsapp: '',
  email: '',
  education: '',
  experienceYears: '',
  experience: '',
  skills: '',
  currentlyWorking: null,
  expectedSalary: '',
  availableFrom: '',
  message: '',
  website: '',
};

const EDUCATION = [
  ['NONE', 'بدون شهادة'],
  ['BASIC', 'إعدادي'],
  ['SECONDARY', 'ثانوي'],
  ['INSTITUTE', 'معهد'],
  ['UNIVERSITY', 'جامعة'],
] as const;

const input =
  'min-h-12 w-full rounded-xl border border-stone bg-white px-4 text-base outline-none focus:border-bronze focus:ring-2 focus:ring-bronze/20';

/** Arabic-Indic digits typed on a phone keyboard become Latin, so numbers parse. */
const latin = (s: string) =>
  s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

function ApplyForm({ job, onDone }: { job: Job; onDone: (n: number) => void }) {
  const [a, setA] = useState<Application>(EMPTY);
  const [cvFile, setCvFile] = useState<File | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<Application>) => setA((x) => ({ ...x, ...patch }));

  const missing =
    !a.fullName.trim() ||
    !a.gender ||
    !a.age ||
    !a.city.trim() ||
    !a.phone.trim() ||
    !a.education ||
    a.experienceYears === '' ||
    a.currentlyWorking === null ||
    !agree;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (missing || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const cv = cvFile ? await readCv(cvFile) : null;
      const { number } = await api.apply(
        job.id,
        {
          ...a,
          age: latin(a.age),
          experienceYears: latin(a.experienceYears),
          phone: latin(a.phone),
          whatsapp: latin(a.whatsapp),
        },
        cv,
      );
      onDone(number);
      window.scrollTo({ top: 0 });
    } catch (error) {
      setProblem(error instanceof CvError ? error.message : errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="rounded-2xl border border-stone bg-white p-6 shadow-sm"
    >
      <h2 className="mb-1 text-2xl font-bold text-charcoal">قدّم على الوظيفة</h2>
      <p className="mb-6 text-ink-muted">الحقول يلي عليها * لازم تتعبّى.</p>

      <Section title="معلوماتك">
        <Label text="الاسم الكامل *">
          <input
            className={input}
            value={a.fullName}
            onChange={(e) => set({ fullName: e.target.value })}
            autoComplete="name"
            required
          />
        </Label>
        <Label text="الجنس *">
          <Choice
            value={a.gender}
            options={[
              ['MALE', 'ذكر'],
              ['FEMALE', 'أنثى'],
            ]}
            onChange={(v) => set({ gender: v as Application['gender'] })}
          />
        </Label>
        <Label text="العمر *">
          <input
            className={input}
            inputMode="numeric"
            value={a.age}
            onChange={(e) => set({ age: e.target.value })}
            required
          />
        </Label>
        <Label text="المدينة والمنطقة *" hint="مثل: دمشق — المزة">
          <input
            className={input}
            value={a.city}
            onChange={(e) => set({ city: e.target.value })}
            required
          />
        </Label>
      </Section>

      <Section title="كيف منتواصل معك">
        <Label text="رقم الموبايل *">
          <input
            className={input}
            dir="ltr"
            type="tel"
            inputMode="tel"
            value={a.phone}
            onChange={(e) => set({ phone: e.target.value })}
            placeholder="09xx xxx xxx"
            autoComplete="tel"
            required
          />
        </Label>
        <Label text="رقم الواتساب" hint="إذا غير رقم الموبايل">
          <input
            className={input}
            dir="ltr"
            type="tel"
            inputMode="tel"
            value={a.whatsapp}
            onChange={(e) => set({ whatsapp: e.target.value })}
          />
        </Label>
        <Label text="الإيميل" hint="اختياري">
          <input
            className={input}
            dir="ltr"
            type="email"
            value={a.email}
            onChange={(e) => set({ email: e.target.value })}
            autoComplete="email"
          />
        </Label>
      </Section>

      <Section title="الدراسة والخبرة">
        <Label text="الدراسة *">
          <select
            className={input}
            value={a.education}
            onChange={(e) => set({ education: e.target.value })}
            required
          >
            <option value="">اختار…</option>
            {EDUCATION.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Label>
        <Label text="كم سنة خبرة عندك؟ *" hint="إذا ما في خبرة اكتب 0">
          <input
            className={input}
            inputMode="numeric"
            value={a.experienceYears}
            onChange={(e) => set({ experienceYears: e.target.value })}
            required
          />
        </Label>
        <Label text="عم تشتغل هلق؟ *">
          <Choice
            value={a.currentlyWorking === null ? '' : a.currentlyWorking ? 'yes' : 'no'}
            options={[
              ['yes', 'إي'],
              ['no', 'لا'],
            ]}
            onChange={(v) => set({ currentlyWorking: v === 'yes' })}
          />
        </Label>
        <div className="sm:col-span-2">
          <Label text="خبرتك" hint="وين اشتغلت قبل، وشو كنت تعمل، وقديش">
            <textarea
              className={`${input} py-3`}
              rows={4}
              value={a.experience}
              onChange={(e) => set({ experience: e.target.value })}
            />
          </Label>
        </div>
        <div className="sm:col-span-2">
          <Label text="مهاراتك" hint="مثل: بيع، خياطة، كمبيوتر، لغات…">
            <input
              className={input}
              value={a.skills}
              onChange={(e) => set({ skills: e.target.value })}
            />
          </Label>
        </div>
      </Section>

      <Section title="تفاصيل تانية">
        <Label text="الراتب يلي بتتوقعه" hint="اختياري">
          <input
            className={input}
            value={a.expectedSalary}
            onChange={(e) => set({ expectedSalary: e.target.value })}
          />
        </Label>
        <Label text="إيمت بتقدر تبلّش؟" hint="مثل: فوراً، بعد أسبوعين">
          <input
            className={input}
            value={a.availableFrom}
            onChange={(e) => set({ availableFrom: e.target.value })}
          />
        </Label>
        <div className="sm:col-span-2">
          <Label text="السيرة الذاتية" hint="اختيارية: PDF أو صورة، لحد 4 ميغا">
            {/* The browser's own file button speaks the device's language; this one is Arabic. */}
            <span className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border border-dashed border-stone bg-sand p-3">
              <span className="rounded-lg bg-charcoal px-4 py-2 font-semibold text-white">
                {cvFile ? 'غيّر الملف' : 'اختار ملف'}
              </span>
              <span className="truncate text-ink-muted" dir="auto">
                {cvFile ? cvFile.name : 'ما اخترت ملف'}
              </span>
              <input
                type="file"
                accept="application/pdf,image/*"
                onChange={(e) => setCvFile(e.target.files?.[0] ?? null)}
                className="sr-only"
              />
            </span>
          </Label>
        </div>
        <div className="sm:col-span-2">
          <Label text="بدك تحكيلنا شي؟" hint="اختياري">
            <textarea
              className={`${input} py-3`}
              rows={3}
              value={a.message}
              onChange={(e) => set({ message: e.target.value })}
            />
          </Label>
        </div>
      </Section>

      {/* Hidden from people; bots fill it, and their application is dropped. */}
      <input
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        value={a.website}
        onChange={(e) => set({ website: e.target.value })}
        className="absolute -left-[9999px] h-0 w-0 opacity-0"
        aria-hidden="true"
      />

      <label className="mb-5 flex items-start gap-3">
        <input
          type="checkbox"
          checked={agree}
          onChange={(e) => setAgree(e.target.checked)}
          className="mt-1 size-5 accent-bronze"
        />
        <span>بوافق إنو كشخة تحتفظ بمعلوماتي لتراجع طلب التوظيف بس، وما تعطيها لحدا.</span>
      </label>

      {problem && <Notice>{problem}</Notice>}
      <button
        type="submit"
        disabled={missing || busy}
        className="mt-2 min-h-14 w-full rounded-xl bg-bronze text-lg font-bold text-white transition hover:bg-bronze-dark disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:px-12"
      >
        {busy ? 'عم نبعت…' : 'ابعت الطلب'}
      </button>
    </form>
  );
}

function Done({ number, job, onBack }: { number: number; job: Job; onBack: () => void }) {
  return (
    <div className="rounded-2xl border border-stone bg-white p-8 text-center shadow-sm">
      <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-full bg-bronze text-3xl text-white">
        ✓
      </div>
      <h1 className="text-2xl font-bold text-charcoal">وصلنا طلبك، شكراً إلك</h1>
      <p className="mt-2 text-lg">على وظيفة «{job.title}»</p>
      {number > 0 && (
        <p className="mt-4 text-lg">
          رقم طلبك: <span className="tabular text-2xl font-bold text-bronze">{number}</span>
        </p>
      )}
      <p className="mx-auto mt-4 max-w-md text-ink-muted">
        منراجع الطلب ومنتواصل معك على الموبايل أو الواتساب إذا كان مناسب. احتفظ برقم الطلب إذا بدك
        تسأل عنه.
      </p>
      <button type="button" onClick={onBack} className="mt-6 text-bronze hover:underline">
        شوف باقي الوظائف
      </button>
    </div>
  );
}

// ─── Small parts ─────────────────────────────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="mb-6">
      <legend className="mb-3 text-lg font-bold text-bronze">{title}</legend>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function Label({ text, hint, children }: { text: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-semibold text-charcoal">{text}</span>
      {children}
      {hint && <span className="text-sm text-ink-muted">{hint}</span>}
    </label>
  );
}

function Choice({
  value,
  options,
  onChange,
}: {
  value: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex gap-2">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`min-h-12 flex-1 rounded-xl border text-base font-semibold transition ${
            value === v
              ? 'border-charcoal bg-charcoal text-white'
              : 'border-stone bg-white text-charcoal hover:border-bronze'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Notice({ children, tone = 'bad' }: { children: ReactNode; tone?: 'bad' | 'calm' }) {
  return (
    <div
      className={`mb-4 rounded-xl px-5 py-4 font-medium ${
        tone === 'bad' ? 'bg-bad-soft text-bad' : 'bg-white text-ink-muted'
      }`}
    >
      {children}
    </div>
  );
}
