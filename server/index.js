// index.js — Express app, routes, error handler.
// Phase 0: only /api/health exists. Later phases add /api/policy, /api/voice-session,
// /api/session/:id, /tools/*, /webhooks/*.

import express from 'express';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { log } from './log.js';

export function createApp() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (req, res) => {
    res.status(200).json({
      ok: true,
      bolna_key: config.presence.bolna_key,
      tool_token: config.presence.tool_token,
      public_url: config.presence.public_url,
    });
  });

  // 404 handler — typed error shape per §5.
  app.use((req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` },
    });
  });

  // Central error handler — never leak stack traces or secrets to the client.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    log.error('unhandled_error', { message: err?.message, route: req.path });
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong.' },
    });
  });

  return app;
}

function main() {
  const app = createApp();
  app.listen(config.port, () => {
    log.info('server_started', { port: config.port, node_env: config.nodeEnv });
  });
}

// Only auto-start when run directly (not when imported by tests).
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main();
}

export default createApp;
