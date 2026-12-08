// The careers page's whole API (ADR-023): open jobs, one job, apply. Public, no session.

export interface Job {
  id: string;
  title: string;
  place: string;
  workType: 'FULL_TIME' | 'PART_TIME';
  description: string;
  requirements: string | null;
  publishedAt: string | null;
}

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
  apply: async (id: string, a: Application, cv: string | null) =>
    request<{ number: number }>(`/jobs/${id}/apply`, {
      ...a,
      age: Number(a.age),
      experienceYears: Number(a.experienceYears),
      ...(cv ? { cv } : {}),
    }),
};

export const WORK_TYPE = { FULL_TIME: 'دوام كامل', PART_TIME: 'دوام جزئي' } as const;

export function errorText(error: unknown): string {
  if (!(error instanceof ApiError)) return 'ما قدرنا نوصل. تأكد من الإنترنت وجرّب مرة تانية.';
  switch (error.code) {
    case 'JOB_NOT_OPEN':
    case 'JOB_NOT_FOUND':
      return 'هالوظيفة تسكّرت وما عاد فيها تقديم.';
    case 'RATE_LIMITED':
      return 'بعتت طلبات كتير ورا بعض. استنى شوي وجرّب.';
    case 'INVALID_CV':
      return 'السيرة الذاتية لازم تكون PDF أو صورة.';
    case 'CV_TOO_LARGE':
      return 'ملف السيرة الذاتية كبير. الحد 4 ميغا.';
    case 'VALIDATION_FAILED':
      return 'في معلومة ناقصة أو مكتوبة غلط. راجع الحقول وجرّب.';
    default:
      return 'صار خطأ. جرّب مرة تانية بعد شوي.';
  }
}
