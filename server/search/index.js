// search/index.js — one MiniSearch index per session over chunk text, per §8.
// English stop-words, prefix + fuzzy matching so "room rent limit" style
// queries forgive minor misspellings and partial words.

import MiniSearch from 'minisearch';

export const SEARCH_FUZZY = 0.2;
export const SEARCH_RESULT_LIMIT = 4;
export const SEARCH_RESULT_MAX_CHARS = 600;

/**
 * Build a search index over a document's chunks.
 * @param {{ page: number, text: string }[]} chunks
 * @returns {MiniSearch} ready to call .search(query) on
 */
export function buildIndex(chunks) {
  const documents = chunks.map((chunk, id) => ({
    id,
    page: chunk.page,
    text: chunk.text,
  }));

  const miniSearch = new MiniSearch({
    fields: ['text'],
    storeFields: ['page', 'text'],
    processTerm: (term) => term.toLowerCase(),
  });
  miniSearch.addAll(documents);
  return miniSearch;
}

/**
 * Search an index and return the top results, each capped in length.
 * @param {MiniSearch} index
 * @param {string} query
 * @returns {{ page: number, text: string }[]}
 */
export function searchIndex(index, query) {
  const results = index.search(query, {
    prefix: true,
    fuzzy: SEARCH_FUZZY,
  });

  return results.slice(0, SEARCH_RESULT_LIMIT).map((r) => ({
    page: r.page,
    text: r.text.length > SEARCH_RESULT_MAX_CHARS ? r.text.slice(0, SEARCH_RESULT_MAX_CHARS) : r.text,
  }));
}
