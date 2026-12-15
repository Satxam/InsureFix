// sessions.js — in-memory session store, lifecycle state machine, TTL sweeper.
// Per §10: CREATED -> READY -> VOICE_ACTIVE -> ENDED -> DELETED, or -> REJECTED.
// Never written to disk — the privacy promise must be structurally true (§2).

import crypto from 'node:crypto';
import { log, sid6 } from './log.js';
import { publish, closeAll } from './events.js';

export const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes, per §10
export const SWEEP_INTERVAL_MS = 60 * 1000; // every 60s, per §10

const store = new Map();

export function generateSessionId() {
  // 128-bit cryptographically random, URL-safe (base64url), per §5.
  return crypto.randomBytes(16).toString('base64url');
}

/**
 * Create a new session.
 * @param {object} data - { pages, index, overview, chars }
 * @returns {object} the stored session record (includes id, status, timestamps)
 */
export function createSession(data) {
  const id = generateSessionId();
  const now = Date.now();
  const session = {
    id,
    status: 'READY',
    pages: data.pages,
    index: data.index,
    overview: data.overview,
    chars: data.chars,
    card: null,
    voiceActive: false,
    created_at: now,
    expires_at: now + SESSION_TTL_MS,
  };
  store.set(id, session);
  log.info('session_created', { sid6: sid6(id), pages: session.pages.length, chars: session.chars });
  return session;
}

export function getSession(id) {
  const session = store.get(id);
  if (!session) return undefined;
  if (Date.now() >= session.expires_at) {
    deleteSession(id, 'ttl_expired_on_read');
    return undefined;
  }
  return session;
}

export function deleteSession(id, reason = 'deleted') {
  const existed = store.delete(id);
  if (existed) {
    log.info('session_deleted', { sid6: sid6(id), reason });
    // Single choke point: every deletion path (TTL sweep, /end, DELETE,
    // future webhook) converges here, per §10 — so this is the one place
    // that needs to emit 'deleted' and tear down any open SSE connections.
    publish(id, 'deleted', { reason });
    closeAll(id);
  }
  return existed;
}

export function sessionCount() {
  return store.size;
}

// One active voice session per document session, per §9 budget rule.
export function markVoiceActive(id) {
  const session = store.get(id);
  if (session) session.voiceActive = true;
}

export function clearVoiceActive(id) {
  const session = store.get(id);
  if (session) session.voiceActive = false;
}

// --- TTL sweeper ---------------------------------------------------------

let sweepTimer = null;

export function startSweeper() {
  if (sweepTimer) return sweepTimer;
  sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [id, session] of store) {
      if (now >= session.expires_at) {
        deleteSession(id, 'ttl_sweep');
      }
    }
  }, SWEEP_INTERVAL_MS);
  sweepTimer.unref(); // never keeps the process alive on its own
  return sweepTimer;
}

export function stopSweeper() {
  if (sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
}

// Only used by tests to get a clean slate between runs.
export function _clearAllForTests() {
  store.clear();
}
