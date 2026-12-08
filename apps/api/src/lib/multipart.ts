import type { FastifyRequest } from 'fastify';
import { MAX_FILES_PER_EXPENSE, MAX_UPLOAD_BYTES } from '@grantly/shared';
import { badRequest } from './errors';
import type { IncomingFile } from './images';

export interface ParsedMultipart {
  fields: Record<string, string>;
  files: IncomingFile[];
}

export async function readMultipart(req: FastifyRequest, maxFiles = MAX_FILES_PER_EXPENSE): Promise<ParsedMultipart> {
  if (!req.isMultipart()) {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(body)) if (v !== undefined && v !== null) fields[k] = String(v);
    return { fields, files: [] };
  }
  const fields: Record<string, string> = {};
  const files: IncomingFile[] = [];
  for await (const part of req.parts({ limits: { fileSize: MAX_UPLOAD_BYTES, files: maxFiles, fields: 40, fieldSize: 10_000 } })) {
    if (part.type === 'file') {
      const buffer = await part.toBuffer();
      if (part.file.truncated) throw badRequest(`${part.filename} is larger than 10 MB`);
      if (buffer.length) files.push({ fieldName: part.fieldname, fileName: part.filename || 'file', buffer });
    } else {
      fields[part.fieldname] = String(part.value ?? '');
    }
  }
  if (files.length > maxFiles) throw badRequest(`You can attach up to ${maxFiles} files at a time`);
  return { fields, files };
}

export function emptyToUndefined(fields: Record<string, string>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(fields)) out[k] = v === '' ? undefined : v;
  return out;
}
