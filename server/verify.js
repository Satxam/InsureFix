// verify.js — quote verification for Policy Card items, per §9.
// A card item is only ever shown to the user if its quote can actually be
// found in the document. This is enforced in code, not just in the prompt:
// "Ask the model nicely" is not a guardrail (§2).

export const MIN_QUOTE_CHARS = 12;
export const MAX_ITEMS_PER_SECTION = 6;
export const MAX_TEXT_CHARS = 120;
export const TOKEN_OVERLAP_THRESHOLD = 0.85;

// Unicode NFKC, lowercase, strip punctuation, collapse whitespace.
export function normalize(s) {
  return (s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(normalized) {
  return normalized.length ? normalized.split(' ') : [];
}

// Best token-overlap of any window (sized to the quote) within the page.
function bestWindowOverlap(quoteTokens, pageTokens) {
  const quoteSet = new Set(quoteTokens);
  if (quoteSet.size === 0) return 0;

  const windowSize = quoteTokens.length;
  if (pageTokens.length <= windowSize) {
    const windowSet = new Set(pageTokens);
    let match = 0;
    for (const t of quoteSet) if (windowSet.has(t)) match += 1;
    return match / quoteSet.size;
  }

  let best = 0;
  for (let i = 0; i <= pageTokens.length - windowSize; i += 1) {
    const windowSet = new Set(pageTokens.slice(i, i + windowSize));
    let match = 0;
    for (const t of quoteSet) if (windowSet.has(t)) match += 1;
    const overlap = match / quoteSet.size;
    if (overlap > best) best = overlap;
  }
  return best;
}

/**
 * Verify a single card item's quote against the document's page text.
 * @param {{ quote: string, page: number }} item
 * @param {string[]} pages pages[i] is page i+1's cleaned text
 * @returns {{ ok: true, page: number } | { ok: false, reason: string }}
 */
export function verifyQuote({ quote, page }, pages) {
  const normQuote = normalize(quote);

  if (normQuote.length < MIN_QUOTE_CHARS) {
    return { ok: false, reason: 'QUOTE_TOO_SHORT' };
  }

  const pageText = (n) => pages[n - 1];

  // 1. Exact substring on the stated page.
  if (pageText(page) !== undefined && normalize(pageText(page)).includes(normQuote)) {
    return { ok: true, page };
  }

  // 2. Exact substring on page ±1 — accept with the corrected page.
  for (const candidate of [page - 1, page + 1]) {
    const text = pageText(candidate);
    if (text !== undefined && normalize(text).includes(normQuote)) {
      return { ok: true, page: candidate };
    }
  }

  // 3. Best sliding window on the stated page with token overlap >= 0.85.
  const statedText = pageText(page);
  if (statedText !== undefined) {
    const overlap = bestWindowOverlap(tokenize(normQuote), tokenize(normalize(statedText)));
    if (overlap >= TOKEN_OVERLAP_THRESHOLD) {
      return { ok: true, page };
    }
  }

  // 4. Otherwise reject.
  return { ok: false, reason: 'QUOTE_NOT_FOUND' };
}

/**
 * Verify a whole card submission (all four sections), enforcing per-section
 * caps and text length, per §9. Rejected items never reach the screen.
 * @param {{covered?,not_covered?,key_numbers?,red_flags?}} sections
 * @param {string[]} pages
 * @returns {{ card: object, accepted: number, rejected: {text:string, reason:string}[] }}
 */
export function verifyCard(sections, pages) {
  const SECTION_NAMES = ['covered', 'not_covered', 'key_numbers', 'red_flags'];
  const card = {};
  const rejected = [];
  let accepted = 0;

  for (const name of SECTION_NAMES) {
    const items = Array.isArray(sections[name]) ? sections[name] : [];
    const acceptedItems = [];

    for (const item of items) {
      const text = typeof item?.text === 'string' ? item.text.slice(0, MAX_TEXT_CHARS) : '';
      const page = Number.isInteger(item?.page) ? item.page : -1;
      const quote = typeof item?.quote === 'string' ? item.quote : '';

      if (acceptedItems.length >= MAX_ITEMS_PER_SECTION) {
        rejected.push({ text, reason: 'SECTION_CAP_EXCEEDED' });
        continue;
      }

      const result = verifyQuote({ quote, page }, pages);
      if (result.ok) {
        acceptedItems.push({ text, page: result.page, quote });
        accepted += 1;
      } else {
        rejected.push({ text, reason: result.reason });
      }
    }

    card[name] = acceptedItems;
  }

  return { card, accepted, rejected };
}
