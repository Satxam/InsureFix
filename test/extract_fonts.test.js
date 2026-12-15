// Regression test for a real Windows bug (found via a live manual walkthrough,
// not caught by any automated test on Linux): pdfjs-dist requires
// standardFontDataUrl to end in a forward slash, but path.sep is '\' on
// Windows, so path.join(...) + path.sep produced an invalid URL there and
// every single upload failed with a generic NOT_PDF on Windows specifically.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STANDARD_FONT_DATA_URL, extractPdf } from '../server/pdf/extract.js';
import { buildTextPolicyPdf } from '../scripts/make_fixtures.js';

test('STANDARD_FONT_DATA_URL always ends in a forward slash, regardless of OS path separator', () => {
  assert.ok(STANDARD_FONT_DATA_URL.endsWith('/'), `got: ${STANDARD_FONT_DATA_URL}`);
  assert.ok(STANDARD_FONT_DATA_URL.startsWith('file://'), `got: ${STANDARD_FONT_DATA_URL}`);
});

test('extractPdf succeeds using the real standard font data url (not mocked)', async () => {
  const pdf = await buildTextPolicyPdf();
  const { pages } = await extractPdf(pdf);
  assert.equal(pages.length, 5);
});
