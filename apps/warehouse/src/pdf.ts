// A PDF of page images (ADR-039). The browser shapes the Arabic and draws the page; a PDF library
// would have to do both again, and most get Arabic wrong. The file format itself is a few objects.

const PT_PER_MM = 72 / 25.4;

async function jpegOf(canvas: HTMLCanvasElement): Promise<Uint8Array<ArrayBuffer>> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.92));
  if (!blob) throw new Error('The page could not be drawn');
  return new Uint8Array(await blob.arrayBuffer());
}

/** One PDF page per canvas, each `widthMm` × `heightMm`. `title` is what a reader shows on top. */
export async function pdfOf(
  pages: HTMLCanvasElement[],
  size: { widthMm: number; heightMm: number },
  title: string,
): Promise<Blob> {
  const width = (size.widthMm * PT_PER_MM).toFixed(2);
  const height = (size.heightMm * PT_PER_MM).toFixed(2);
  const text = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const offsets: number[] = [];
  let at = 0;
  const put = (part: string | Uint8Array<ArrayBuffer>) => {
    const bytes = typeof part === 'string' ? text.encode(part) : part;
    parts.push(bytes);
    at += bytes.length;
  };
  const object = (id: number, dict: string, stream?: Uint8Array<ArrayBuffer>) => {
    offsets[id] = at;
    put(`${id} 0 obj\n${dict}\n`);
    if (stream) {
      put('stream\n');
      put(stream);
      put('\nendstream\n');
    }
    put('endobj\n');
  };
  // UTF-16, as PDF strings hold Arabic.
  const utf16 = [...title]
    .flatMap((c) => c.split(''))
    .map((c) => c.charCodeAt(0).toString(16).padStart(4, '0'))
    .join('');

  put('%PDF-1.4\n%');
  put(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const pageId = (i: number) => 4 + i * 3;
  object(1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>');
  object(
    2,
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`,
  );
  object(3, `<< /Title <feff${utf16}> >>`);
  for (const [i, canvas] of pages.entries()) {
    const id = pageId(i);
    const draw = text.encode(`q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`);
    const jpeg = await jpegOf(canvas);
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents ${id + 1} 0 R /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> >>`,
    );
    object(id + 1, `<< /Length ${draw.length} >>`, draw);
    object(
      id + 2,
      `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
      jpeg,
    );
  }
  const xref = at;
  const count = offsets.length;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id++) put(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
