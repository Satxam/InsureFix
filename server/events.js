// events.js — per-session SSE fan-out, per §5/§10/§11.
// The browser subscribes once per session; the server pushes card_updated,
// sources_shown, session_ended, and deleted events as they happen.

const subscribers = new Map(); // session_id -> Set<ServerResponse>

export function subscribe(sessionId, res) {
  if (!subscribers.has(sessionId)) {
    subscribers.set(sessionId, new Set());
  }
  subscribers.get(sessionId).add(res);
}

export function unsubscribe(sessionId, res) {
  const set = subscribers.get(sessionId);
  if (!set) return;
  set.delete(res);
  if (set.size === 0) subscribers.delete(sessionId);
}

export function publish(sessionId, event, data) {
  const set = subscribers.get(sessionId);
  if (!set || set.size === 0) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data ?? {})}\n\n`;
  for (const res of set) {
    res.write(payload);
  }
}

// Ends all open SSE connections for a session (e.g. right after deletion).
export function closeAll(sessionId) {
  const set = subscribers.get(sessionId);
  if (!set) return;
  for (const res of set) {
    res.end();
  }
  subscribers.delete(sessionId);
}

export function subscriberCount(sessionId) {
  return subscribers.get(sessionId)?.size ?? 0;
}
