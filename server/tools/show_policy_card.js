// tools/show_policy_card.js — what the Bolna agent calls to publish the
// Policy Card, per §6. Every item is quote-verified in code (verify.js)
// before it can reach the screen. Unknown/expired session -> SESSION_NOT_FOUND.

import { getSession } from '../sessions.js';
import { verifyCard } from '../verify.js';
import { log, sid6 } from '../log.js';
import { publish } from '../events.js';

export function showPolicyCard({ session_id, covered, not_covered, key_numbers, red_flags }) {
  const session = getSession(session_id);
  if (!session) {
    log.info('tool_called', { route: 'show_policy_card', sid6: sid6(session_id), found: false });
    return { found: false, error: 'SESSION_NOT_FOUND' };
  }

  const { card, accepted, rejected } = verifyCard(
    { covered, not_covered, key_numbers, red_flags },
    session.pages
  );

  session.card = card;

  log.info('card_verified', {
    sid6: sid6(session_id),
    accepted,
    rejected: rejected.length,
  });

  // So the browser's Policy Card panel updates live, per §3/§11.
  publish(session_id, 'card_updated', { card });

  return { accepted, rejected };
}
