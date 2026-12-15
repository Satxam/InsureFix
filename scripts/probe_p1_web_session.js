// scripts/probe_p1_web_session.js — Phase 4, Probe P1 (per MASTER_PROMPT_v2.md
// §14/§16, unknown U1): mint a plain Bolna web-call session against a real
// agent_id and print the RAW response, so the exact shape used by
// server/bolna/client.js and the frontend SDK is verified, not assumed from
// docs (the docs disagreed with each other on this exact shape).
//
// This does NOT start a voice call or consume call minutes -- it only mints
// session credentials, which expire in ~120s unused.
//
// Usage: node scripts/probe_p1_web_session.js <agent_id>

import { mintWebCallSession } from '../server/bolna/client.js';

async function main() {
  const agentId = process.argv[2];
  if (!agentId) {
    console.error('Usage: node scripts/probe_p1_web_session.js <agent_id>');
    process.exitCode = 1;
    return;
  }

  console.log(`Minting a plain web-call session for agent_id=${agentId}...`);
  const result = await mintWebCallSession({ agentId });

  console.log(`\nHTTP status: ${result.status} (ok=${result.ok})`);
  if (result.json) {
    console.log('\nParsed JSON response:');
    console.log(JSON.stringify(result.json, null, 2));
  } else {
    console.log('\nResponse was not valid JSON. Raw text:');
    console.log(result.rawText);
  }
}

main().catch((err) => {
  console.error('probe_p1_web_session.js failed:', err.message);
  process.exitCode = 1;
});
