import { getFontEmbedCSS, toCanvas } from 'html-to-image';
import type { ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
  AgentError,
  agentPrint,
  agentStatus,
  agentToken,
  ROLE_INFO,
  type PrintRole,
} from './print-agent';
import { trackPrint } from './usage';

// Printing through the agent: what is on screen (a receipt, a label, a waybill) is drawn as an
// image at the printer's own dots — 203 dpi on the Xprinters — and sent to the right printer.
// Without an agent on this PC, callers fall back to the browser's print, as before.

const CSS_DPI = 96;
export const mmToDots = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);

let fontCSS: Promise<string> | null = null;

async function imagesLoaded(node: HTMLElement) {
  await Promise.all(
    [...node.querySelectorAll('img')].map(async (img) => img.decode().catch(() => undefined)),
  );
}

/**
 * Thermal heads print black or nothing: grey anti-aliasing would be dithered into speckles, and a
 * barcode's edges must be sharp. Everything lighter than mid-grey becomes white.
 */
function blackAndWhite(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
    const v = d[i + 3]! < 128 || lum > 160 ? 255 : 0;
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * A node on the page, drawn at `dpi`. With `widthMm` (and `heightMm`) the image is exactly that
 * many printer dots, whatever the browser rounded the layout to: scaling a barcode by even a dot
 * blurs its bars.
 */
export async function captureNode(
  node: HTMLElement,
  dpi: number,
  size?: { widthMm: number; heightMm?: number },
  /** Styles for the copy that is drawn, e.g. to bring an off-screen node back to the origin. */
  style?: Partial<CSSStyleDeclaration>,
): Promise<HTMLCanvasElement> {
  await document.fonts.ready;
  await imagesLoaded(node);
  fontCSS ??= getFontEmbedCSS(node);
  const exact = size && {
    canvasWidth: mmToDots(size.widthMm, dpi),
    canvasHeight: size.heightMm
      ? mmToDots(size.heightMm, dpi)
      : Math.round((node.offsetHeight / node.offsetWidth) * mmToDots(size.widthMm, dpi)),
  };
  const canvas = await toCanvas(node, {
    ...(exact ? { pixelRatio: 1, ...exact } : { pixelRatio: dpi / CSS_DPI }),
    backgroundColor: '#ffffff',
    fontEmbedCSS: await fontCSS,
    ...(style ? { style } : {}),
  });
  if (dpi <= 203) blackAndWhite(canvas);
  return canvas;
}

/** A React element drawn off screen at `widthMm` wide, then captured at `dpi`. */
export async function captureElement(
  element: ReactElement,
  widthMm: number,
  dpi: number,
  heightMm?: number,
): Promise<HTMLCanvasElement> {
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${widthMm}mm;background:#fff`;
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(element));
    // Drawn from a copy of the host: without these it would keep the host's off-screen place
    // and come out blank.
    return await captureNode(
      host,
      dpi,
      { widthMm, heightMm },
      { position: 'static', left: '0', top: '0' },
    );
  } finally {
    root.unmount();
    host.remove();
  }
}

/** Cuts a tall image into pages of `heightPx`; the last one is filled out with white. */
export function slicePages(canvas: HTMLCanvasElement, heightPx: number): HTMLCanvasElement[] {
  const pages: HTMLCanvasElement[] = [];
  for (let y = 0; y < canvas.height; y += heightPx) {
    const page = document.createElement('canvas');
    page.width = canvas.width;
    page.height = heightPx;
    const ctx = page.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, page.width, page.height);
    ctx.drawImage(canvas, 0, -y);
    pages.push(page);
  }
  return pages;
}

/** The image centred on a wider page (a 72 mm receipt on the 80 mm roll). */
export function padToWidth(canvas: HTMLCanvasElement, widthPx: number): HTMLCanvasElement {
  if (canvas.width >= widthPx) return canvas;
  const out = document.createElement('canvas');
  out.width = widthPx;
  out.height = canvas.height;
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, Math.round((widthPx - canvas.width) / 2), 0);
  return out;
}

export const png = (canvas: HTMLCanvasElement) => canvas.toDataURL('image/png').split(',')[1]!;

export interface PrintJob {
  pages: string[];
  widthMm: number;
  heightMm: number;
}

/**
 * Prints through the agent when this PC has one with a printer for `role`; returns false when it
 * does not, so the caller can use the browser's print instead. A printer that is there but not
 * ready (no paper, cover open) is an error, not a fallback: nothing would come out either way.
 */
export async function printWithAgent(
  role: PrintRole,
  make: () => Promise<PrintJob>,
  jobId: string = crypto.randomUUID(),
): Promise<boolean> {
  try {
    const state = agentToken.get() ? (await agentStatus())?.roles[role] : undefined;
    if (!state?.installed) {
      trackPrint('NOT_SET_UP');
      return false;
    }
    if (!state.ready) throw new AgentError(state.error ?? 'PRINT_FAILED');
    const job = await make();
    await agentPrint(role, jobId, job.pages, { widthMm: job.widthMm, heightMm: job.heightMm });
    return true;
  } catch (error) {
    trackPrint(error instanceof AgentError ? error.code : 'PRINT_FAILED');
    throw error;
  }
}

export const dpiOf = (role: PrintRole) => ROLE_INFO[role].dpi;
