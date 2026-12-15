// chunk.js — page-aware chunking, per §8.
// Each page's text becomes one or more ~700-char chunks, overlapping by ~120
// chars, split on sentence boundaries where possible. Every chunk keeps its
// originating page number so search results can cite a page.

export const CHUNK_TARGET_CHARS = 700;
export const CHUNK_OVERLAP_CHARS = 120;

// Split on sentence-ish boundaries (., !, ?, Hindi danda U+0964/U+0965)
// followed by whitespace, without losing the punctuation.
const SENTENCE_BOUNDARY = /(?<=[.!?।॥])\s+/;

function splitIntoSentences(text) {
  if (!text) return [];
  return text.split(SENTENCE_BOUNDARY).filter((s) => s.length > 0);
}

/**
 * Chunk a single page's cleaned text.
 * @param {string} pageText
 * @param {number} pageNumber 1-based
 * @returns {{ page: number, text: string }[]}
 */
export function chunkPage(pageText, pageNumber) {
  const sentences = splitIntoSentences(pageText);
  if (sentences.length === 0) return [];

  const chunks = [];
  let current = '';

  const flush = () => {
    if (current.trim().length > 0) {
      chunks.push({ page: pageNumber, text: current.trim() });
    }
  };

  for (const sentence of sentences) {
    if (current.length > 0 && current.length + 1 + sentence.length > CHUNK_TARGET_CHARS) {
      flush();
      // Start the next chunk with the tail of the previous one, for overlap.
      const overlapStart = Math.max(0, current.length - CHUNK_OVERLAP_CHARS);
      current = current.slice(overlapStart);
    }
    current = current.length > 0 ? `${current} ${sentence}` : sentence;
  }
  flush();

  // A page with no sentence punctuation at all still becomes one chunk.
  if (chunks.length === 0 && pageText.trim().length > 0) {
    chunks.push({ page: pageNumber, text: pageText.trim() });
  }

  return chunks;
}

/**
 * Chunk every page of a document.
 * @param {string[]} pages pages[i] is page i+1's cleaned text
 * @returns {{ page: number, text: string }[]}
 */
export function chunkPages(pages) {
  return pages.flatMap((pageText, i) => chunkPage(pageText, i + 1));
}
