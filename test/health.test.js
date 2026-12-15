import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/index.js';

test('GET /api/health returns 200 with config presence booleans', async () => {
  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(typeof body.bolna_key, 'boolean');
    assert.equal(typeof body.tool_token, 'boolean');
    assert.equal(typeof body.public_url, 'boolean');
  } finally {
    server.close();
  }
});

test('unknown route returns typed 404', async () => {
  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/nope`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.error.code, 'NOT_FOUND');
  } finally {
    server.close();
  }
});
