// tools/search_policy.js — what the Bolna agent calls to search the user's
// document, per §6. Unknown/expired session -> SESSION_NOT_FOUND, no
// fallback to any other session, ever (§5/§9 isolation).

import { getSession } from '../sessions.js';
import { searchIndex } from '../search/index.js';
import { log, sid6 } from '../log.js';
import { publish } from '../events.js';

export function searchPolicy({ session_id, query }) {
  const session = getSession(session_id);
  if (!session) {
    log.info('tool_called', { route: 'search_policy', sid6: sid6(session_id), found: false });
    return { found: false, error: 'SESSION_NOT_FOUND' };
  }

  const results = searchIndex(session.index, query ?? '');
  log.info('tool_called', { route: 'search_policy', sid6: sid6(session_id), n_results: results.length });
  // So the browser's Sources panel can show the passages just returned, per §3.
  publish(session_id, 'sources_shown', { query, results });
  return { found: results.length > 0, results };
}
