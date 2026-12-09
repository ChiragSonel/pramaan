import fs from 'node:fs/promises';

/**
 * Inspects leading magic bytes of an uploaded file instead of trusting
 * the client-provided MIME header. Returns normalized { mimeType, docType } or null.
 */
export async function detectFileSignature(filePath) {
  const handle = await fs.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(12);
    const { bytesRead } = await handle.read(buffer, 0, 12, 0);
    if (bytesRead < 4) return null;

    // PDF: %PDF-
    if (
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46
    ) {
      return { mimeType: 'application/pdf', ext: '.pdf', fileKind: 'PDF' };
    }

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytesRead >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return { mimeType: 'image/png', ext: '.png', fileKind: 'PNG' };
    }

    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return { mimeType: 'image/jpeg', ext: '.jpg', fileKind: 'JPG' };
    }

    return null;
  } finally {
    await handle.close();
  }
}

export function inferDocType(originalName = '') {
  const lower = originalName.toLowerCase();
  if (lower.includes('resume') || lower.includes('cv')) return 'Resume';
  if (lower.includes('degree') || lower.includes('cert')) return 'Certificate';
  if (lower.includes('passport') || lower.includes('aadhaar') || lower.includes('id')) return 'Identity Proof';
  if (lower.includes('tax') || lower.includes('pan')) return 'Tax Form';
  if (lower.includes('bank') || lower.includes('salary') || lower.includes('statement')) return 'Financial';
  if (lower.includes('transcript')) return 'Transcript';
  return 'General Document';
}
