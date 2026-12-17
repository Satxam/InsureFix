// test/voice_webhook.test.js — /api/voice-session and /webhooks/bolna.
// Phase 4/5 wiring. The real mintWebCallSession() call is stubbed by
// monkeypatching global fetch for the duration of each test -- this
// sandbox's test runner has no network path to the real Bolna API (that is
// what scripts/probe_p1_web_session.js is for, run by hand against the
// real service), so these tests only prove OUR wiring: auth-free but
// session-scoped, never leaks the Bolna key, enforces ALREADY_ACTIVE, and
// the webhook deletes the right session on a terminal status.

// IMPORTANT: ES module imports are hoisted and evaluated BEFORE this
// file's own top-level statements run, regardless of source order -- a
// static `import '../server/config.js'` above a `process.env.X = ...`
// line would see the env var as unset. (Verified with a minimal repro:
// a dependency's top-level code runs before the importing file's own
// assignments, even when those assignments are written first in the
// file.) So every module that transitively loads config.js is imported
// dynamically, AFTER the env vars below are set.
process.env.TOOL_TOKEN = 'test-tool-token-0123456789abcdef';
process.env.BOLNA_API_KEY = 'test-fake-bolna-key-should-never-leak';
process.env.BOLNA_AGENT_ID = 'test-agent-id';
process.env.PUBLIC_BASE_URL = 'https://example.test';

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createApp } = await import('../server/index.js');
const { config } = await import('../server/config.js');
const { _clearAllForTests } = await import('../server/sessions.js');
const { _clearRateLimitsForTests } = await import('../server/rateLimit.js');
const { buildTextPolicyPdf } = await import('../scripts/make_fixtures.js');

function startServer() {
  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

async function uploadPolicy(baseUrl) {
  const pdf = await buildTextPolicyPdf();
  const form = new FormData();
  form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'policy.pdf');
  const res = await fetch(`${baseUrl}/api/policy`, { method: 'POST', body: form });
  return res.json();
}

// Swaps global fetch for one that answers ONLY api.bolna.ai/web-call/session
// with a canned session, and passes everything else (our own test's fetch
// calls to localhost) straight through to the real fetch.
function stubBolnaMint(canned) {
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).includes('api.bolna.ai/web-call/session')) {
      return new Response(JSON.stringify(canned), {
        status: canned.__status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return realFetch(url, opts);
  };
  return () => {
    global.fetch = realFetch;
  };
}

test('voice-session: unknown session -> 404 SESSION_NOT_FOUND', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const res = await fetch(`${baseUrl}/api/voice-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session_id: 'does-not-exist' }),
    });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'SESSION_NOT_FOUND');
  } finally {
    server.close();
  }
});

test('voice-session: mints once, never leaks BOLNA_API_KEY, rejects a second mint as ALREADY_ACTIVE', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  const restoreFetch = stubBolnaMint({
    run_id: 'fake-run-id',
    agent_id: config.bolnaAgentId,
    sip_username: 'fake',
    sip_password: 'fake',
    sip_domain: 'webcall.bolna.ai',
    wss_url: 'wss://webcall.bolna.ai:443/',
    expires_in: 120,
    ice_servers: [],
  });
  try {
    const { session_id } = await uploadPolicy(baseUrl);

    const first = await fetch(`${baseUrl}/api/voice-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session_id }),
    });
    assert.equal(first.status, 200);
    const body = await first.text();
    assert.ok(!body.includes(config.bolnaApiKey), 'response must never contain the Bolna API key');
    const json = JSON.parse(body);
    assert.equal(json.sip_domain, 'webcall.bolna.ai');

    const second = await fetch(`${baseUrl}/api/voice-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session_id }),
    });
    assert.equal(second.status, 409);
    assert.equal((await second.json()).error.code, 'ALREADY_ACTIVE');
  } finally {
    restoreFetch();
    server.close();
  }
});

test('voice-session: Bolna error -> 502 BOLNA_ERROR, not a 5xx leak of internals', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  const restoreFetch = stubBolnaMint({ __status: 400, message: 'boom' });
  try {
    const { session_id } = await uploadPolicy(baseUrl);
    const res = await fetch(`${baseUrl}/api/voice-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session_id }),
    });
    assert.equal(res.status, 502);
    assert.equal((await res.json()).error.code, 'BOLNA_ERROR');
  } finally {
    restoreFetch();
    server.close();
  }
});

test('webhook: wrong token -> still 200, session NOT deleted', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const { session_id } = await uploadPolicy(baseUrl);
    const res = await fetch(`${baseUrl}/webhooks/bolna?token=wrong`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'completed', session_id }),
    });
    assert.equal(res.status, 200);

    const stillThere = await fetch(`${baseUrl}/api/session/${session_id}`);
    assert.equal(stillThere.status, 200);
  } finally {
    server.close();
  }
});

test('webhook: right token + terminal status -> session deleted', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const { session_id } = await uploadPolicy(baseUrl);
    const res = await fetch(`${baseUrl}/webhooks/bolna?token=${config.toolToken}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'completed', session_id }),
    });
    assert.equal(res.status, 200);

    const gone = await fetch(`${baseUrl}/api/session/${session_id}`);
    assert.equal(gone.status, 404);
  } finally {
    server.close();
  }
});

test('webhook: non-terminal status -> session NOT deleted', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const { session_id } = await uploadPolicy(baseUrl);
    const res = await fetch(`${baseUrl}/webhooks/bolna?token=${config.toolToken}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'ringing', session_id }),
    });
    assert.equal(res.status, 200);

    const stillThere = await fetch(`${baseUrl}/api/session/${session_id}`);
    assert.equal(stillThere.status, 200);
  } finally {
    server.close();
  }
});

test('webhook: real Bolna shape (P4) -- session_id under context_details.recipient_data', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const { session_id } = await uploadPolicy(baseUrl);
    const res = await fetch(`${baseUrl}/webhooks/bolna?token=${config.toolToken}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'exec-1',
        status: 'call-disconnected',
        transcript: 'not logged',
        context_details: { recipient_data: { session_id, policy_overview: 'x' } },
      }),
    });
    assert.equal(res.status, 200);
    const gone = await fetch(`${baseUrl}/api/session/${session_id}`);
    assert.equal(gone.status, 404);
  } finally {
    server.close();
  }
});
