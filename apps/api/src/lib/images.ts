import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { ATTACHMENT_MIME, MAX_UPLOAD_BYTES } from '@grantly/shared';
import { badRequest } from './errors';

export interface IncomingFile {
  fieldName: string;
  fileName: string;
  buffer: Buffer;
}

export interface ProcessedFile {
  fileName: string;
  buffer: Buffer;
  mimeType: string;
  extension: string;
  width: number | null;
  height: number | null;
  original: { buffer: Buffer; mimeType: string; extension: string } | null;
}

export interface ImageOptions {
  maxEdge: number;
  quality: number;
  keepOriginal: boolean;
  allowPdf: boolean;
}

const IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function safeFileName(name: string, fallbackExt: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80);
  const stem = base.replace(/\.[^.]*$/, '') || 'receipt';
  return `${stem}.${fallbackExt}`;
}

export async function processUpload(file: IncomingFile, options: ImageOptions): Promise<ProcessedFile> {
  if (file.buffer.length === 0) throw badRequest(`${file.fileName} is empty`);
  if (file.buffer.length > MAX_UPLOAD_BYTES) throw badRequest(`${file.fileName} is larger than 10 MB`);
  const detected = await fileTypeFromBuffer(file.buffer);
  const mime = detected?.mime;
  if (!mime || !(ATTACHMENT_MIME as readonly string[]).includes(mime) || (mime === 'application/pdf' && !options.allowPdf)) {
    throw badRequest(
      `${file.fileName} is not a supported file. Please use JPG, PNG or WEBP${options.allowPdf ? ', or PDF for invoices' : ''}.`,
    );
  }
  if (mime === 'application/pdf') {
    return {
      fileName: safeFileName(file.fileName, 'pdf'),
      buffer: file.buffer,
      mimeType: 'application/pdf',
      extension: 'pdf',
      width: null,
      height: null,
      original: null,
    };
  }
  if (!IMAGE_MIME.has(mime)) throw badRequest(`${file.fileName} is not a supported image`);
  try {
    const { data, info } = await sharp(file.buffer, { failOn: 'error', limitInputPixels: 80_000_000 })
      .rotate()
      .resize({ width: options.maxEdge, height: options.maxEdge, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: options.quality, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    let original: ProcessedFile['original'] = null;
    if (options.keepOriginal) {
      const stripped = await sharp(file.buffer).rotate().toBuffer();
      original = { buffer: stripped, mimeType: mime, extension: detected.ext };
    }
    return {
      fileName: safeFileName(file.fileName, 'jpg'),
      buffer: data,
      mimeType: 'image/jpeg',
      extension: 'jpg',
      width: info.width,
      height: info.height,
      original,
    };
  } catch (err) {
    if (err instanceof Error && 'statusCode' in err) throw err;
    throw badRequest(`${file.fileName} could not be read as an image`);
  }
}
