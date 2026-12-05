// The printers are on the PCs, not the server. A small agent on each PC (public/printers/)
// listens on localhost and prints what it is sent on the right printer, with no dialog:
// receipts (XP-T80Q), barcode labels (XP-365B), waybills (XP-480B) and membership cards
// (Evolis). This is the app's side of it. The token is kept in this browser only.

const AGENT = 'http://localhost:9123';
const TOKEN_KEY = 'althobe.printAgentToken';
const OLD_TOKEN_KEY = 'althobe.cardAgentToken';

export type PrintRole = 'receipt' | 'labels' | 'waybill' | 'card';
export const PRINT_ROLES: PrintRole[] = ['receipt', 'labels', 'waybill', 'card'];

export const ROLE_INFO: Record<PrintRole, { name: string; model: string; dpi: number }> = {
  receipt: { name: 'فواتير الكاشير', model: 'XP-T80Q', dpi: 203 },
  labels: { name: 'ملصقات الباركود', model: 'XP-365B', dpi: 203 },
  waybill: { name: 'بوليصة الشحن', model: 'XP-480B', dpi: 203 },
  card: { name: 'كرت العضوية', model: 'Evolis Primacy 2', dpi: 300 },
};

export interface RoleState {
  /** The Windows printer this role prints on, or null when none is installed. */
  printer: string | null;
  installed: boolean;
  ready: boolean;
  /** NOT_INSTALLED · OFFLINE · COVER_OPEN · CARD_JAM · RIBBON_OUT · NO_CARDS, or null. */
  error: string | null;
  ribbon?: 'ok' | 'low' | 'out';
  cards?: 'ok' | 'low' | 'empty';
}

export interface AgentStatus {
  roles: Record<PrintRole, RoleState>;
  /** Every printer installed on this PC (agent 3 and later). */
  printers?: string[];
}

export const agentToken = {
  // An earlier card-only install kept its token under another key.
  get: () => localStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(OLD_TOKEN_KEY) ?? '',
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token.trim()),
};

/** The agent's view of this PC's printers, or null when no agent answers here. */
export async function agentStatus(): Promise<AgentStatus | null> {
  try {
    const res = await fetch(`${AGENT}/status`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<AgentStatus> & RoleState;
    // The first, card-only agent answered with the card's state alone.
    if (!body.roles) return null;
    return body as AgentStatus;
  } catch {
    return null;
  }
}

/** Chooses the Windows printer for a role on this PC (null: back to finding it by name). */
export async function agentChoose(role: PrintRole, printer: string | null): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${AGENT}/config`, {
      method: 'POST',
      headers: { authorization: `Bearer ${agentToken.get()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ [role]: printer }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AgentError('NO_AGENT');
  }
  if (res.status === 401) throw new AgentError('BAD_TOKEN');
  // An agent from before this choice existed answers 404: it must be installed again.
  if (!res.ok) throw new AgentError(res.status === 404 ? 'OLD_AGENT' : 'PRINT_FAILED');
}

export class AgentError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/**
 * Sends pages (base64 PNG at the printer's dots) to a role's printer. The same jobId never
 * prints twice, so a retry after a timeout is safe.
 */
export async function agentPrint(
  role: PrintRole,
  jobId: string,
  pages: string[],
  size: { widthMm: number; heightMm: number },
  copies = 1,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${AGENT}/print`, {
      method: 'POST',
      headers: { authorization: `Bearer ${agentToken.get()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jobId, role, pages, ...size, copies }),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new AgentError('NO_AGENT');
  }
  if (res.status === 401) throw new AgentError('BAD_TOKEN');
  const body = (await res.json().catch(() => ({}))) as { status?: string; error?: string };
  if (!res.ok || body.status !== 'sent') throw new AgentError(body.error ?? 'PRINT_FAILED');
}

export const AGENT_ERRORS: Record<string, string> = {
  NO_AGENT: 'برنامج الطابعات مو شغّال على هالجهاز — شغّل ملف تجهيز الطابعات (الإعدادات ← الطابعات)',
  BAD_TOKEN: 'رمز الطابعات غلط أو ناقص — الصقه بالإعدادات ← الطابعات',
  NOT_INSTALLED: 'الطابعة مو معرّفة على هالجهاز',
  OFFLINE: 'الطابعة مطفية أو مفصولة',
  COVER_OPEN: 'غطا الطابعة مفتوح',
  CARD_JAM: 'في كرت علقان بالطابعة',
  RIBBON_OUT: 'الريبون خلص',
  NO_CARDS: 'الكروت خلصت من الطابعة',
  PRINT_FAILED: 'ما انطبعت — جرّب مرة تانية',
  OLD_AGENT: 'برنامج الطابعات على هالجهاز قديم — شغّل ملف التجهيز مرة تانية لينزل الجديد',
};

export const agentErrorText = (error: unknown) =>
  error instanceof AgentError
    ? (AGENT_ERRORS[error.code] ?? AGENT_ERRORS.PRINT_FAILED!)
    : AGENT_ERRORS.PRINT_FAILED!;
