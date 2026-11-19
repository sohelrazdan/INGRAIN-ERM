import fs from 'node:fs/promises';
import path from 'node:path';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';

export interface ExtractionResult {
  status: 'completed' | 'manual_review_required' | 'failed';
  text: string;
  pageCount?: number;
  reason?: string;
}

const MIN_MEANINGFUL_CHARS = 60;

/**
 * Extracts readable text from PDF or DOCX documents stored on disk.
 * Never fabricates missing text: scanned / image-only PDFs return `manual_review_required`.
 */
export async function extractDocumentText(
  filePath: string,
  originalFilename: string
): Promise<ExtractionResult> {
  const ext = path.extname(originalFilename).toLowerCase().replace(/^\./, '');

  try {
    const buffer = await fs.readFile(filePath);

    if (ext === 'pdf') {
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { totalPages, text } = await extractText(pdf, { mergePages: true });
      const cleaned = sanitizeExtractedText(typeof text === 'string' ? text : '');
      const meaningful = cleaned.replace(/[^A-Za-z0-9]/g, '');

      if (meaningful.length < MIN_MEANINGFUL_CHARS) {
        return {
          status: 'manual_review_required',
          text: cleaned,
          pageCount: totalPages,
          reason:
            'Scanned or image-only PDF detected — insufficient readable text extracted. Manual review required.',
        };
      }

      return {
        status: 'completed',
        text: cleaned,
        pageCount: totalPages,
      };
    }

    if (ext === 'docx') {
      const result = await mammoth.extractRawText({ buffer });
      const cleaned = sanitizeExtractedText(result.value || '');
      const meaningful = cleaned.replace(/[^A-Za-z0-9]/g, '');

      if (meaningful.length < MIN_MEANINGFUL_CHARS) {
        return {
          status: 'manual_review_required',
          text: cleaned,
          reason:
            'DOCX contains little or no readable text (possibly embedded scanned images). Manual review required.',
        };
      }

      return {
        status: 'completed',
        text: cleaned,
      };
    }

    return {
      status: 'manual_review_required',
      text: '',
      reason: `Format .${ext} is not text-extractable for AI resume analysis.`,
    };
  } catch (err) {
    return {
      status: 'failed',
      text: '',
      reason: err instanceof Error ? err.message : 'Unexpected extraction error',
    };
  }
}

export function sanitizeExtractedText(raw: string): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Generates a standards-compliant single-page PDF Buffer containing real selectable text.
 * Used for creating authentic sample resumes on first-run database initialization and in automated tests.
 */
export function buildSimplePdfBuffer(lines: string[]): Buffer {
  const escapePdfText = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const commands: string[] = ['BT', '/F1 11 Tf', '50 760 Td', '15 TL'];
  lines.forEach((line, idx) => {
    const safe = escapePdfText(line.slice(0, 105));
    if (idx === 0) {
      commands.push(`(${safe}) Tj`);
    } else {
      commands.push(`T* (${safe}) Tj`);
    }
  });
  commands.push('ET');

  const streamContent = commands.join('\n');
  const streamBytes = Buffer.byteLength(streamContent, 'utf8');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${streamBytes} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}
