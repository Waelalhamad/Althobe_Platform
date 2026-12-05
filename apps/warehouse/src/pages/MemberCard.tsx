import { Alert, Button, Card, Field, Input, useToast } from '@althobe/ui/components';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, type Member } from '../api';
import { drawCard, pngBase64, type CardFaces } from '../card';
import { errorText } from '../format';
import { shrinkPhoto } from '../photo';
import {
  AGENT_ERRORS,
  AgentError,
  agentPrint,
  agentStatus,
  agentToken,
  type AgentStatus,
} from '../print-agent';

/**
 * كرت العضوية (ADR-021, phase 2): the member's photo, both faces as they will print, and printing
 * on the Evolis printer through the agent on this PC. Every card costs a ribbon panel and a card,
 * so the faces can be checked (or downloaded) before anything is printed.
 */
export function MemberCardSection({ member, canEdit }: { member: Member; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [faces, setFaces] = useState<CardFaces | null>(null);
  const [drawError, setDrawError] = useState<string | null>(null);
  const [status, setStatus] = useState<AgentStatus | null | undefined>(undefined);
  const [token, setToken] = useState(agentToken.get());
  // One job per card as drawn: a second click on the same card does not print a second one.
  const [jobId, setJobId] = useState(() => crypto.randomUUID());
  // Bumped after a new photo, so the card is drawn again with it.
  const [photoVersion, setPhotoVersion] = useState(0);

  useEffect(() => {
    let live = true;
    setFaces(null);
    setJobId(crypto.randomUUID());
    const photo = member.hasPhoto ? `/api/v1/members/${member.id}/photo?v=${photoVersion}` : null;
    drawCard(member, photo)
      .then((f) => live && setFaces(f))
      .catch((e: unknown) => live && setDrawError(String(e)));
    return () => {
      live = false;
    };
  }, [member, photoVersion]);

  const checkPrinter = async () => setStatus(await agentStatus());
  useEffect(() => {
    void checkPrinter();
  }, []);

  const upload = useMutation({
    mutationFn: async (file: File) =>
      api.uploadMemberPhoto(member.id, (await shrinkPhoto(file)).image),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['loyalty'] });
      setPhotoVersion((v) => v + 1);
      toast('انحفظت الصورة');
    },
  });

  const print = useMutation({
    mutationFn: async () => {
      if (!faces) return;
      await agentPrint(jobId, pngBase64(faces.front), pngBase64(faces.back));
    },
    onSuccess: () => toast(`انبعت الكرت للطابعة — ${member.code}`),
    onSettled: () => void checkPrinter(),
  });
  const printError =
    print.error instanceof AgentError
      ? (AGENT_ERRORS[print.error.code] ?? AGENT_ERRORS.PRINT_FAILED)
      : print.error
        ? errorText(print.error)
        : null;

  const download = (face: HTMLCanvasElement, side: string) => {
    const a = document.createElement('a');
    a.href = face.toDataURL('image/png');
    a.download = `${member.code}-${side}.png`;
    a.click();
  };

  return (
    <Card className="mb-4">
      <h2 className="mb-3 text-lg font-bold">كرت العضوية</h2>
      {drawError && <Alert>ما قدرت أرسم الكرت: {drawError}</Alert>}
      <div className="mb-3 grid gap-3 md:grid-cols-2">
        {faces ? (
          <>
            <Face canvas={faces.front} label="الوجه" />
            <Face canvas={faces.back} label="الظهر" />
          </>
        ) : (
          <p className="text-ink-muted">جارٍ رسم الكرت…</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {canEdit && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate(file);
                e.target.value = '';
              }}
            />
            <Button
              variant="secondary"
              disabled={upload.isPending}
              onClick={() => fileRef.current?.click()}
            >
              {member.hasPhoto ? 'غيّر الصورة' : '📷 صورة للكرت'}
            </Button>
          </>
        )}
        {faces && (
          <>
            <Button variant="ghost" onClick={() => download(faces.front, 'front')}>
              تنزيل الوجه
            </Button>
            <Button variant="ghost" onClick={() => download(faces.back, 'back')}>
              تنزيل الظهر
            </Button>
          </>
        )}
      </div>
      {upload.isError && <Alert>{errorText(upload.error)}</Alert>}

      <div className="mt-4 rounded-xl bg-surface p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="font-bold">طابعة الكروت:</span>
          <PrinterState status={status} />
          <Button variant="ghost" onClick={() => void checkPrinter()}>
            تحديث
          </Button>
        </div>
        {status !== null && status !== undefined && !token && (
          <div className="mb-2 flex flex-wrap items-end gap-2">
            <div className="min-w-64 flex-1">
              <Field label="رمز الطابعة (من نافذة التجهيز، مرة وحدة على هالجهاز)">
                <Input dir="ltr" onChange={(e) => setToken(e.target.value)} />
              </Field>
            </div>
            <Button
              variant="secondary"
              disabled={!token.trim()}
              onClick={() => agentToken.set(token)}
            >
              حفظ الرمز
            </Button>
          </div>
        )}
        {status === null && (
          <p className="mb-2 text-sm text-ink-muted">
            الطباعة من الجهاز يلي جنب طابعة Evolis بس. شغّل عليه{' '}
            <a className="text-brand underline" href="/card-agent/install-card-agent.bat" download>
              ملف تجهيز طابعة الكروت
            </a>{' '}
            مرة وحدة، والصق الرمز يلي بيطلع.
          </p>
        )}
        <Button
          disabled={!faces || !status?.ready || !agentToken.get() || print.isPending}
          onClick={() => print.mutate()}
        >
          🖨 اطبع الكرت
        </Button>
        {printError && <Alert>{printError}</Alert>}
        {print.isSuccess && (
          <p className="mt-2 text-sm text-ink-muted">
            طلع غلط؟ صلّح وارسم من جديد — الطباعة التانية لنفس الكرت ما بتنعاد إلا بعد ما يتغيّر.
          </p>
        )}
      </div>
    </Card>
  );
}

function Face({ canvas, label }: { canvas: HTMLCanvasElement; label: string }) {
  const [src] = useState(() => canvas.toDataURL('image/png'));
  return (
    <figure>
      <img
        src={src}
        alt={label}
        className="w-full rounded-[3.5%] border border-stone shadow"
        style={{ aspectRatio: '1017 / 648' }}
      />
      <figcaption className="mt-1 text-center text-sm text-ink-muted">{label}</figcaption>
    </figure>
  );
}

function PrinterState({ status }: { status: AgentStatus | null | undefined }) {
  if (status === undefined) return <span className="text-ink-muted">عم أفحص…</span>;
  if (status === null) return <span className="text-ink-muted">مو موصولة بهالجهاز</span>;
  if (!status.ready) {
    return (
      <span className="font-bold text-bad">
        {AGENT_ERRORS[status.error ?? 'PRINT_FAILED'] ?? status.error}
      </span>
    );
  }
  const warn = [
    status.ribbon === 'low' && 'الريبون قرّب يخلص',
    status.cards === 'low' && 'الكروت قرّبت تخلص',
  ].filter(Boolean);
  return (
    <span className="font-bold text-ok">
      جاهزة {warn.length > 0 && <span className="text-warn">· {warn.join(' · ')}</span>}
    </span>
  );
}
