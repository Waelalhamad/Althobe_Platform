// The CV, ready for the API as base64. A photo of a CV is shrunk in the browser (a phone photo is
// 3–8 MB); a PDF goes as it is, up to the limit.

const MAX_BYTES = 4 * 1024 * 1024;

export class CvError extends Error {}

export async function readCv(file: File): Promise<string> {
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    if (file.size > MAX_BYTES) throw new CvError('حجم ملف PDF يتجاوز 4 ميغابايت.');
    return toBase64(file);
  }
  if (!file.type.startsWith('image/')) throw new CvError('يُرجى اختيار ملف PDF أو صورة.');
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new CvError('تعذّرت قراءة الصورة. جرّب صورة أخرى أو ملف PDF.');
  });
  try {
    // 2000 px keeps a photographed page readable.
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    );
    if (!blob) throw new CvError('تعذّر تجهيز الصورة. جرّب ملف PDF.');
    return toBase64(blob);
  } finally {
    bitmap.close();
  }
}

/** What a phone sends as it is; it is shrunk well under the server's 3 MB before sending. */
const MAX_PHOTO_INPUT = 10 * 1024 * 1024;

/**
 * A photo for one of the job's questions: turned upright, shrunk to 1600 px and sent as JPEG
 * (about 200–500 KB). An iPhone's HEIC is read where the browser can (Safari); elsewhere the
 * applicant is asked for a JPG.
 */
export async function readPhoto(file: File): Promise<{ base64: string; preview: string }> {
  if (file.size > MAX_PHOTO_INPUT) throw new CvError('حجم الصورة أكبر من 10 ميغابايت.');
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new CvError(
      /hei[cf]/i.test(file.type + file.name)
        ? 'تعذّرت قراءة صورة HEIC على هذا الجهاز. التقط الصورة من الكاميرا مباشرة أو اختر صورة JPG.'
        : 'تعذّرت قراءة الصورة. جرّب صورة أخرى.',
    );
  });
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.82),
    );
    if (!blob) throw new CvError('تعذّر تجهيز الصورة. جرّب صورة أخرى.');
    return { base64: await toBase64(blob), preview: URL.createObjectURL(blob) };
  } finally {
    bitmap.close();
  }
}

const toBase64 = async (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(blob);
  });
