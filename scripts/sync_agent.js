// scripts/sync_agent.js — push server/bolna/agent.js's definition to Bolna as
// the one real agent (per spec §2: "exactly one agent, defined in code and
// synced by script" -- reproducible, reviewable, no dashboard drift).
//
// Usage:
//   node scripts/sync_agent.js <agent_id> [--mode=dev|demo]
//
// Requires PUBLIC_BASE_URL and TOOL_TOKEN set in .env (the tunnel/deploy URL
// and the bearer token Bolna must send back to our /tools/* routes).

import { config } from '../server/config.js';
import { buildAgentConfig } from '../server/bolna/agent.js';

async function main() {
  const agentId = process.argv[2];
  const modeArg = process.argv.find((a) => a.startsWith('--mode='));
  const mode = modeArg ? modeArg.split('=')[1] : 'dev';

  if (!agentId) {
    console.error('Usage: node scripts/sync_agent.js <agent_id> [--mode=dev|demo]');
    process.exitCode = 1;
    return;
  }
  if (!config.publicBaseUrl) {
    console.error('PUBLIC_BASE_URL is not set in .env -- set it to your tunnel URL first.');
    process.exitCode = 1;
    return;
  }
  if (!config.toolToken) {
    console.error('TOOL_TOKEN is not set in .env.');
    process.exitCode = 1;
    return;
  }
  if (!config.bolnaApiKey) {
    console.error('BOLNA_API_KEY is not set in .env.');
    process.exitCode = 1;
    return;
  }

  const body = buildAgentConfig({
    publicBaseUrl: config.publicBaseUrl,
    toolToken: config.toolToken,
    mode,
  });

  console.log(`Updating agent ${agentId} (mode=${mode}, tools pointed at ${config.publicBaseUrl})...`);
  const res = await fetch(`https://api.bolna.ai/v2/agent/${agentId}`, {
    method: 'PUT',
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

  console.log(`\nHTTP status: ${res.status} (ok=${res.ok})`);
  console.log(json ? JSON.stringify(json, null, 2) : text);
}

main().catch((err) => {
  console.error('sync_agent.js failed:', err.message);
  process.exitCode = 1;
});
