// extract.js — turns a PDF buffer into pages[] of cleaned text, per §8.
// Detects encrypted and scanned (image-only) PDFs and reports them as typed errors.

import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const pdfjsPackageJsonPath = require.resolve('pdfjs-dist/package.json');
const pdfjsRoot = path.dirname(pdfjsPackageJsonPath);

// Use the legacy (Node-compatible) build; point the worker at its matching file
// so pdfjs doesn't try to fetch one from a CDN.
const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
// Same class of bug as standardFontDataUrl below: pdfjs treats this as a
// URL, so a raw Windows path with backslashes is invalid there too.
pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
  path.join(pdfjsRoot, 'legacy', 'build', 'pdf.worker.mjs')
).href;

export class PolicyPdfError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PolicyPdfError';
    this.code = code; // one of: NOT_PDF, ENCRYPTED, SCANNED_PDF, EMPTY, TOO_LARGE
  }
}

const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');

export function looksLikePdf(buffer) {
  return buffer.subarray(0, 5).equals(PDF_MAGIC);
}

// Scanned-PDF heuristic thresholds — tune on fixtures per §8.
export const SCANNED_MEDIAN_CHARS_THRESHOLD = 200;
export const SCANNED_SPARSE_PAGE_CHARS_THRESHOLD = 50;
export const SCANNED_SPARSE_PAGE_FRACTION = 0.5;
export const MAX_PAGES = 200;

function median(nums) {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

// Join text items on a page using their x/y positions: insert a newline when a
// new item starts a visually new line (its y moved), otherwise a space.
function joinTextItems(items) {
  let out = '';
  let lastY = null;
  for (const item of items) {
    const y = item.transform?.[5];
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) {
      out += '\n';
    } else if (out.length > 0) {
      out += ' ';
    }
    out += item.str ?? '';
    lastY = y ?? lastY;
  }
  return out;
}

function cleanPageText(raw) {
  return raw
    // Rejoin words hyphenated across line breaks: "insur-\nance" -> "insurance"
    .replace(/(\w)-\n(\w)/g, '$1$2')
    // Collapse all whitespace runs (including newlines) to single spaces
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract per-page text from a PDF buffer.
 * @param {Buffer} buffer
 * @returns {Promise<{ pages: string[] }>} pages[i] is the cleaned text of page i+1
 * @throws {PolicyPdfError} ENCRYPTED | SCANNED_PDF | EMPTY
 */
// pdfjs requires this to end in a forward slash, which path.sep is NOT on
// Windows (it's '\\') — build a proper file:// URL instead, which always
// normalizes to forward slashes regardless of OS.
export const STANDARD_FONT_DATA_URL = pathToFileURL(
  path.join(pdfjsRoot, 'standard_fonts') + path.sep
).href;

export async function extractPdf(buffer) {
  let doc;
  let loadingTask;
  try {
    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      standardFontDataUrl: STANDARD_FONT_DATA_URL,
    });
    doc = await loadingTask.promise;
  } catch (err) {
    if (err?.name === 'PasswordException') {
      throw new PolicyPdfError('ENCRYPTED', 'This PDF is password-protected.');
    }
    throw new PolicyPdfError('NOT_PDF', 'This file could not be read as a PDF.');
  }

  if (doc.numPages > MAX_PAGES) {
    await loadingTask.destroy();
    throw new PolicyPdfError('TOO_LARGE', `PDF has ${doc.numPages} pages (max ${MAX_PAGES}).`);
  }

  const rawPages = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    rawPages.push(joinTextItems(content.items));
    page.cleanup();
  }
  await loadingTask.destroy();

  if (rawPages.length === 0) {
    throw new PolicyPdfError('EMPTY', 'This PDF has no pages.');
  }

  const pages = rawPages.map(cleanPageText);
  const charCounts = pages.map((p) => p.length);
  const totalChars = charCounts.reduce((a, b) => a + b, 0);

  // A multi-page document with literally zero extractable text is the
  // classic image-only ("scanned") signature — report it as SCANNED_PDF
  // rather than EMPTY, so the user gets the actionable message.
  if (totalChars === 0) {
    throw new PolicyPdfError(
      'SCANNED_PDF',
      'This PDF appears to be scanned images without a text layer; OCR is not supported.'
    );
  }

  const medianChars = median(charCounts);
  const sparsePages = charCounts.filter((c) => c < SCANNED_SPARSE_PAGE_CHARS_THRESHOLD).length;
  const sparseFraction = sparsePages / pages.length;

  if (
    medianChars < SCANNED_MEDIAN_CHARS_THRESHOLD &&
    sparseFraction > SCANNED_SPARSE_PAGE_FRACTION
  ) {
    throw new PolicyPdfError(
      'SCANNED_PDF',
      'This PDF appears to be scanned images without a text layer; OCR is not supported.'
    );
  }

  return { pages };
}
