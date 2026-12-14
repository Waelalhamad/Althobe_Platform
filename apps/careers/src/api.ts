// The careers page's whole API (ADR-023): open jobs, one job, apply. Public, no session.

export interface Job {
  id: string;
  title: string;
  place: string;
  workType: 'FULL_TIME' | 'PART_TIME';
  description: string;
  requirements: string | null;
  publishedAt: string | null;
  /** Its own address (jobs.kashkha.sy/model); null: its id. */
  slug: string | null;
  questions: Question[];
  fieldModes: Record<ConfigurableField, FieldMode>;
  /** Said after applying, instead of the usual words. */
  successMessage: string | null;
}

/** One of the job's own questions (طولك، مقاسك، صورة للوجه…). */
export interface Question {
  id: string;
  label: string;
  type: 'TEXT' | 'NUMBER' | 'CHOICE' | 'YES_NO' | 'PHOTOS';
  required: boolean;
  hint?: string;
  /** NUMBER: the answer's bounds; PHOTOS: how many photos. */
  min?: number;
  max?: number;
  options?: string[];
}

export type FieldMode = 'REQUIRED' | 'OPTIONAL' | 'HIDDEN';
export type ConfigurableField =
  | 'education'
  | 'experienceYears'
  | 'currentlyWorking'
  | 'experience'
  | 'skills'
  | 'expectedSalary'
  | 'availableFrom'
  | 'cv'
  | 'whatsapp'
  | 'email'
  | 'message';

export interface Application {
  fullName: string;
  gender: 'MALE' | 'FEMALE' | '';
  age: string;
  city: string;
  phone: string;
  whatsapp: string;
  email: string;
  education: string;
  experienceYears: string;
  experience: string;
  skills: string;
  currentlyWorking: boolean | null;
  expectedSalary: string;
  availableFrom: string;
  message: string;
  website: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/v1/careers${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? null : JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as {
    data?: T;
    error?: { code: string };
  };
  if (!response.ok) throw new ApiError(response.status, json.error?.code ?? 'NETWORK');
  return json.data as T;
}

export const api = {
  jobs: async () => request<Job[]>('/jobs'),
  job: async (id: string) => request<Job>(`/jobs/${id}`),
  apply: async (
    id: string,
    a: Application,
    extra: {
      cv: string | null;
      answers: Record<string, string | number | boolean>;
      photos: Record<string, string[]>;
    },
  ) =>
    request<{ number: number }>(`/jobs/${id}/apply`, {
      ...a,
      age: Number(a.age),
      // A field the job does not ask is sent empty.
      experienceYears: a.experienceYears === '' ? null : Number(a.experienceYears),
      ...(extra.cv ? { cv: extra.cv } : {}),
      answers: extra.answers,
      photos: extra.photos,
    }),
};

export const WORK_TYPE = { FULL_TIME: 'دوام كامل', PART_TIME: 'دوام جزئي' } as const;

export function errorText(error: unknown): string {
  if (!(error instanceof ApiError))
    return 'تعذّر الاتصال. تأكّد من اتصالك بالإنترنت وحاول مرة أخرى.';
  // Too big to be taken at all: the photos, together.
  if (error.status === 413) return 'حجم الصور كبير. احذف بعضها أو اختر صورًا أصغر وحاول مجددًا.';
  switch (error.code) {
    case 'JOB_NOT_OPEN':
    case 'JOB_NOT_FOUND':
      return 'أُغلق باب التقديم على هذه الوظيفة.';
    case 'RATE_LIMITED':
      return 'أرسلت عدة طلبات متتالية. يُرجى الانتظار قليلًا ثم المحاولة مجددًا.';
    case 'INVALID_CV':
      return 'يجب أن تكون السيرة الذاتية ملف PDF أو صورة.';
    case 'CV_TOO_LARGE':
      return 'حجم ملف السيرة الذاتية كبير، والحد الأقصى 4 ميغابايت.';
    case 'INVALID_PHOTO':
      return 'إحدى الصور ليست بصيغة مدعومة. اختر صورة JPG أو PNG.';
    case 'PHOTO_TOO_LARGE':
      return 'حجم الصور كبير. احذف بعضها أو اختر صورًا أصغر وحاول مجددًا.';
    case 'VALIDATION_FAILED':
      return 'بعض المعلومات ناقصة أو غير صحيحة. يُرجى مراجعة الحقول والمحاولة مجددًا.';
    default:
      return 'حدث خطأ غير متوقّع. يُرجى المحاولة بعد قليل.';
  }
}
