// tools/add_card_item.js — add ONE verified point to the Policy Card.
//
// Why this exists: on three live calls the agent never called
// show_policy_card (four arrays of objects in one call) -- Bolna's usage
// showed 415 output tokens for a whole call, i.e. no attempt -- while it
// reliably calls search_policy, which takes two flat strings. This tool has
// the same flat shape: one call per point. Every item still goes through
// verify.js's quote check; rejected items never reach the screen.

import { getSession } from '../sessions.js';
import { verifyQuote, MAX_ITEMS_PER_SECTION, MAX_TEXT_CHARS, normalize } from '../verify.js';
import { log, sid6 } from '../log.js';
import { publish } from '../events.js';

export const SECTIONS = ['covered', 'not_covered', 'key_numbers', 'red_flags'];

export function addCardItem({ session_id, section, text, page, quote }) {
  const session = getSession(session_id);
  if (!session) {
    log.info('tool_called', { route: 'add_card_item', sid6: sid6(session_id), found: false });
    return { found: false, error: 'SESSION_NOT_FOUND' };
  }

  // Bolna's %(name)s templating may deliver page as text; never guess at
  // anything that isn't a whole number.
  const pageNum = /^\s*\d+\s*$/.test(String(page ?? '')) ? Number(page) : -1;
  const sectionKey = String(section ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const cleanText = typeof text === 'string' ? text.trim().slice(0, MAX_TEXT_CHARS) : '';
  const cleanQuote = typeof quote === 'string' ? quote : '';

  const reject = (reason) => {
    log.info('card_item', { sid6: sid6(session_id), accepted: false, reason });
    return { accepted: false, reason };
  };

  if (!SECTIONS.includes(sectionKey)) return reject('BAD_SECTION');
  if (!cleanText) return reject('EMPTY_TEXT');

  const card = (session.card ??= {});
  for (const s of SECTIONS) card[s] ??= [];
  const list = card[sectionKey];

  if (list.length >= MAX_ITEMS_PER_SECTION) return reject('SECTION_CAP_EXCEEDED');
  if (list.some((it) => normalize(it.quote) === normalize(cleanQuote))) return reject('DUPLICATE');

  const result = verifyQuote({ quote: cleanQuote, page: pageNum }, session.pages);
  if (!result.ok) return reject(result.reason);

  list.push({ text: cleanText, page: result.page, quote: cleanQuote });
  log.info('card_item', { sid6: sid6(session_id), accepted: true, section: sectionKey });
  publish(session_id, 'card_updated', { card });
  return { accepted: true, page: result.page };
}
