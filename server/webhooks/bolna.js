// server/webhooks/bolna.js — Bolna status-update webhook (§5, §10).
// Always returns 200 (per §5) so Bolna never retries into a black hole;
// auth is a token in the query string, compared in constant time.
//
// VERIFIED LIVE (Phase 4 probe P4, real web call 2026-12-17): Bolna sends
// the full execution record for web calls too. The status is in `status`;
// one call sent "call-disconnected" and then "completed". Our user_data comes
// back as context_details.recipient_data (so session_id is at
// context_details.recipient_data.session_id), not at the top level. The
// payload also carries the transcript -- never log anything but key names.

import crypto from 'node:crypto';
import { config } from '../config.js';
import { log, sid6 } from '../log.js';
import { deleteSession } from '../sessions.js';

const TERMINAL_STATUSES = new Set([
  'call-disconnected', // seen live, arrives just before 'completed'
  'completed',
  'call-ended',
  'call_ended',
  'ended',
  'hangup',
  'error',
  'failed',
  'no-answer',
]);

function constantTimeEquals(a, b) {
  const bufA = Buffer.from(String(a ?? ''));
  const bufB = Buffer.from(String(b ?? ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Real path first (verified live, see header); the rest are fallbacks.
function extractStatusAndSessionId(body) {
  const status =
    body?.status ?? body?.call_status ?? body?.event ?? body?.type ?? body?.state ?? null;
  const sessionId =
    body?.context_details?.recipient_data?.session_id ?? // verified live (P4)
    body?.session_id ??
    body?.user_data?.session_id ??
    body?.metadata?.session_id ??
    body?.context?.session_id ??
    null;
  return { status, sessionId };
}

export function handleBolnaWebhook(req, res) {
  const tokenOk = constantTimeEquals(req.query?.token, config.toolToken);
  if (!tokenOk) {
    log.info('webhook_received', { ok: false, reason: 'bad_token' });
    // Still 200: never give an attacker a way to probe for the right token
    // via status codes, and Bolna should never retry a webhook forever.
    res.status(200).json({ received: true });
    return;
  }

  const { status, sessionId } = extractStatusAndSessionId(req.body);
  const isTerminal = typeof status === 'string' && TERMINAL_STATUSES.has(status.toLowerCase());

  log.info('webhook_received', {
    ok: true,
    status_seen: status ?? 'none',
    sid6: sessionId ? sid6(sessionId) : 'none',
    terminal: isTerminal,
    // P4 probe aid: top-level key NAMES only (never values) so the real
    // payload shape can be read from the log without logging content.
    keys: Object.keys(req.body ?? {}).sort().join(','),
  });

  if (isTerminal && sessionId) {
    deleteSession(sessionId, 'bolna_webhook_terminal');
  }

  res.status(200).json({ received: true });
}
