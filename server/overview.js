// overview.js — builds the short policy_overview handed to the voice agent as
// user_data context, per §8. Pages 1–3 plus any page mentioning a key term,
// de-duplicated and capped.

export const OVERVIEW_MAX_CHARS = 3000;

const OVERVIEW_KEYWORDS = [
  'schedule',
  'sum insured',
  'policy period',
  'premium',
  'plan name',
];

/**
 * @param {string[]} pages pages[i] is page i+1's cleaned text
 * @returns {string} overview text, capped at OVERVIEW_MAX_CHARS
 */
export function buildOverview(pages) {
  const picked = new Set();

  // Always pages 1-3 (if they exist).
  for (let i = 0; i < Math.min(3, pages.length); i += 1) {
    picked.add(i);
  }

  // Plus any page mentioning a key term.
  pages.forEach((text, i) => {
    const lower = text.toLowerCase();
    if (OVERVIEW_KEYWORDS.some((kw) => lower.includes(kw))) {
      picked.add(i);
    }
  });

  const orderedIndices = [...picked].sort((a, b) => a - b);
  const sections = orderedIndices.map((i) => `[Page ${i + 1}] ${pages[i]}`);

  let overview = sections.join('\n');
  if (overview.length > OVERVIEW_MAX_CHARS) {
    overview = overview.slice(0, OVERVIEW_MAX_CHARS);
  }
  return overview;
}
