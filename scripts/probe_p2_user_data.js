// scripts/probe_p2_user_data.js — Phase 4, Probe P2 (unknown U2): find the
// real maximum size of a user_data value Bolna accepts in a web-call
// session mint, so overview.js's OVERVIEW_MAX_CHARS can be set with real
// evidence instead of guessing from docs that disagreed with each other.
//
// Tries a few sizes (well under, near, and over the docs' claimed 50 KB
// cutoff) against a real agent_id and prints the raw status/response for
// each, so the actual cutoff is visible directly.
//
// Usage: node scripts/probe_p2_user_data.js <agent_id>

import { mintWebCallSession } from '../server/bolna/client.js';

function makeUserData(approxBytes) {
  // policy_overview is what we actually put here in real use -- a flat
  // string of repeated readable text is a fair stand-in for byte counting.
  const filler = 'x'.repeat(Math.max(0, approxBytes - 30));
  return { session_id: 'probe-session-id', policy_overview: filler };
}

async function tryOne(agentId, label, approxBytes) {
  const userData = makeUserData(approxBytes);
  const actualBytes = Buffer.byteLength(JSON.stringify(userData), 'utf8');
  console.log(`\n--- ${label} (user_data ~${actualBytes} bytes) ---`);
  const result = await mintWebCallSession({ agentId, userData });
  console.log(`HTTP status: ${result.status} (ok=${result.ok})`);
  if (result.json) {
    console.log(JSON.stringify(result.json, null, 2).slice(0, 2000));
  } else {
    console.log('Raw text:', result.rawText?.slice(0, 2000));
  }
}

async function main() {
  const agentId = process.argv[2];
  if (!agentId) {
    console.error('Usage: node scripts/probe_p2_user_data.js <agent_id>');
    process.exitCode = 1;
    return;
  }

  await tryOne(agentId, 'well under the claimed 50 KB cutoff', 3_000);
  await tryOne(agentId, 'right at the claimed 50 KB cutoff', 50_000);
  await tryOne(agentId, 'well over the claimed 50 KB cutoff', 80_000);
}

main().catch((err) => {
  console.error('probe_p2_user_data.js failed:', err.message);
  process.exitCode = 1;
});
