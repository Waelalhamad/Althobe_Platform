import { toCanvas } from 'bwip-js/browser';
import type { Member } from './api';

// The Kashkha membership card (ADR-021, phase 2): two faces drawn on a canvas at exactly the
// printer's dots — 85.6 × 54 mm at 300 dpi = 1017 × 648 px — so the Evolis driver maps each
// pixel to one dot with no scaling. The printer only ever receives these two images; changing
// the design means changing this file and the texts below, never the print agent.

export const CARD_W = 1017;
export const CARD_H = 648;

/** Every text on the card that is not the member's, in one place. */
export const CARD_TEXT = {
  label: 'MEMBER CARD',
  tier: 'العضوية الذهبية',
  title: 'بطاقة عضوية كشخة',
  number: 'رقم العضوية',
  since: 'عضو منذ',
  branch: 'الفرع',
  branchName: 'الباب',
  benefitsTitle: 'مزايا عضويتك',
  benefits: [
    ['نقاط على كل شرية', 'بتتجمع وبتتصرف بشراك الجاي'],
    ['هدية بعيد ميلادك', 'منبعتلك مفاجأة بمناسبتك'],
    ['عروض خاصة للأعضاء', 'قبل الكل، بالمواسم والأعياد'],
    ['أولوية بالمقاسات والتفصيل', 'موديلك محجوز إلك'],
  ],
  show: 'قدّم البطاقة عند كل شرية',
  hall: 'الصالة 0987 070 365',
  online: 'أونلاين 0987 070 360',
  instagram: '@kashkha.arabthobe',
  footer: 'البطاقة شخصية · حلب، الباب، جانب جامع فاطمة الزهراء',
} as const;

const C = {
  night: '#1d1f22',
  cream: '#f4efe5',
  bronze: '#a77a43',
  red: '#7a1f24',
  ink: '#1d1f22',
  inkSoft: '#3a342d',
  grey: '#b3ada2',
  pale: '#ece6da',
  rule: '#d8c8ac',
};

/**
 * The name's font. HSDream (the design's display face) is not in the app yet; until its file and
 * licence arrive the name is set in Somar Bold.
 */
const NAME_FONT = 'Somar';
const FONT = 'Somar, sans-serif';
/** Digits from the system font: Somar's "0" reads as «٥» (docs/brand.md). */
const DIGITS = 'Arial, sans-serif';

async function image(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

function canvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const el = document.createElement('canvas');
  el.width = CARD_W;
  el.height = CARD_H;
  const ctx = el.getContext('2d')!;
  ctx.direction = 'rtl';
  ctx.textBaseline = 'alphabetic';
  return [el, ctx];
}

function foil(ctx: CanvasRenderingContext2D, x0: number, x1: number) {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, '#8c632f');
  g.addColorStop(0.35, '#f0d6a2');
  g.addColorStop(0.6, '#c49a5e');
  g.addColorStop(1, '#e8c98f');
  return g;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Text that may hold digits: Arabic in Somar, the digits in the system font, by direction. */
function text(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  o: {
    size: number;
    weight?: number;
    color: string | CanvasGradient;
    align?: CanvasTextAlign;
    font?: string;
    spacing?: number;
    ltr?: boolean;
  },
) {
  ctx.save();
  ctx.font = `${o.weight ?? 700} ${o.size}px ${o.font ?? FONT}`;
  ctx.fillStyle = o.color;
  ctx.textAlign = o.align ?? 'right';
  ctx.direction = o.ltr ? 'ltr' : 'rtl';
  if (o.spacing) ctx.letterSpacing = `${o.spacing}px`;
  ctx.fillText(s, x, y);
  ctx.restore();
}

/** The Sadu band, repeated across the card at `height` px. */
function sadu(ctx: CanvasRenderingContext2D, band: HTMLImageElement, y: number, height: number) {
  const w = (band.width / band.height) * height;
  for (let x = 0; x < CARD_W; x += w) ctx.drawImage(band, x, y, w, height);
}

/** A barcode or QR drawn by bwip-js at a whole number of dots per module. */
function symbol(bcid: 'qrcode' | 'code128', code: string, maxW: number, maxH: number) {
  const probe = document.createElement('canvas');
  toCanvas(probe, { bcid, text: code, scale: 1, height: 10, paddingwidth: 0, paddingheight: 0 });
  const scale = Math.max(
    1,
    Math.floor(Math.min(maxW / probe.width, bcid === 'qrcode' ? maxH / probe.height : Infinity)),
  );
  const out = document.createElement('canvas');
  toCanvas(out, {
    bcid,
    text: code,
    scale,
    // Code128: height in millimetres at 72 dpi units; set from the room left.
    ...(bcid === 'code128' ? { height: (maxH / scale / 72) * 25.4 } : {}),
    paddingwidth: 0,
    paddingheight: 0,
  });
  return out;
}

export interface CardFaces {
  front: HTMLCanvasElement;
  back: HTMLCanvasElement;
}

/** Both faces of a member's card. `photo` is the member photo's address, or null. */
export async function drawCard(member: Member, photo: string | null): Promise<CardFaces> {
  await Promise.all(['400', '600', '700'].map(async (w) => document.fonts.load(`${w} 40px Somar`)));
  const [logo, emblem, band, face] = await Promise.all([
    image('/card/kashkha-logo-dark.svg'),
    image('/card/kashkha-emblem.svg'),
    image('/card/sadu.png'),
    photo ? image(photo).catch(() => null) : Promise.resolve(null),
  ]);

  // ── Front ────────────────────────────────────────────────────────────────────────────────
  const [front, f] = canvas();
  f.fillStyle = C.night;
  f.fillRect(0, 0, CARD_W, CARD_H);
  // The emblem, faint, behind the photo.
  f.save();
  f.globalAlpha = 0.07;
  f.drawImage(emblem, -120, 260, 470, 478);
  f.restore();

  const right = CARD_W - 52;
  text(f, CARD_TEXT.label, 52, 70, {
    size: 17,
    color: C.grey,
    align: 'left',
    font: DIGITS,
    spacing: 7,
    ltr: true,
  });
  // The tier, on a foil pill.
  f.save();
  f.font = `700 22px ${FONT}`;
  const pillW = f.measureText(CARD_TEXT.tier).width + 56;
  roundRect(f, 52, 90, pillW, 44, 22);
  f.fillStyle = foil(f, 52, 52 + pillW);
  f.fill();
  f.restore();
  text(f, CARD_TEXT.tier, 52 + pillW / 2, 120, { size: 22, color: C.ink, align: 'center' });

  // The logo, top right: 1220 × 650 artwork.
  const logoW = 250;
  f.drawImage(logo, right - logoW, 28, logoW, (logoW * 650) / 1220);

  // The photo in a foil frame, or the emblem when there is none.
  const px = 52;
  const py = 184;
  const pw = 240;
  const ph = 302;
  roundRect(f, px - 6, py - 6, pw + 12, ph + 12, 22);
  f.fillStyle = foil(f, px, px + pw);
  f.fill();
  roundRect(f, px, py, pw, ph, 16);
  f.fillStyle = '#2a2c30';
  f.fill();
  f.save();
  roundRect(f, px, py, pw, ph, 16);
  f.clip();
  if (face) {
    // Cover: fill the frame, cut what is left over, keep the face centred.
    const s = Math.max(pw / face.width, ph / face.height);
    const w = face.width * s;
    const h = face.height * s;
    f.drawImage(face, px + (pw - w) / 2, py + (ph - h) / 2, w, h);
  } else {
    f.globalAlpha = 0.5;
    f.drawImage(emblem, px + 30, py + 60, pw - 60, ((pw - 60) * 630) / 620);
  }
  f.restore();

  text(f, CARD_TEXT.title, right, 214, { size: 22, weight: 600, color: C.bronze });
  // The name: as large as fits beside the photo.
  let size = 56;
  f.font = `700 ${size}px ${NAME_FONT}`;
  while (size > 30 && f.measureText(member.nameAr).width > right - 340) {
    size -= 2;
    f.font = `700 ${size}px ${NAME_FONT}`;
  }
  text(f, member.nameAr, right, 270, { size, font: NAME_FONT, color: foil(f, 340, right) });
  if (member.nameEn) {
    text(f, member.nameEn.toUpperCase(), right, 315, {
      size: 24,
      color: '#c4beb3',
      font: DIGITS,
      spacing: 4,
      ltr: true,
    });
  }
  const rule = f.createLinearGradient(332, 0, right, 0);
  rule.addColorStop(0, 'rgba(167,122,67,0)');
  rule.addColorStop(0.4, C.bronze);
  rule.addColorStop(1, '#e8c98f');
  f.fillStyle = rule;
  f.fillRect(332, 347, right - 332, 3);

  const since = new Date(member.createdAt);
  const fields: [string, string, number, CanvasTextAlign][] = [
    [CARD_TEXT.number, member.code, right, 'right'],
    [
      CARD_TEXT.since,
      `${String(since.getMonth() + 1).padStart(2, '0')} / ${since.getFullYear()}`,
      640,
      'center',
    ],
    [CARD_TEXT.branch, CARD_TEXT.branchName, 340, 'left'],
  ];
  for (const [label, value, x, align] of fields) {
    text(f, label, x, 392, { size: 19, weight: 600, color: C.grey, align });
    const latin = /^[\w\s/-]+$/.test(value);
    text(f, value, x, 432, {
      size: 27,
      color: C.pale,
      align,
      ...(latin ? { font: DIGITS, ltr: true, spacing: 1 } : {}),
    });
  }
  sadu(f, band, CARD_H - 52, 52);

  // ── Back ─────────────────────────────────────────────────────────────────────────────────
  const [back, b] = canvas();
  b.fillStyle = C.cream;
  b.fillRect(0, 0, CARD_W, CARD_H);
  sadu(b, band, 0, 38);

  text(b, CARD_TEXT.benefitsTitle, right, 108, { size: 44, color: C.red });
  CARD_TEXT.benefits.forEach(([title, sub], i) => {
    const y = 160 + i * 80;
    b.save();
    b.translate(right - 8, y - 9);
    b.rotate(Math.PI / 4);
    b.fillStyle = C.red;
    b.fillRect(-8, -8, 16, 16);
    b.restore();
    text(b, title, right - 30, y, { size: 25, color: C.ink });
    text(b, sub, right - 30, y + 32, { size: 19, weight: 600, color: C.inkSoft });
  });

  // The QR code in a white, bronze-edged box; the barcode under it. Both carry the card number.
  const qx = 52;
  const qy = 66;
  const qs = 250;
  roundRect(b, qx, qy, qs, qs, 18);
  b.fillStyle = '#ffffff';
  b.fill();
  b.lineWidth = 4;
  b.strokeStyle = C.bronze;
  b.stroke();
  const qr = symbol('qrcode', member.code, qs - 36, qs - 36);
  b.imageSmoothingEnabled = false;
  b.drawImage(qr, Math.round(qx + (qs - qr.width) / 2), Math.round(qy + (qs - qr.height) / 2));
  const bar = symbol('code128', member.code, 310, 62);
  const barX = Math.round(qx + qs / 2 - bar.width / 2);
  b.fillStyle = '#ffffff';
  b.fillRect(barX - 14, 334, bar.width + 28, bar.height + 12);
  b.drawImage(bar, barX, 340);
  text(b, member.code, qx + qs / 2, 340 + bar.height + 36, {
    size: 22,
    color: C.ink,
    align: 'center',
    font: DIGITS,
    ltr: true,
    spacing: 3,
  });
  text(b, CARD_TEXT.show, qx + qs / 2, 340 + bar.height + 68, {
    size: 18,
    weight: 600,
    color: C.inkSoft,
    align: 'center',
  });

  b.fillStyle = C.rule;
  b.fillRect(52, 560, CARD_W - 104, 2);
  text(b, CARD_TEXT.hall, right, 600, { size: 21, color: C.ink });
  text(b, CARD_TEXT.online, CARD_W / 2 + 40, 600, { size: 21, color: C.ink, align: 'center' });
  text(b, CARD_TEXT.instagram, 52, 600, {
    size: 22,
    color: C.ink,
    align: 'left',
    font: DIGITS,
    ltr: true,
  });
  text(b, CARD_TEXT.footer, CARD_W / 2, 634, {
    size: 15,
    weight: 600,
    color: '#4a443c',
    align: 'center',
  });

  return { front, back };
}

/** A face as base64 PNG, for the print agent. */
export function pngBase64(face: HTMLCanvasElement): string {
  return face.toDataURL('image/png').split(',')[1]!;
}
