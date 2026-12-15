import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/index.js';
import { buildTextPolicyPdf, buildScannedPdf } from '../scripts/make_fixtures.js';
import { getSession, _clearAllForTests } from '../server/sessions.js';

function startServer() {
  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

async function postPdf(baseUrl, buffer, filename = 'policy.pdf') {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/pdf' }), filename);
  return fetch(`${baseUrl}/api/policy`, { method: 'POST', body: form });
}

test('POST /api/policy: text fixture -> 201 with correct page count', async () => {
  _clearAllForTests();
  const { server, baseUrl } = startServer();
  try {
    const pdf = await buildTextPolicyPdf();
    const res = await postPdf(baseUrl, pdf);
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.pages, 5); // fixture has 5 pages, per scripts/make_fixtures.js
    assert.ok(body.session_id && body.session_id.length > 0);
    assert.ok(body.chars > 0);
    assert.ok(new Date(body.expires_at).getTime() > Date.now());

    // the session is actually queryable afterwards
    const session = getSession(body.session_id);
    assert.ok(session, 'session should be retrievable after upload');
    assert.equal(session.pages.length, 5);
  } finally {
    server.close();
  }
});

test('POST /api/policy: scanned fixture -> 422 SCANNED_PDF', async () => {
  _clearAllForTests();
  const { server, baseUrl } = startServer();
  try {
    const pdf = await buildScannedPdf();
    const res = await postPdf(baseUrl, pdf, 'scanned.pdf');
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.error.code, 'SCANNED_PDF');
  } finally {
    server.close();
  }
});

test('POST /api/policy: non-PDF file -> 415 NOT_PDF', async () => {
  _clearAllForTests();
  const { server, baseUrl } = startServer();
  try {
    const res = await postPdf(baseUrl, Buffer.from('not a pdf, just text'), 'notes.txt');
    assert.equal(res.status, 415);
    const body = await res.json();
    assert.equal(body.error.code, 'NOT_PDF');
  } finally {
    server.close();
  }
});

test('search ranks the correct page for "room rent", "waiting period", "co-payment"', async () => {
  _clearAllForTests();
  const { server, baseUrl } = startServer();
  try {
    const pdf = await buildTextPolicyPdf();
    const res = await postPdf(baseUrl, pdf);
    const { session_id } = await res.json();
    const session = getSession(session_id);
    const { searchIndex } = await import('../server/search/index.js');

    const roomRent = searchIndex(session.index, 'room rent');
    assert.equal(roomRent[0]?.page, 4);

    const waiting = searchIndex(session.index, 'waiting period');
    assert.equal(waiting[0]?.page, 3);

    const copay = searchIndex(session.index, 'co-payment');
    assert.equal(copay[0]?.page, 5);
  } finally {
    server.close();
  }
});
