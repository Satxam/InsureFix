// server/bolna/client.js — minimal client for Bolna's web-call session-mint
// endpoint. Phase 4 probe P1 territory: the exact request/response shape is
// VERIFY per the spec (unknown U1), so this wraps exactly one call and
// returns the raw parsed body untouched, so a probe script can inspect it.

import { config } from '../config.js';

const BOLNA_API_BASE = 'https://api.bolna.ai';

// Mints a short-lived web-call session for one agent. Never logs or returns
// config.bolnaApiKey itself -- only what Bolna's own response contains.
export async function mintWebCallSession({ agentId, userData, language } = {}) {
  if (!config.bolnaApiKey) {
    throw new Error('BOLNA_API_KEY is not set in .env');
  }
  if (!agentId) {
    throw new Error('mintWebCallSession requires an agentId');
  }

  const body = { agent_id: agentId };
  if (userData !== undefined) body.user_data = userData;
  if (language) body.agent_data = { language };

  const res = await fetch(`${BOLNA_API_BASE}/web-call/session`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${config.bolnaApiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }

  return { status: res.status, ok: res.ok, json, rawText: json ? null : text };
}
