import { Alert, Button, Card, useToast } from '@althobe/ui/components';
import { Link } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, type Member } from '../api';
import { drawCard, pngBase64, type CardFaces } from '../card';
import { errorText } from '../format';
import { shrinkPhoto } from '../photo';
import {
  agentErrorText,
  agentPrint,
  agentStatus,
  agentToken,
  type RoleState,
} from '../print-agent';
import { RoleStateText } from './Printers';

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
  // This PC's card printer through the print agent: undefined while asking, null with no agent.
  const [status, setStatus] = useState<RoleState | null | undefined>(undefined);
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

  const checkPrinter = async () => setStatus((await agentStatus())?.roles.card ?? null);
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
      await agentPrint('card', jobId, [pngBase64(faces.front), pngBase64(faces.back)], {
        widthMm: 85.6,
        heightMm: 54,
      });
    },
    onSuccess: () => toast(`انبعت الكرت للطابعة — ${member.code}`),
    onSettled: () => void checkPrinter(),
  });
  const printError = print.error ? agentErrorText(print.error) : null;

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
          <RoleStateText state={status} />
          <Button variant="ghost" onClick={() => void checkPrinter()}>
            تحديث
          </Button>
        </div>
        {(status === null || !agentToken.get()) && (
          <p className="mb-2 text-sm text-ink-muted">
            الطباعة من الجهاز يلي جنب طابعة Evolis، بعد ما ينجهّز مرة وحدة من{' '}
            <Link to="/settings/printers" className="text-brand underline">
              الإعدادات ← الطابعات
            </Link>
            .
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
