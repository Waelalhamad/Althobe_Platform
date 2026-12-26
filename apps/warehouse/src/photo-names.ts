// Photos named by product code (ADR-033): THW-2P-MA-GU-ZAH-FK-RAY-BTR-main-2.jpg.

/** What a photo shows, by the word after the code, in the order a product's photos are kept. */
const SHOWS = ['main', 'zip', 'collar', 'cuff', 'pocket', 'extra'];
const NAME = /^(.+?)-(main|zip|collar|cuff|pocket|extra|ref)(?:-(\d+))?\.(?:jpe?g|png|webp)$/i;

export interface Shot {
  code: string;
  shows: string;
  n: number;
}

/** The photo's product and place from its name; null when it is not named that way. */
export function shotOf(name: string): Shot | null {
  const m = NAME.exec(name);
  if (!m) return null;
  return { code: m[1]!.toUpperCase(), shows: m[2]!.toLowerCase(), n: Number(m[3] ?? 1) };
}

/** The whole piece first, then its details. */
export const inOrder = (a: Shot, b: Shot) =>
  SHOWS.indexOf(a.shows) - SHOWS.indexOf(b.shows) || a.n - b.n;
