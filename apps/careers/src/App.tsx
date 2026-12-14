import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  api,
  errorText,
  WORK_TYPE,
  type Application,
  type ConfigurableField,
  type Job,
  type Question,
} from './api';
import { CvError, readCv, readPhoto } from './cv';

// Two screens, so no router: /jobs/ lists the open jobs, /jobs/<id or address> is one job and its
// form (jobs.kashkha.sy/model).
const BASE = '/jobs/';

/** Under /jobs on the system's domain; at / on the careers domain (the server maps it). */
const underBase = () => /^\/jobs(\/|$)/.test(window.location.pathname);

function jobIdFromUrl(): string | null {
  const rest = window.location.pathname
    .replace(underBase() ? /^\/jobs\/?/ : /^\/+/, '')
    .replace(/\/$/, '');
  return /^[0-9a-f-]{36}$/i.test(rest) || /^[a-z0-9]+(-[a-z0-9]+)*$/i.test(rest) ? rest : null;
}

/** A job's key in its address: its own address when it has one, else its id. */
const keyOf = (job: Job) => job.slug ?? job.id;

/** Links keep the address people see: /jobs/<key> here, /<key> on the careers domain. */
function hrefFor(id: string | null): string {
  const prefix = underBase() ? BASE : '/';
  return id ? `${prefix}${id}` : prefix;
}

// Latin digits, as everywhere else in the brand (docs/brand.md).
const dateText = (iso: string) =>
  new Intl.DateTimeFormat('ar-SY-u-nu-latn', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(iso));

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
      <header className="bg-charcoal-dark text-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-3">
          <a
            href={hrefFor(null)}
            onClick={(e) => {
              e.preventDefault();
              go(null);
            }}
          >
            <img src={`${BASE}kashkha-logo.svg`} alt="كشخة" className="h-12 w-auto" />
          </a>
          <span className="rounded-full border border-bronze/50 px-4 py-1 text-sm font-semibold text-bronze-light">
            بوابة التوظيف
          </span>
        </div>
      </header>
      <main className="flex-1">
        {jobId ? <JobScreen id={jobId} onBack={() => go(null)} /> : <JobList onOpen={go} />}
      </main>
      <footer className="bg-charcoal-dark py-6 text-center text-sm text-white/60">
        <img
          src={`${BASE}kashkha-emblem.svg`}
          alt=""
          className="mx-auto mb-2 h-8 w-auto opacity-80"
        />
        كشخة · إحدى علامات الثوب العربي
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

/** The dark band at the top of each screen, with the emblem drawn faintly behind. */
function Hero({ children }: { children: ReactNode }) {
  return (
    <section className="relative overflow-hidden bg-charcoal text-white">
      <img
        src={`${BASE}kashkha-emblem.svg`}
        alt=""
        className="pointer-events-none absolute -bottom-16 -left-10 h-72 w-auto opacity-[0.07] sm:h-96"
      />
      <div className="relative mx-auto max-w-5xl px-5 py-10 sm:py-14">{children}</div>
    </section>
  );
}

// ─── The list ────────────────────────────────────────────────────────────────────────────────

function JobList({ onOpen }: { onOpen: (id: string) => void }) {
  const { data: jobs, error } = useLoad(api.jobs, 'jobs');
  return (
    <>
      <Hero>
        <p className="mb-3 font-semibold text-bronze-light">وظائف كشخة</p>
        <h1 className="max-w-2xl text-3xl leading-snug font-bold sm:text-4xl">
          انضمّ إلى فريق كشخة
        </h1>
        <p className="mt-4 max-w-2xl text-lg leading-8 text-white/80">
          نبحث عن أشخاص يحبّون عملهم ويُحسنون استقبال الزبائن. اختر الوظيفة التي تناسبك وقدّم طلبك
          خلال دقائق، وسنتواصل معك.
        </p>
        {jobs && jobs.length > 0 && (
          <p className="mt-6 inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-1.5 text-sm">
            <span className="size-2 rounded-full bg-bronze-light" />
            {jobs.length === 1 ? 'وظيفة واحدة متاحة' : `${jobs.length} وظائف متاحة`}
          </p>
        )}
      </Hero>

      <div className="mx-auto max-w-5xl px-5 py-10">
        <h2 className="mb-5 text-xl font-bold text-charcoal">الوظائف المتاحة</h2>
        {error !== undefined && <Notice>{errorText(error)}</Notice>}
        {!jobs && error === undefined && <Skeleton />}
        {jobs?.length === 0 && (
          <Notice tone="calm">
            لا توجد وظائف متاحة حاليًا. يُرجى زيارة الصفحة لاحقًا، فنحن نعلن عن الوظائف الجديدة هنا.
          </Notice>
        )}
        <div className="grid gap-4">
          {jobs?.map((j) => (
            <a
              key={j.id}
              href={hrefFor(keyOf(j))}
              onClick={(e) => {
                e.preventDefault();
                onOpen(keyOf(j));
              }}
              className="group relative block overflow-hidden rounded-2xl border border-stone/70 bg-white p-6 shadow-sm transition hover:-translate-y-0.5 hover:border-bronze hover:shadow-lg"
            >
              <span className="absolute inset-y-0 right-0 w-1.5 bg-bronze" />
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-xl font-bold text-charcoal">{j.title}</h3>
                  <JobFacts job={j} />
                </div>
                <span className="inline-flex items-center gap-2 rounded-xl bg-charcoal px-5 py-3 font-semibold text-white transition group-hover:bg-bronze">
                  التفاصيل والتقديم
                  <Arrow />
                </span>
              </div>
            </a>
          ))}
        </div>

        <Steps />
      </div>
    </>
  );
}

function JobFacts({ job, light = false }: { job: Job; light?: boolean }) {
  const chip = light
    ? 'inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-sm text-white/90'
    : 'inline-flex items-center gap-1.5 rounded-full bg-sand px-3 py-1 text-sm text-ink-muted';
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <span className={chip}>
        <PinIcon />
        {job.place}
      </span>
      <span className={chip}>
        <ClockIcon />
        {WORK_TYPE[job.workType]}
      </span>
      {job.publishedAt && (
        <span className={chip}>
          <CalendarIcon />
          نُشرت في {dateText(job.publishedAt)}
        </span>
      )}
    </div>
  );
}

function Steps() {
  const steps = [
    ['اختر الوظيفة', 'اطّلع على تفاصيل الوظيفة وشروطها.'],
    ['املأ الطلب', 'معلوماتك وخبرتك، والسيرة الذاتية اختيارية.'],
    ['نتواصل معك', 'نراجع الطلبات ونتصل بالمرشّحين المناسبين.'],
  ] as const;
  return (
    <section className="mt-14">
      <h2 className="mb-5 text-xl font-bold text-charcoal">كيف تتقدّم؟</h2>
      <ol className="grid gap-4 sm:grid-cols-3">
        {steps.map(([title, text], i) => (
          <li key={title} className="rounded-2xl bg-white p-5 shadow-sm">
            <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-bronze/15 text-lg font-bold text-bronze-dark">
              {i + 1}
            </span>
            <h3 className="font-bold text-charcoal">{title}</h3>
            <p className="mt-1 text-ink-muted">{text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-4" aria-label="جارٍ تحميل الوظائف">
      {[0, 1].map((i) => (
        <div key={i} className="h-28 animate-pulse rounded-2xl bg-white/70" />
      ))}
    </div>
  );
}

// ─── One job and its form ────────────────────────────────────────────────────────────────────

function JobScreen({ id, onBack }: { id: string; onBack: () => void }) {
  const { data: job, error } = useLoad(async () => api.job(id), id);
  const [done, setDone] = useState<number | null>(null);

  const back = (
    <button
      type="button"
      onClick={onBack}
      className="mb-5 inline-flex items-center gap-1 text-sm font-semibold text-bronze-light hover:text-white"
    >
      <Arrow back /> جميع الوظائف
    </button>
  );
  if (error !== undefined) {
    return (
      <div className="mx-auto max-w-5xl px-5 py-10">
        <button
          type="button"
          onClick={onBack}
          className="mb-4 inline-flex items-center gap-1 font-semibold text-bronze hover:underline"
        >
          <Arrow back /> جميع الوظائف
        </button>
        <Notice>{errorText(error)}</Notice>
      </div>
    );
  }
  if (!job) {
    return (
      <div className="mx-auto max-w-5xl px-5 py-10">
        <Skeleton />
      </div>
    );
  }
  if (done !== null) return <Done number={done} job={job} onBack={onBack} />;

  return (
    <>
      <Hero>
        {back}
        <h1 className="text-3xl leading-snug font-bold sm:text-4xl">{job.title}</h1>
        <JobFacts job={job} light />
        <a
          href="#apply"
          className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-xl bg-bronze px-7 font-bold text-white transition hover:bg-bronze-dark"
        >
          قدّم الآن
          <Arrow />
        </a>
      </Hero>

      <div className="mx-auto max-w-5xl px-5 py-10">
        <article className="rounded-2xl bg-white p-6 shadow-sm sm:p-8">
          <h2 className="mb-4 text-xl font-bold text-charcoal">عن الوظيفة</h2>
          <RichText text={job.description} />
          {job.requirements && (
            <>
              <h2 className="mt-8 mb-4 text-xl font-bold text-charcoal">الشروط</h2>
              <ul className="grid gap-2.5">
                {lines(job.requirements).map((r) => (
                  <li key={r} className="flex items-start gap-3 leading-7">
                    <CheckIcon />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </article>

        <ApplyForm job={job} onDone={setDone} />
      </div>
    </>
  );
}

const BULLET = /^[-•*·]\s*/;
const lines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.replace(BULLET, '').trim())
    .filter(Boolean);

/** The description as typed in the system: a line ending in ":" is a heading, "•" lines a list. */
function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      blocks.push(
        <ul key={`l${blocks.length}`} className="mb-4 grid gap-2">
          {list.map((item) => (
            <li key={item} className="flex items-start gap-3 leading-7">
              <span className="mt-3 size-1.5 shrink-0 rounded-full bg-bronze" />
              <span>{item}</span>
            </li>
          ))}
        </ul>,
      );
      list = [];
    }
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
    } else if (BULLET.test(line)) {
      list.push(line.replace(BULLET, ''));
    } else if (/[:：]$/.test(line)) {
      flush();
      blocks.push(
        <h3 key={`h${blocks.length}`} className="mt-2 mb-2 font-bold text-bronze-dark">
          {line.replace(/[:：]$/, '')}
        </h3>,
      );
    } else {
      flush();
      blocks.push(
        <p key={`p${blocks.length}`} className="mb-4 text-lg leading-8">
          {line}
        </p>,
      );
    }
  }
  flush();
  return <div>{blocks}</div>;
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
  ['BASIC', 'التعليم الأساسي'],
  ['SECONDARY', 'الشهادة الثانوية'],
  ['INSTITUTE', 'معهد متوسط'],
  ['UNIVERSITY', 'شهادة جامعية'],
] as const;

const input =
  'min-h-12 w-full rounded-xl border border-stone bg-surface px-4 text-base outline-none transition focus:border-bronze focus:bg-white focus:ring-2 focus:ring-bronze/20';

/** Arabic-Indic digits typed on a phone keyboard become Latin, so numbers parse. */
const latin = (s: string) =>
  s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

type Photo = { key: string; base64: string; preview: string };
type Answer = string | boolean;

function ApplyForm({ job, onDone }: { job: Job; onDone: (n: number) => void }) {
  const [a, setA] = useState<Application>(EMPTY);
  const [cvFile, setCvFile] = useState<File | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [photos, setPhotos] = useState<Record<string, Photo[]>>({});
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<Application>) => setA((x) => ({ ...x, ...patch }));

  // Each standard field as this job asks it: required, optional, or not at all.
  const mode = (f: ConfigurableField) => job.fieldModes[f];
  const shown = (f: ConfigurableField) => mode(f) !== 'HIDDEN';
  const req = (f: ConfigurableField) => mode(f) === 'REQUIRED';
  const optionalHint = (f: ConfigurableField) => (req(f) ? undefined : 'اختياري');

  const blank = (v: unknown) => v === undefined || v === null || v === '';
  const missingQuestion = job.questions.some((q) =>
    q.type === 'PHOTOS'
      ? (photos[q.id]?.length ?? 0) < (q.min ?? 0)
      : q.required &&
        blank(typeof answers[q.id] === 'string' ? (answers[q.id] as string).trim() : answers[q.id]),
  );
  const missing =
    !a.fullName.trim() ||
    !a.gender ||
    !a.age ||
    !a.city.trim() ||
    !a.phone.trim() ||
    (req('education') && !a.education) ||
    (req('experienceYears') && a.experienceYears === '') ||
    (req('currentlyWorking') && a.currentlyWorking === null) ||
    (req('experience') && !a.experience.trim()) ||
    (req('skills') && !a.skills.trim()) ||
    (req('expectedSalary') && !a.expectedSalary.trim()) ||
    (req('availableFrom') && !a.availableFrom.trim()) ||
    (req('whatsapp') && !a.whatsapp.trim()) ||
    (req('email') && !a.email.trim()) ||
    (req('message') && !a.message.trim()) ||
    (req('cv') && !cvFile) ||
    missingQuestion ||
    !agree;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (missing || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const cv = cvFile && shown('cv') ? await readCv(cvFile) : null;
      const own: Record<string, string | number | boolean> = {};
      for (const q of job.questions) {
        const v = answers[q.id];
        if (q.type === 'PHOTOS' || blank(v)) continue;
        own[q.id] = q.type === 'NUMBER' ? Number(latin(String(v)).trim()) : v;
      }
      const { number } = await api.apply(
        job.id,
        {
          ...a,
          age: latin(a.age),
          experienceYears: shown('experienceYears') ? latin(a.experienceYears) : '',
          phone: latin(a.phone),
          whatsapp: latin(a.whatsapp),
        },
        {
          cv,
          answers: own,
          photos: Object.fromEntries(
            Object.entries(photos).map(([id, list]) => [id, list.map((p) => p.base64)]),
          ),
        },
      );
      onDone(number);
      window.scrollTo({ top: 0 });
    } catch (error) {
      setProblem(error instanceof CvError ? error.message : errorText(error));
    } finally {
      setBusy(false);
    }
  }

  // Sections are numbered as they appear: a job may leave some out.
  let n = 0;
  const qualifications = (
    ['education', 'experienceYears', 'currentlyWorking', 'experience', 'skills'] as const
  ).some(shown);
  const more = (['expectedSalary', 'availableFrom', 'cv', 'message'] as const).some(shown);

  return (
    <form
      id="apply"
      onSubmit={(e) => void submit(e)}
      className="mt-8 scroll-mt-6 rounded-2xl bg-white p-6 shadow-sm sm:p-8"
    >
      <h2 className="text-2xl font-bold text-charcoal">طلب التقديم</h2>
      <p className="mt-1 mb-8 text-ink-muted">
        على وظيفة «{job.title}». الحقول المميّزة بـ <span className="text-bronze">*</span> إلزامية.
      </p>

      <Section n={++n} title="المعلومات الشخصية">
        <Label text="الاسم الكامل" required>
          <input
            className={input}
            value={a.fullName}
            onChange={(e) => set({ fullName: e.target.value })}
            autoComplete="name"
            required
          />
        </Label>
        <Label text="الجنس" required>
          <Choice
            value={a.gender}
            options={[
              ['MALE', 'ذكر'],
              ['FEMALE', 'أنثى'],
            ]}
            onChange={(v) => set({ gender: v as Application['gender'] })}
          />
        </Label>
        <Label text="العمر" required>
          <input
            className={input}
            inputMode="numeric"
            value={a.age}
            onChange={(e) => set({ age: e.target.value })}
            required
          />
        </Label>
        <Label text="المدينة والمنطقة" required hint="مثال: حلب — الباب">
          <input
            className={input}
            value={a.city}
            onChange={(e) => set({ city: e.target.value })}
            required
          />
        </Label>
      </Section>

      <Section n={++n} title="معلومات التواصل">
        <Label text="رقم الهاتف المحمول" required>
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
        {shown('whatsapp') && (
          <Label
            text="رقم واتساب"
            required={req('whatsapp')}
            hint={req('whatsapp') ? undefined : 'إن كان مختلفًا عن رقم الهاتف'}
          >
            <input
              className={input}
              dir="ltr"
              type="tel"
              inputMode="tel"
              value={a.whatsapp}
              onChange={(e) => set({ whatsapp: e.target.value })}
            />
          </Label>
        )}
        {shown('email') && (
          <Label text="البريد الإلكتروني" required={req('email')} hint={optionalHint('email')}>
            <input
              className={input}
              dir="ltr"
              type="email"
              value={a.email}
              onChange={(e) => set({ email: e.target.value })}
              autoComplete="email"
            />
          </Label>
        )}
      </Section>

      {qualifications && (
        <Section n={++n} title="المؤهلات والخبرة">
          {shown('education') && (
            <Label
              text="المؤهل الدراسي"
              required={req('education')}
              hint={optionalHint('education')}
            >
              <select
                className={input}
                value={a.education}
                onChange={(e) => set({ education: e.target.value })}
              >
                <option value="">اختر…</option>
                {EDUCATION.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </Label>
          )}
          {shown('experienceYears') && (
            <Label
              text="سنوات الخبرة"
              required={req('experienceYears')}
              hint="اكتب 0 إن لم تكن لديك خبرة"
            >
              <input
                className={input}
                inputMode="numeric"
                value={a.experienceYears}
                onChange={(e) => set({ experienceYears: e.target.value })}
              />
            </Label>
          )}
          {shown('currentlyWorking') && (
            <Label text="هل تعمل حاليًا؟" required={req('currentlyWorking')}>
              <Choice
                value={a.currentlyWorking === null ? '' : a.currentlyWorking ? 'yes' : 'no'}
                options={[
                  ['yes', 'نعم'],
                  ['no', 'لا'],
                ]}
                onChange={(v) => set({ currentlyWorking: v === 'yes' })}
              />
            </Label>
          )}
          {shown('experience') && (
            <div className="sm:col-span-2">
              <Label
                text="الخبرات السابقة"
                required={req('experience')}
                hint="أين عملت سابقًا، وما طبيعة عملك، ولأي مدة"
              >
                <textarea
                  className={`${input} py-3`}
                  rows={4}
                  value={a.experience}
                  onChange={(e) => set({ experience: e.target.value })}
                />
              </Label>
            </div>
          )}
          {shown('skills') && (
            <div className="sm:col-span-2">
              <Label
                text="المهارات"
                required={req('skills')}
                hint="مثال: البيع، الخياطة، الحاسوب، اللغات…"
              >
                <input
                  className={input}
                  value={a.skills}
                  onChange={(e) => set({ skills: e.target.value })}
                />
              </Label>
            </div>
          )}
        </Section>
      )}

      {more && (
        <Section n={++n} title="معلومات إضافية">
          {shown('expectedSalary') && (
            <Label
              text="الراتب المتوقّع"
              required={req('expectedSalary')}
              hint={optionalHint('expectedSalary')}
            >
              <input
                className={input}
                value={a.expectedSalary}
                onChange={(e) => set({ expectedSalary: e.target.value })}
              />
            </Label>
          )}
          {shown('availableFrom') && (
            <Label
              text="متى يمكنك المباشرة؟"
              required={req('availableFrom')}
              hint="مثال: فورًا، بعد أسبوعين"
            >
              <input
                className={input}
                value={a.availableFrom}
                onChange={(e) => set({ availableFrom: e.target.value })}
              />
            </Label>
          )}
          {shown('cv') && (
            <div className="sm:col-span-2">
              <Label
                text="السيرة الذاتية"
                required={req('cv')}
                hint={`${req('cv') ? '' : 'اختيارية: '}ملف PDF أو صورة، بحجم أقصاه 4 ميغابايت`}
              >
                {/* The browser's own file button speaks the device's language; this one is Arabic. */}
                <span className="flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed border-stone bg-sand p-3 transition hover:border-bronze">
                  <span className="inline-flex items-center gap-2 rounded-lg bg-charcoal px-4 py-2 font-semibold text-white">
                    <UploadIcon />
                    {cvFile ? 'تغيير الملف' : 'اختيار ملف'}
                  </span>
                  <span className="truncate text-ink-muted" dir="auto">
                    {cvFile ? cvFile.name : 'لم يتم اختيار أي ملف'}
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
          )}
          {shown('message') && (
            <div className="sm:col-span-2">
              <Label
                text="هل تودّ إضافة شيء؟"
                required={req('message')}
                hint={optionalHint('message')}
              >
                <textarea
                  className={`${input} py-3`}
                  rows={3}
                  value={a.message}
                  onChange={(e) => set({ message: e.target.value })}
                />
              </Label>
            </div>
          )}
        </Section>
      )}

      {job.questions.length > 0 && (
        <Section n={++n} title="معلومات خاصة بالوظيفة">
          {job.questions.map((q) => (
            <div
              key={q.id}
              className={q.type === 'PHOTOS' || q.type === 'TEXT' ? 'sm:col-span-2' : undefined}
            >
              {q.type === 'PHOTOS' ? (
                <PhotoField
                  question={q}
                  photos={photos[q.id] ?? []}
                  onChange={(list) => setPhotos((p) => ({ ...p, [q.id]: list }))}
                />
              ) : (
                <QuestionField
                  question={q}
                  value={answers[q.id]}
                  onChange={(v) => setAnswers((x) => ({ ...x, [q.id]: v }))}
                />
              )}
            </div>
          ))}
        </Section>
      )}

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

      <div className="border-t border-stone/60 pt-6">
        <label className="mb-5 flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={agree}
            onChange={(e) => setAgree(e.target.checked)}
            className="mt-1 size-5 shrink-0 accent-bronze"
          />
          <span className="leading-7">
            أوافق على احتفاظ كشخة بمعلوماتي
            {job.questions.some((q) => q.type === 'PHOTOS') ? ' وصوري' : ''} لغرض دراسة طلب التوظيف
            فقط، دون مشاركتها مع أي جهة أخرى.
          </span>
        </label>

        {problem && <Notice>{problem}</Notice>}
        <button
          type="submit"
          disabled={missing || busy}
          className="min-h-14 w-full rounded-xl bg-bronze text-lg font-bold text-white shadow-sm transition hover:bg-bronze-dark disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:px-14"
        >
          {busy ? 'جارٍ الإرسال…' : 'إرسال الطلب'}
        </button>
        {missing && !busy && (
          <p className="mt-3 text-sm text-ink-muted">
            يُفعَّل زر الإرسال بعد تعبئة الحقول الإلزامية والموافقة على الشرط أعلاه.
          </p>
        )}
      </div>
    </form>
  );
}

/** One of the job's own questions, other than photos. */
function QuestionField({
  question: q,
  value,
  onChange,
}: {
  question: Question;
  value: Answer | undefined;
  onChange: (v: Answer) => void;
}) {
  const range =
    q.type === 'NUMBER' && (q.min !== undefined || q.max !== undefined)
      ? `من ${q.min ?? '…'} إلى ${q.max ?? '…'}`
      : undefined;
  const hint = [q.hint, range].filter(Boolean).join(' · ') || (q.required ? undefined : 'اختياري');
  return (
    <Label text={q.label} required={q.required} hint={hint}>
      {q.type === 'YES_NO' ? (
        <Choice
          value={value === undefined ? '' : value ? 'yes' : 'no'}
          options={[
            ['yes', 'نعم'],
            ['no', 'لا'],
          ]}
          onChange={(v) => onChange(v === 'yes')}
        />
      ) : q.type === 'CHOICE' && (q.options?.length ?? 0) <= 6 ? (
        <Choice
          value={typeof value === 'string' ? value : ''}
          options={(q.options ?? []).map((o) => [o, o] as const)}
          onChange={onChange}
        />
      ) : q.type === 'CHOICE' ? (
        <select
          className={input}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">اختر…</option>
          {q.options?.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : (
        <input
          className={input}
          inputMode={q.type === 'NUMBER' ? 'numeric' : undefined}
          dir={q.type === 'NUMBER' ? 'ltr' : 'auto'}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Label>
  );
}

/**
 * Photos for one question: each is shrunk as soon as it is picked and shown small, to remove or
 * replace. On a phone the button offers the camera and the gallery both.
 */
function PhotoField({
  question: q,
  photos,
  onChange,
}: {
  question: Question;
  photos: Photo[];
  onChange: (list: Photo[]) => void;
}) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const max = q.max ?? 1;
  const min = q.min ?? 0;
  const count = min === max ? `${max} ${max === 1 ? 'صورة' : 'صور'}` : `من ${min} إلى ${max} صور`;
  const hint = [
    q.hint,
    max > 1 || min > 1 ? count : null,
    'JPG أو PNG أو HEIC، حتى 10 ميغابايت للصورة',
  ]
    .filter(Boolean)
    .join(' · ');

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    setReading(true);
    const next = [...photos];
    try {
      for (const file of [...files].slice(0, max - photos.length)) {
        const { base64, preview } = await readPhoto(file);
        next.push({ key: crypto.randomUUID(), base64, preview });
      }
    } catch (e) {
      setError(e instanceof CvError ? e.message : 'تعذّرت قراءة الصورة. جرّب صورة أخرى.');
    }
    onChange(next);
    setReading(false);
  };
  const remove = (key: string) => {
    const gone = photos.find((p) => p.key === key);
    if (gone) URL.revokeObjectURL(gone.preview);
    onChange(photos.filter((p) => p.key !== key));
  };

  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-semibold text-charcoal">
        {q.label}
        {min > 0 && <span className="ms-1 text-bronze">*</span>}
      </span>
      <div className="flex flex-wrap gap-3">
        {photos.map((p) => (
          <div
            key={p.key}
            className="relative size-28 overflow-hidden rounded-xl border border-stone"
          >
            <img src={p.preview} alt="" className="size-full object-cover" />
            <button
              type="button"
              onClick={() => remove(p.key)}
              className="absolute top-1 left-1 flex size-7 items-center justify-center rounded-full bg-charcoal/80 text-white hover:bg-bad"
              aria-label="حذف الصورة"
            >
              ×
            </button>
          </div>
        ))}
        {photos.length < max && (
          <label className="flex size-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-stone bg-sand text-sm font-semibold text-charcoal transition hover:border-bronze">
            {reading ? (
              'جارٍ التجهيز…'
            ) : (
              <>
                <CameraIcon />
                {photos.length ? 'صورة أخرى' : 'إضافة صورة'}
              </>
            )}
            <input
              type="file"
              accept="image/*,.heic,.heif"
              multiple={max - photos.length > 1}
              disabled={reading}
              onChange={(e) => {
                void add(e.target.files);
                e.target.value = '';
              }}
              className="sr-only"
            />
          </label>
        )}
      </div>
      <span className="text-sm text-ink-muted/80">{hint}</span>
      {error && <span className="text-sm font-medium text-bad">{error}</span>}
    </div>
  );
}

function Done({ number, job, onBack }: { number: number; job: Job; onBack: () => void }) {
  return (
    <div className="mx-auto max-w-2xl px-5 py-14">
      <div className="rounded-2xl bg-white p-8 text-center shadow-sm sm:p-10">
        <div className="mx-auto mb-5 flex size-20 items-center justify-center rounded-full bg-bronze/15">
          <span className="flex size-14 items-center justify-center rounded-full bg-bronze text-3xl text-white">
            ✓
          </span>
        </div>
        <h1 className="text-2xl font-bold text-charcoal">تم استلام طلبك بنجاح</h1>
        <p className="mt-2 text-lg text-ink-muted">شكرًا لتقدّمك إلى وظيفة «{job.title}»</p>
        {number > 0 && (
          <div className="mx-auto mt-6 w-fit rounded-2xl border border-bronze/40 bg-sand px-8 py-4">
            <p className="text-sm text-ink-muted">رقم الطلب</p>
            <p className="tabular text-3xl font-bold text-bronze-dark">{number}</p>
          </div>
        )}
        <p className="mx-auto mt-6 max-w-md leading-7 whitespace-pre-line text-ink-muted">
          {job.successMessage ??
            'سنراجع طلبك ونتواصل معك عبر الهاتف أو واتساب في حال توافقه مع متطلبات الوظيفة. يُرجى الاحتفاظ برقم الطلب للاستفسار عنه.'}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-7 rounded-xl border border-charcoal px-6 py-3 font-semibold text-charcoal transition hover:bg-charcoal hover:text-white"
        >
          تصفّح الوظائف الأخرى
        </button>
      </div>
    </div>
  );
}

// ─── Small parts ─────────────────────────────────────────────────────────────────────────────

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <fieldset className="mb-9">
      <legend className="mb-4 flex items-center gap-3 text-lg font-bold text-charcoal">
        <span className="flex size-8 items-center justify-center rounded-full bg-charcoal text-sm text-white">
          {n}
        </span>
        {title}
      </legend>
      <div className="grid gap-5 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function Label({
  text,
  hint,
  required = false,
  children,
}: {
  text: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-semibold text-charcoal">
        {text}
        {required && <span className="ms-1 text-bronze">*</span>}
      </span>
      {children}
      {hint && <span className="text-sm text-ink-muted/80">{hint}</span>}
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
              : 'border-stone bg-surface text-charcoal hover:border-bronze'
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
        tone === 'bad' ? 'bg-bad-soft text-bad' : 'bg-white text-ink-muted shadow-sm'
      }`}
    >
      {children}
    </div>
  );
}

// ─── Icons (inline, so the page needs no icon package) ───────────────────────────────────────

const icon = 'size-4 shrink-0';
const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

function PinIcon() {
  return (
    <svg viewBox="0 0 24 24" className={icon} {...stroke} aria-hidden="true">
      <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" className={icon} {...stroke} aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" className={icon} {...stroke} aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <span className="mt-1 flex size-5 shrink-0 items-center justify-center rounded-full bg-bronze/15 text-bronze-dark">
      <svg viewBox="0 0 24 24" className="size-3.5" {...stroke} strokeWidth={3} aria-hidden="true">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    </span>
  );
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" {...stroke} aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg viewBox="0 0 24 24" className={icon} {...stroke} aria-hidden="true">
      <path d="M12 16V4M7 9l5-5 5 5M4 20h16" />
    </svg>
  );
}

/** Points the reading way (left, in RTL); `back` points right. */
function Arrow({ back = false }: { back?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`${icon} ${back ? 'rotate-180' : ''}`}
      {...stroke}
      aria-hidden="true"
    >
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </svg>
  );
}
