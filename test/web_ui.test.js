process.env.TOOL_TOKEN = 'test-tool-token-0123456789abcdef';
process.env.PUBLIC_BASE_URL = '';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/index.js';
import { config } from '../server/config.js';
import { _clearAllForTests } from '../server/sessions.js';
import { _clearRateLimitsForTests } from '../server/rateLimit.js';
import { buildTextPolicyPdf } from '../scripts/make_fixtures.js';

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

function authed(body) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.toolToken}` },
    body: JSON.stringify(body),
  };
}

// Reads an SSE stream for a bit, collecting parsed {event, data} frames.
async function collectEvents(baseUrl, sessionId, { until, timeoutMs = 3000 } = {}) {
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}/api/session/${sessionId}/events`, { signal: controller.signal });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const frames = [];
  let buffer = '';

  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sep;
      while ((sep = buffer.indexOf('\n\n')) !== -1) {
        const raw = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const eventLine = raw.split('\n').find((l) => l.startsWith('event: '));
        const dataLine = raw.split('\n').find((l) => l.startsWith('data: '));
        if (eventLine && dataLine) {
          const event = eventLine.slice('event: '.length);
          const data = JSON.parse(dataLine.slice('data: '.length));
          frames.push({ event, data });
          if (until && until(frames)) {
            clearTimeout(timer);
            controller.abort();
            return frames;
          }
        }
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') throw err;
  } finally {
    clearTimeout(timer);
  }
  return frames;
}

test('SSE: card_updated and sources_shown are delivered live to a subscriber', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const { session_id } = await uploadPolicy(baseUrl);

    const eventsPromise = collectEvents(baseUrl, session_id, {
      until: (frames) => frames.some((f) => f.event === 'card_updated'),
    });

    // give the SSE connection a moment to actually subscribe before firing tool calls
    await new Promise((r) => setTimeout(r, 150));

    await fetch(`${baseUrl}/tools/search_policy`, authed({ session_id, query: 'room rent' }));
    await fetch(
      `${baseUrl}/tools/show_policy_card`,
      authed({ session_id, key_numbers: [{ text: 'Room rent', page: 4, quote: 'The room rent limit is capped at one percent of the sum insured per day' }] })
    );

    const frames = await eventsPromise;
    const sourcesFrame = frames.find((f) => f.event === 'sources_shown');
    const cardFrame = frames.find((f) => f.event === 'card_updated');

    assert.ok(sourcesFrame, 'expected a sources_shown frame');
    assert.equal(sourcesFrame.data.results[0].page, 4);

    assert.ok(cardFrame, 'expected a card_updated frame');
    assert.equal(cardFrame.data.card.key_numbers[0].text, 'Room rent');
  } finally {
    server.close();
  }
});

test('SSE: deleting the session emits a deleted event and the subscriber is closed', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const { session_id } = await uploadPolicy(baseUrl);

    const eventsPromise = collectEvents(baseUrl, session_id, {
      until: (frames) => frames.some((f) => f.event === 'deleted'),
    });
    await new Promise((r) => setTimeout(r, 150));

    const delRes = await fetch(`${baseUrl}/api/session/${session_id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 204);

    const frames = await eventsPromise;
    assert.ok(frames.some((f) => f.event === 'deleted'));

    const getRes = await fetch(`${baseUrl}/api/session/${session_id}`);
    assert.equal(getRes.status, 404);
  } finally {
    server.close();
  }
});

test('GET /api/session/:id returns status/pages/card/timestamps; 404 when unknown', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const { session_id } = await uploadPolicy(baseUrl);
    const res = await fetch(`${baseUrl}/api/session/${session_id}`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'READY');
    assert.equal(body.pages, 5);
    assert.equal(body.card, null);
    assert.ok(body.created_at && body.expires_at);

    const missing = await fetch(`${baseUrl}/api/session/not-a-real-id`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, 'SESSION_NOT_FOUND');
  } finally {
    server.close();
  }
});

test('POST /api/session/:id/end is idempotent, including for an unknown id', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const { session_id } = await uploadPolicy(baseUrl);

    const res1 = await fetch(`${baseUrl}/api/session/${session_id}/end`, { method: 'POST' });
    assert.equal(res1.status, 204);

    // calling /end again on an already-ended (now deleted) session: still 204
    const res2 = await fetch(`${baseUrl}/api/session/${session_id}/end`, { method: 'POST' });
    assert.equal(res2.status, 204);

    const res3 = await fetch(`${baseUrl}/api/session/totally-unknown/end`, { method: 'POST' });
    assert.equal(res3.status, 204);
  } finally {
    server.close();
  }
});

test('the web UI is served as static files at /', async () => {
  _clearAllForTests();
  _clearRateLimitsForTests();
  const { server, baseUrl } = startServer();
  try {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('InsureFix'));
  } finally {
    server.close();
  }
});
