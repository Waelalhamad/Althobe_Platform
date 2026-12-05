import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  PageTitle,
  Select,
  useToast,
} from '@althobe/ui/components';
import { toSVG } from 'bwip-js/browser';
import { useEffect, useState } from 'react';
import { captureElement, mmToDots, padToWidth, png } from '../print';
import {
  AGENT_ERRORS,
  agentChoose,
  agentErrorText,
  agentPrint,
  agentStatus,
  agentToken,
  PRINT_ROLES,
  ROLE_INFO,
  type AgentStatus,
  type PrintRole,
  type RoleState,
} from '../print-agent';

// الطابعات: one place to set up any laptop for the system's printers. The setup file installs the
// print agent; the token, pasted once, lets this browser use it. Each printer can print a test.

/** One printer's state in a few words. */
export function RoleStateText({ state }: { state: RoleState | null | undefined }) {
  if (state === undefined) return <span className="text-ink-muted">عم أفحص…</span>;
  if (state === null) return <span className="text-ink-muted">برنامج الطابعات مو شغّال هون</span>;
  if (!state.installed) return <span className="text-ink-muted">مو معرّفة على هالجهاز</span>;
  if (!state.ready) {
    return (
      <span className="font-bold text-bad">
        {AGENT_ERRORS[state.error ?? 'PRINT_FAILED'] ?? state.error}
      </span>
    );
  }
  const warn = [
    state.ribbon === 'low' && 'الريبون قرّب يخلص',
    state.cards === 'low' && 'الكروت قرّبت تخلص',
  ].filter(Boolean);
  return (
    <span className="font-bold text-ok">
      جاهزة {warn.length > 0 && <span className="text-warn">· {warn.join(' · ')}</span>}
    </span>
  );
}

/** What a test prints, at each printer's paper: its name, the time, and a barcode to scan. */
const TEST_SIZE: Record<PrintRole, { w: number; h: number }> = {
  receipt: { w: 72, h: 50 },
  labels: { w: 50, h: 30 },
  waybill: { w: 100, h: 150 },
  card: { w: 85.6, h: 54 },
};

function TestPage({ role }: { role: PrintRole }) {
  const { w, h } = TEST_SIZE[role];
  const barcode = toSVG({ bcid: 'code128', text: 'ALTHOBE-TEST', scale: 2, height: 8 });
  return (
    <div
      dir="rtl"
      style={{ width: `${w}mm`, height: `${h}mm`, padding: '2mm', boxSizing: 'border-box' }}
      className="flex flex-col items-center justify-center gap-[1mm] bg-white text-center text-black"
    >
      <div className="font-bold" style={{ fontSize: `${Math.min(w, h) / 6}mm` }}>
        تجربة طباعة
      </div>
      <div style={{ fontSize: '3mm' }}>
        {ROLE_INFO[role].name} · {ROLE_INFO[role].model}
      </div>
      <div style={{ fontSize: '2.6mm' }} dir="ltr">
        {new Date().toLocaleString('en-GB')}
      </div>
      <div
        style={{ width: `${Math.min(w - 6, 60)}mm` }}
        dangerouslySetInnerHTML={{ __html: barcode }}
      />
    </div>
  );
}

async function testPrint(role: PrintRole) {
  const { w, h } = TEST_SIZE[role];
  const dpi = ROLE_INFO[role].dpi;
  let canvas = await captureElement(<TestPage role={role} />, w, dpi, h);
  if (role === 'receipt') canvas = padToWidth(canvas, mmToDots(80, dpi));
  const page = png(canvas);
  await agentPrint(role, crypto.randomUUID(), [page], {
    widthMm: role === 'receipt' ? 80 : w,
    heightMm: role === 'receipt' ? (canvas.height / dpi) * 25.4 : h,
  });
}

export function PrintersPage() {
  const toast = useToast();
  const [status, setStatus] = useState<AgentStatus | null | undefined>(undefined);
  const [token, setToken] = useState(agentToken.get());
  const [saved, setSaved] = useState(agentToken.get() !== '');
  const [busy, setBusy] = useState<PrintRole | null>(null);
  const [error, setError] = useState<string | null>(null);

  const check = async () => {
    setStatus(undefined);
    setStatus(await agentStatus());
  };
  useEffect(() => {
    void check();
  }, []);

  const choose = async (role: PrintRole, printer: string) => {
    setError(null);
    try {
      await agentChoose(role, printer || null);
      toast(printer ? `${ROLE_INFO[role].name}: ${printer}` : 'رجع يدوّر عليها لحاله');
      await check();
    } catch (e) {
      setError(agentErrorText(e));
    }
  };

  const test = async (role: PrintRole) => {
    setBusy(role);
    setError(null);
    try {
      await testPrint(role);
      toast(`انبعتت ورقة تجربة لطابعة ${ROLE_INFO[role].name}`);
    } catch (e) {
      setError(agentErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageTitle intro="تجهيز أي لابتوب لطابعات السيستم: الفواتير، والملصقات، والبوالص، والكروت. كل ورقة بتروح لطابعتها لحالها، بلا نافذة طباعة.">
        الطابعات
      </PageTitle>

      <Card className="mb-4 max-w-3xl">
        <h2 className="mb-2 text-lg font-bold">التجهيز — مرة وحدة على كل لابتوب</h2>
        <ol className="list-inside list-decimal space-y-1">
          <li>وصّل الطابعات، ونزّل تعريف كل وحدة من موقعها (xprinter.net، evolis.com).</li>
          <li>
            نزّل{' '}
            <a className="text-brand underline" href="/printers/install-printers.bat" download>
              ملف تجهيز الطابعات
            </a>{' '}
            وشغّله (إذا حذّر ويندوز: «مزيد من المعلومات» ← «تشغيل على أي حال»). بيعرض شو لقى من
            الطابعات، وبينسخ «رمز الطابعات».
          </li>
          <li>الصق الرمز هون واحفظه، وبعدين «اطبع تجربة» لكل طابعة.</li>
        </ol>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-64 flex-1">
            <Field label="رمز الطابعات (لهالجهاز وهالمتصفح)">
              <Input
                dir="ltr"
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  setSaved(false);
                }}
              />
            </Field>
          </div>
          <Button
            variant="secondary"
            disabled={!token.trim() || saved}
            onClick={() => {
              agentToken.set(token);
              setSaved(true);
              toast('انحفظ الرمز');
            }}
          >
            {saved ? 'محفوظ' : 'حفظ الرمز'}
          </Button>
        </div>
      </Card>

      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-lg font-bold">الطابعات على هالجهاز</h2>
        <Button variant="ghost" onClick={() => void check()}>
          تحديث
        </Button>
      </div>
      {status === null && (
        <div className="mb-3 max-w-3xl">
          <Alert tone="warn">
            برنامج الطابعات مو شغّال على هالجهاز. شغّل ملف التجهيز فوق، وبعدين «تحديث».
          </Alert>
        </div>
      )}
      <div className="grid max-w-3xl gap-3 sm:grid-cols-2">
        {PRINT_ROLES.map((role) => {
          const state = status === undefined ? undefined : (status?.roles[role] ?? null);
          return (
            <Card key={role} className="flex flex-col gap-2">
              <div className="font-bold">{ROLE_INFO[role].name}</div>
              <div className="text-sm text-ink-muted">
                {ROLE_INFO[role].model}
                {state?.printer && (
                  <>
                    {' · '}
                    <span dir="ltr">{state.printer}</span>
                  </>
                )}
              </div>
              <RoleStateText state={state} />
              {status?.printers && (
                <Field label="الطابعة على هالجهاز">
                  <Select
                    dir="ltr"
                    value={state?.printer ?? ''}
                    disabled={!saved}
                    onChange={(e) => void choose(role, e.target.value)}
                  >
                    <option value="">— لحالها حسب الاسم —</option>
                    {status.printers.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <Button
                variant="secondary"
                disabled={!state?.ready || !saved || busy !== null}
                onClick={() => void test(role)}
              >
                {busy === role ? 'عم يطبع…' : 'اطبع تجربة'}
              </Button>
            </Card>
          );
        })}
      </div>
      {error && (
        <div className="mt-3 max-w-3xl">
          <Alert>{error}</Alert>
        </div>
      )}
    </>
  );
}
