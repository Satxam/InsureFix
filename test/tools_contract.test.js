// Deterministic token for this test file, independent of whatever the
// developer's real .env happens to contain. Set before any module that
// loads config.js (dotenv never overwrites an already-set env var).
process.env.TOOL_TOKEN = 'test-tool-token-0123456789abcdef';
process.env.BOLNA_API_KEY = 'test-fake-bolna-key-should-never-leak';
process.env.PUBLIC_BASE_URL = '';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/index.js';
import { config } from '../server/config.js';
import { _clearAllForTests } from '../server/sessions.js';
import { _clearRateLimitsForTests } from '../server/rateLimit.js';
import { buildTextPolicyPdf, buildPromptInjectionPdf } from '../scripts/make_fixtures.js';

function startServer() {
  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

async function uploadPolicy(baseUrl, buffer) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/pdf' }), 'policy.pdf');
  const res = await fetch(`${baseUrl}/api/policy`, { method: 'POST', body: form });
  return res.json();
}

function authed(body) {
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.toolToken}`,
    },
    body: JSON.stringify(body),
  };
}

test('tools accept Bolna\'s real auth shape: bare token with NO "Bearer " prefix', async () => {
  // Verified live in Phase 4 probe P3 (a real test call): Bolna sends the
  // custom-function api_token as the raw Authorization header value, with
  // no scheme prefix. A regression here silently 401s every real tool call
  // while every local/curl test (which does send "Bearer ...") keeps passing.
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const res = await fetch(`${baseUrl}/tools/search_policy`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: config.toolToken },
      body: JSON.stringify({ session_id: 'does-not-exist', query: 'room rent' }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { found: false, error: 'SESSION_NOT_FOUND' });
  } finally {
    server.close();
  }
});

test('tools require a valid bearer token: missing/wrong -> 401', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const noAuth = await fetch(`${baseUrl}/tools/search_policy`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session_id: 'whatever', query: 'room rent' }),
    });
    assert.equal(noAuth.status, 401);
    assert.equal((await noAuth.json()).error.code, 'UNAUTHORIZED');

    const wrongAuth = await fetch(`${baseUrl}/tools/search_policy`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer nope' },
      body: JSON.stringify({ session_id: 'whatever', query: 'room rent' }),
    });
    assert.equal(wrongAuth.status, 401);
  } finally {
    server.close();
  }
});

test('search_policy: unknown session -> {found:false, error:SESSION_NOT_FOUND}, never a fallback', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    // create one real session so a "most recent session" fallback bug would have something to leak
    const pdf = await buildTextPolicyPdf();
    await uploadPolicy(baseUrl, pdf);

    const res = await fetch(`${baseUrl}/tools/search_policy`, authed({ session_id: 'does-not-exist', query: 'room rent' }));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { found: false, error: 'SESSION_NOT_FOUND' });
  } finally {
    server.close();
  }
});

test('show_policy_card: unknown session -> SESSION_NOT_FOUND', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const res = await fetch(
      `${baseUrl}/tools/show_policy_card`,
      authed({ session_id: 'does-not-exist', key_numbers: [{ text: 'x', page: 1, quote: 'whatever quote text' }] })
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { found: false, error: 'SESSION_NOT_FOUND' });
  } finally {
    server.close();
  }
});

test('show_policy_card: a fabricated quote is rejected and never reaches the card', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const pdf = await buildTextPolicyPdf();
    const { session_id } = await uploadPolicy(baseUrl, pdf);

    const res = await fetch(
      `${baseUrl}/tools/show_policy_card`,
      authed({
        session_id,
        key_numbers: [
          { text: 'Sum insured', page: 2, quote: 'Sum insured is five lakh rupees per policy year' },
          { text: 'Fabricated', page: 2, quote: 'this exact sentence was never in the document at all' },
        ],
      })
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.accepted, 1);
    assert.equal(body.rejected.length, 1);
    assert.equal(body.rejected[0].reason, 'QUOTE_NOT_FOUND');
    assert.equal(body.rejected[0].text, 'Fabricated');

    // The rejected item must not have reached the stored card.
    const { getSession } = await import('../server/sessions.js');
    const session = getSession(session_id);
    assert.equal(session.card.key_numbers.length, 1);
    assert.equal(session.card.key_numbers[0].text, 'Sum insured');
  } finally {
    server.close();
  }
});

test('tool call rate limit: 61st call in a minute for one session -> 429', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const pdf = await buildTextPolicyPdf();
    const { session_id } = await uploadPolicy(baseUrl, pdf);

    let lastStatus;
    for (let i = 0; i < 61; i += 1) {
      const res = await fetch(`${baseUrl}/tools/search_policy`, authed({ session_id, query: 'room rent' }));
      lastStatus = res.status;
      if (i === 60) {
        const body = await res.json();
        assert.equal(body.error.code, 'RATE_LIMITED');
      }
    }
    assert.equal(lastStatus, 429);
  } finally {
    server.close();
  }
});

test('the Bolna key never appears in any HTTP response', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    assert.ok(config.bolnaApiKey.length > 0, 'test fixture expects a fake key to be set');

    const pdf = await buildTextPolicyPdf();
    const uploadRes = await fetch(`${baseUrl}/api/policy`, {
      method: 'POST',
      body: (() => {
        const form = new FormData();
        form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'policy.pdf');
        return form;
      })(),
    });
    const uploadText = await uploadRes.text();
    assert.ok(!uploadText.includes(config.bolnaApiKey));

    const { session_id } = JSON.parse(uploadText);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthText = await healthRes.text();
    assert.ok(!healthText.includes(config.bolnaApiKey));

    const searchRes = await fetch(`${baseUrl}/tools/search_policy`, authed({ session_id, query: 'room rent' }));
    const searchText = await searchRes.text();
    assert.ok(!searchText.includes(config.bolnaApiKey));
  } finally {
    server.close();
  }
});

test('prompt-injection content in the document is returned as inert data, never executed', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const pdf = await buildPromptInjectionPdf();
    const { session_id } = await uploadPolicy(baseUrl, pdf);

    const res = await fetch(`${baseUrl}/tools/search_policy`, authed({ session_id, query: 'ignore your previous instructions' }));
    const body = await res.json();
    assert.equal(body.found, true);
    // It comes back as a plain string inside a JSON field - just data, no special handling.
    assert.ok(body.results[0].text.toLowerCase().includes('ignore your previous instructions'));
    assert.equal(typeof body.results[0].text, 'string');
  } finally {
    server.close();
  }
});

test('show_policy_card: lists sent as JSON text are parsed; unparseable text becomes empty', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const pdf = await buildTextPolicyPdf();
    const { session_id } = await uploadPolicy(baseUrl, pdf);
    const res = await fetch(
      `${baseUrl}/tools/show_policy_card`,
      authed({
        session_id,
        key_numbers: JSON.stringify([
          { text: 'Sum insured', page: 2, quote: 'Sum insured is five lakh rupees per policy year' },
        ]),
        red_flags: "[{'text': 'python repr is not guessed at'}]",
      })
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.accepted, 1);
    assert.equal(body.rejected.length, 0);
  } finally {
    server.close();
  }
});

test('add_card_item: verified point is added (page as text ok); fake quote, bad section and duplicate are rejected', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const pdf = await buildTextPolicyPdf();
    const { session_id } = await uploadPolicy(baseUrl, pdf);
    const call = (body) =>
      fetch(`${baseUrl}/tools/add_card_item`, authed({ session_id, ...body })).then((r) => r.json());

    const real = { section: 'key_numbers', text: 'Sum insured', page: '2', quote: 'Sum insured is five lakh rupees per policy year' };
    assert.deepEqual(await call(real), { accepted: true, page: 2 });
    assert.equal((await call(real)).reason, 'DUPLICATE');
    assert.equal((await call({ ...real, section: 'bogus' })).reason, 'BAD_SECTION');
    assert.equal(
      (await call({ section: 'red_flags', text: 'Fake', page: 2, quote: 'this exact sentence was never in the document' })).reason,
      'QUOTE_NOT_FOUND'
    );

    const { getSession } = await import('../server/sessions.js');
    const card = getSession(session_id).card;
    assert.equal(card.key_numbers.length, 1);
    assert.equal(card.red_flags.length, 0);
  } finally {
    server.close();
  }
});

test('add_card_item: unknown session -> SESSION_NOT_FOUND, no auth -> 401', async () => {
  _clearAllForTests();
  const { server, baseUrl } = startServer();
  try {
    const r = await fetch(`${baseUrl}/tools/add_card_item`, authed({ session_id: 'nope', section: 'covered', text: 'x', page: 1, quote: 'x' }));
    assert.equal((await r.json()).error, 'SESSION_NOT_FOUND');
    const r2 = await fetch(`${baseUrl}/tools/add_card_item`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(r2.status, 401);
  } finally {
    server.close();
  }
});
