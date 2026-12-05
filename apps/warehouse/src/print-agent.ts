// The card printer is a USB Evolis on the PC beside it; the server cannot reach it. A small
// agent on that PC (public/card-agent/) listens on localhost and prints the two faces it is sent
// (ADR-021, phase 2). This is the app's side of it. The token is kept in this browser only.

const AGENT = 'http://localhost:9123';
const TOKEN_KEY = 'althobe.cardAgentToken';

export interface AgentStatus {
  printer: string;
  installed: boolean;
  ready: boolean;
  ribbon: 'ok' | 'low' | 'out';
  cards: 'ok' | 'low' | 'empty';
  /** NOT_INSTALLED · OFFLINE · COVER_OPEN · CARD_JAM · RIBBON_OUT · NO_CARDS, or null. */
  error: string | null;
}

export const agentToken = {
  get: () => localStorage.getItem(TOKEN_KEY) ?? '',
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token.trim()),
};

/** The agent's view of the printer, or null when no agent answers on this PC. */
export async function agentStatus(): Promise<AgentStatus | null> {
  try {
    const res = await fetch(`${AGENT}/status`, { signal: AbortSignal.timeout(3000) });
    return res.ok ? ((await res.json()) as AgentStatus) : null;
  } catch {
    return null;
  }
}

export class AgentError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Sends both faces (base64 PNG, 1017 × 648); the same jobId never prints twice. */
export async function agentPrint(jobId: string, front: string, back: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${AGENT}/print`, {
      method: 'POST',
      headers: { authorization: `Bearer ${agentToken.get()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jobId, front, back, copies: 1 }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new AgentError('NO_AGENT');
  }
  if (res.status === 401) throw new AgentError('BAD_TOKEN');
  const body = (await res.json().catch(() => ({}))) as { status?: string; error?: string };
  if (!res.ok || body.status !== 'sent') throw new AgentError(body.error ?? 'PRINT_FAILED');
}

export const AGENT_ERRORS: Record<string, string> = {
  NO_AGENT:
    'برنامج طابعة الكروت مو شغّال على هالجهاز — شغّل ملف التجهيز على الجهاز يلي جنب الطابعة',
  BAD_TOKEN: 'رمز الطابعة غلط — انسخه من نافذة التجهيز والصقه هون',
  NOT_INSTALLED: 'طابعة Evolis مو معرّفة على هالجهاز',
  OFFLINE: 'الطابعة مطفية أو مفصولة',
  COVER_OPEN: 'غطا الطابعة مفتوح',
  CARD_JAM: 'في كرت علقان بالطابعة',
  RIBBON_OUT: 'الريبون خلص',
  NO_CARDS: 'الكروت خلصت من الطابعة',
  BAD_SIZE: 'صورة الكرت مو بالمقاس الصح',
  PRINT_FAILED: 'ما انطبع الكرت — جرّب مرة تانية',
};
