// index.js — Express app, routes, error handler.

import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from './config.js';
import { log, sid6 } from './log.js';
import { looksLikePdf, extractPdf, PolicyPdfError } from './pdf/extract.js';
import { chunkPages } from './pdf/chunk.js';
import { buildIndex } from './search/index.js';
import { buildOverview } from './overview.js';
import {
  createSession,
  getSession,
  deleteSession,
  startSweeper,
  markVoiceActive,
} from './sessions.js';
import { subscribe, unsubscribe, publish } from './events.js';
import { requireToolToken } from './middleware/auth.js';
import { rateLimitMiddleware } from './rateLimit.js';
import { searchPolicy } from './tools/search_policy.js';
import { showPolicyCard } from './tools/show_policy_card.js';
import { addCardItem } from './tools/add_card_item.js';
import { mintWebCallSession } from './bolna/client.js';
import { handleBolnaWebhook } from './webhooks/bolna.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(__dirname, '..', 'web');

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB, per §8

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

// Map a PolicyPdfError's code to its HTTP status, per §5.
const PDF_ERROR_STATUS = {
  NOT_PDF: 415,
  ENCRYPTED: 422,
  SCANNED_PDF: 422,
  EMPTY: 422,
  TOO_LARGE: 413,
};

// Turn a card list from Bolna into an array: real arrays pass through, JSON
// text is parsed, anything else becomes [] (never guess at a value we
// couldn't parse -- §18 lesson).
function coerceList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use(express.static(WEB_DIR));

  app.get('/api/health', (req, res) => {
    res.status(200).json({
      ok: true,
      bolna_key: config.presence.bolna_key,
      tool_token: config.presence.tool_token,
      public_url: config.presence.public_url,
    });
  });

  const uploadRateLimit = rateLimitMiddleware({
    keyFn: (req) => `upload:${req.ip}`,
    limit: 5,
    windowMs: 60 * 1000,
  });

  const toolRateLimit = rateLimitMiddleware({
    keyFn: (req) => `tool:${req.body?.session_id ?? req.ip}`,
    limit: 60,
    windowMs: 60 * 1000,
  });

  app.post('/api/policy', uploadRateLimit, (req, res) => {
    upload.single('file')(req, res, async (multerErr) => {
      if (multerErr) {
        if (multerErr.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            error: { code: 'TOO_LARGE', message: `File exceeds the ${MAX_UPLOAD_BYTES / 1024 / 1024} MB limit.` },
          });
        }
        log.error('upload_error', { message: multerErr.message });
        return res.status(400).json({ error: { code: 'BAD_UPLOAD', message: 'Could not read the upload.' } });
      }

      const file = req.file;
      if (!file) {
        return res.status(415).json({
          error: { code: 'NOT_PDF', message: 'No file field named "file" was received.' },
        });
      }

      if (!looksLikePdf(file.buffer)) {
        log.info('upload_rejected', { reason: 'NOT_PDF', bytes: file.buffer.length });
        return res.status(415).json({ error: { code: 'NOT_PDF', message: 'This does not look like a PDF.' } });
      }

      let pages;
      try {
        ({ pages } = await extractPdf(file.buffer));
      } catch (err) {
        if (err instanceof PolicyPdfError) {
          log.info('upload_rejected', { reason: err.code });
          const status = PDF_ERROR_STATUS[err.code] ?? 422;
          return res.status(status).json({ error: { code: err.code, message: err.message } });
        }
        log.error('extract_failed', { message: err.message });
        return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Could not process the PDF.' } });
      } finally {
        // Drop the uploaded buffer from memory as soon as extraction is done, per §8.
        file.buffer = null;
      }

      const chunks = chunkPages(pages);
      const index = buildIndex(chunks);
      const overview = buildOverview(pages);
      const chars = pages.reduce((sum, p) => sum + p.length, 0);

      const session = createSession({ pages, index, overview, chars });

      log.info('upload_ok', { sid6: sid6(session.id), pages: pages.length, chars });

      return res.status(201).json({
        session_id: session.id,
        pages: pages.length,
        chars,
        expires_at: new Date(session.expires_at).toISOString(),
      });
    });
  });

  // --- Browser-facing session endpoints (§5) ---

  app.get('/api/session/:id', (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      return res.status(404).json({
        error: { code: 'SESSION_NOT_FOUND', message: 'Unknown or expired session.' },
      });
    }
    res.status(200).json({
      status: session.status,
      pages: session.pages.length,
      card: session.card,
      created_at: new Date(session.created_at).toISOString(),
      expires_at: new Date(session.expires_at).toISOString(),
    });
  });

  app.get('/api/session/:id/events', (req, res) => {
    const { id } = req.params;
    const session = getSession(id);
    if (!session) {
      return res.status(404).json({
        error: { code: 'SESSION_NOT_FOUND', message: 'Unknown or expired session.' },
      });
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    subscribe(id, res);

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 25000);
    heartbeat.unref();

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe(id, res);
    });
  });

  // (sendBeacon) — idempotent even if the session is already gone.
  app.post('/api/session/:id/end', (req, res) => {
    const { id } = req.params;
    if (getSession(id)) {
      publish(id, 'session_ended', {});
      deleteSession(id, 'client_end');
    }
    res.status(204).end();
  });

  app.delete('/api/session/:id', (req, res) => {
    deleteSession(req.params.id, 'user_delete');
    res.status(204).end();
  });

  // Mint a Bolna web-call session for an existing document session (§3, §5).
  // Returns exactly what the @bolna/web-call SDK needs -- never the Bolna
  // API key itself, which never leaves bolna/client.js.
  app.post('/api/voice-session', async (req, res) => {
    const { session_id } = req.body ?? {};
    const session = getSession(session_id);
    if (!session) {
      res.status(404).json({ error: { code: 'SESSION_NOT_FOUND', message: 'Unknown or expired session.' } });
      return;
    }
    if (session.voiceActive) {
      res.status(409).json({ error: { code: 'ALREADY_ACTIVE', message: 'A voice session is already active for this document.' } });
      return;
    }
    if (!config.bolnaAgentId) {
      log.error('error', { route: '/api/voice-session', message: 'BOLNA_AGENT_ID not configured' });
      res.status(502).json({ error: { code: 'BOLNA_ERROR', message: 'Voice agent is not configured yet.' } });
      return;
    }

    const started = Date.now();
    const result = await mintWebCallSession({
      agentId: config.bolnaAgentId,
      userData: { session_id, policy_overview: session.overview },
    });

    if (!result.ok) {
      log.error('error', { route: '/api/voice-session', sid6: sid6(session_id), status: result.status });
      res.status(502).json({ error: { code: 'BOLNA_ERROR', message: 'Could not start a voice session.' } });
      return;
    }

    markVoiceActive(session_id);
    log.info('voice_session_minted', { sid6: sid6(session_id), ms: Date.now() - started });
    res.status(200).json(result.json);
  });

  // Bolna status-update webhook (§5, §10). See server/webhooks/bolna.js for
  // the UNVERIFIED payload-shape caveat (Phase 4 probe P4, unknown U5).
  app.post('/webhooks/bolna', (req, res) => {
    handleBolnaWebhook(req, res);
  });

  // --- Bolna-facing tool endpoints (§6) ---
  // All require Authorization: Bearer TOOL_TOKEN; unknown session -> SESSION_NOT_FOUND,
  // never a fallback to another session (§9 isolation).
  app.post('/tools/search_policy', requireToolToken, toolRateLimit, (req, res) => {
    const { session_id, query } = req.body ?? {};
    res.status(200).json(searchPolicy({ session_id, query }));
  });

  // One verified Policy Card point per call -- the tool the agent uses (see
  // tools/add_card_item.js for why). show_policy_card stays for compatibility.
  app.post('/tools/add_card_item', requireToolToken, toolRateLimit, (req, res) => {
    const { session_id, section, text, page, quote } = req.body ?? {};
    res.status(200).json(addCardItem({ session_id, section, text, page, quote }));
  });

  app.post('/tools/show_policy_card', requireToolToken, toolRateLimit, (req, res) => {
    const body = req.body ?? {};
    // Bolna's %(name)s param templating may deliver each list as a real
    // array or as JSON text (UNVERIFIED until the first live card call).
    // Accept both; log only the shape seen, never the content.
    const shapes = {};
    const lists = {};
    for (const key of ['covered', 'not_covered', 'key_numbers', 'red_flags']) {
      lists[key] = coerceList(body[key]);
      shapes[key] = Array.isArray(body[key]) ? 'array' : typeof body[key];
    }
    log.info('card_param_shapes', { sid6: sid6(body.session_id), ...shapes });
    res.status(200).json(showPolicyCard({ session_id: body.session_id, ...lists }));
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
  startSweeper();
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
