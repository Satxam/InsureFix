// config.js — loads and validates environment variables.
// Rule: never log or expose actual values, only presence (set/missing) and length.

import dotenv from 'dotenv';

dotenv.config();

function presence(name) {
  const v = process.env[name];
  return typeof v === 'string' && v.length > 0;
}

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);
const NODE_ENV = process.env.NODE_ENV ?? 'development';
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL ?? '';
const TOOL_TOKEN = process.env.TOOL_TOKEN ?? '';
const BOLNA_API_KEY = process.env.BOLNA_API_KEY ?? '';
const BOLNA_AGENT_ID = process.env.BOLNA_AGENT_ID ?? '';

// Fail fast: if we claim to be reachable from the outside (PUBLIC_BASE_URL set),
// the Bolna-facing endpoints MUST be protected by a token.
if (PUBLIC_BASE_URL && !TOOL_TOKEN) {
  // eslint-disable-next-line no-console
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: 'fatal',
      event: 'config_invalid',
      reason: 'PUBLIC_BASE_URL is set but TOOL_TOKEN is missing; refusing to start.',
    })
  );
  process.exit(1);
}

if (Number.isNaN(PORT) || PORT <= 0) {
  // eslint-disable-next-line no-console
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: 'fatal',
      event: 'config_invalid',
      reason: 'PORT must be a positive integer.',
    })
  );
  process.exit(1);
}

export const config = {
  port: PORT,
  nodeEnv: NODE_ENV,
  publicBaseUrl: PUBLIC_BASE_URL,
  toolToken: TOOL_TOKEN,
  bolnaApiKey: BOLNA_API_KEY,
  bolnaAgentId: BOLNA_AGENT_ID,
  // Presence-only view, safe to log or return over HTTP (e.g. /api/health).
  presence: {
    bolna_key: presence('BOLNA_API_KEY'),
    bolna_agent_id: presence('BOLNA_AGENT_ID'),
    tool_token: presence('TOOL_TOKEN'),
    public_url: presence('PUBLIC_BASE_URL'),
  },
};

export default config;
