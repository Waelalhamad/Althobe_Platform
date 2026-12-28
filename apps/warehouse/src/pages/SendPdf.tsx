import { Alert, Button, Field, Input } from '@althobe/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { api, type ShopContact } from '../api';
import { documentPdf, type DocumentParts, type MadePdf } from '../document-pdf';
import { errorText, whatsappLink } from '../format';
import { Sheet } from './PayWays';

function save(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * A document to send (ADR-039): made as soon as this opens, and again when `version` changes, so one
 * press sends it. Shared from the device, downloaded, or taken to a WhatsApp chat.
 */
export function SendPdf({
  heading,
  version,
  draw,
  phone: known,
  message,
  children,
  onClose,
}: {
  heading: string;
  /** What the document is drawn from: another version is another file. */
  version: string;
  draw: (shop: ShopContact | null) => DocumentParts;
  phone: string;
  message: string;
  /** Choices about the document, above the number to send it to. */
  children?: ReactNode;
  onClose: () => void;
}) {
  const { data: shop, isLoading } = useQuery({
    queryKey: ['shop-contact'],
    queryFn: api.shopContact,
    retry: false,
  });
  const [typed, setPhone] = useState<string | null>(null);
  const phone = typed ?? known;
  const [made, setMade] = useState<MadePdf | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isLoading) return;
    let stale = false;
    setMade(null);
    setError(null);
    // Not at every letter typed.
    const t = setTimeout(() => {
      documentPdf(draw(shop ?? null))
        .then((m) => !stale && setMade(m))
        .catch(() => !stale && setError('ما زبط تجهيز الملف. سكّر النافذة وجرّب مرة تانية'));
    }, 400);
    return () => {
      stale = true;
      clearTimeout(t);
    };
    // `draw` is new at every render; `version` says when what it draws is.
  }, [version, shop, isLoading]);

  const digits = phone.replace(/\D/g, '');
  const canShare = Boolean(made && navigator.canShare?.({ files: [made.file] }));
  const share = async () => {
    try {
      await navigator.share({ files: [made!.file], text: message });
    } catch (e) {
      // Closed without choosing where to send: nothing to say.
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(errorText(e));
    }
  };

  return (
    <Sheet title={heading}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex min-h-72 items-center justify-center rounded-xl bg-surface p-3">
          {made ? (
            <img src={made.preview} alt="شكل الملف" className="max-h-96 rounded shadow" />
          ) : (
            <span className="text-ink-muted">{error ? '' : 'عم يتجهّز…'}</span>
          )}
        </div>
        <div className="flex flex-col gap-3">
          {children}
          <Field label="رقم الواتساب (اختياري)">
            <Input
              dir="ltr"
              inputMode="tel"
              value={phone}
              placeholder="0933 123 456"
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          {canShare && (
            <Button size="lg" onClick={() => void share()}>
              📤 إرسال
            </Button>
          )}
          <Button
            size="lg"
            variant={canShare ? 'secondary' : 'primary'}
            disabled={!made}
            onClick={() => save(made!.file)}
          >
            ⬇ نزّل الملف
          </Button>
          <Button
            size="lg"
            variant="secondary"
            disabled={!made || digits.length < 9}
            onClick={() => {
              save(made!.file);
              window.open(
                `${whatsappLink(phone)}?text=${encodeURIComponent(message)}`,
                '_blank',
                'noopener',
              );
            }}
          >
            نزّل وافتح محادثته بالواتساب
          </Button>
          <p className="text-sm text-ink-muted">
            الواتساب ما بيسمح للسيستم يرفق الملف لحاله: بعد ما تنفتح المحادثة، اسحب الملف من
            التنزيلات وحطه فيها.
          </p>
          {error && <Alert>{error}</Alert>}
        </div>
      </div>
      <Button variant="ghost" onClick={onClose}>
        إغلاق
      </Button>
    </Sheet>
  );
}
