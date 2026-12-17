// scripts/probe_p5_extract.js — Phase 4 probe P5: run the real document
// pipeline (extract -> chunk -> index -> search -> overview) on local real
// policy PDFs. Prints ONLY counts, timings and page numbers -- never policy
// text, so its output is safe to paste into a phase report.
//
// Usage: node scripts/probe_p5_extract.js <file.pdf> [more.pdf ...]
//
// "term on page" checks whether the top-ranked page literally contains the
// query's key term -- a cheap sanity signal, not proof of the best page.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { extractPdf } from '../server/pdf/extract.js';
import { chunkPages } from '../server/pdf/chunk.js';
import { buildIndex, searchIndex } from '../server/search/index.js';
import { buildOverview } from '../server/overview.js';

const QUERIES = [
  ['sum insured', 'sum insured'],
  ['room rent limit', 'room rent'],
  ['waiting period', 'waiting period'],
  ['co-payment', 'co-pay'],
  ['exclusions', 'exclu'],
  ['sub-limits', 'limit'],
];

const pageText = (p) => (typeof p === 'string' ? p : p?.text ?? '');

for (const file of process.argv.slice(2)) {
  console.log(`\n=== ${path.basename(file)} ===`);
  const buf = readFileSync(file);
  const t0 = performance.now();
  let pages;
  try {
    pages = await extractPdf(buf);
    if (!Array.isArray(pages)) pages = pages?.pages ?? [];
  } catch (err) {
    console.log(`REJECTED: ${err.code ?? err.name} (${Math.round(performance.now() - t0)} ms)`);
    continue;
  }
  const tExtract = performance.now() - t0;
  const lens = pages.map((p) => pageText(p).length).sort((a, b) => a - b);
  const chunks = chunkPages(pages);
  const index = buildIndex(chunks);
  const overview = buildOverview(pages);
  const tAll = performance.now() - t0;

  console.log(`size ${(buf.length / 1024).toFixed(1)} KB | pages ${pages.length} | chars ${lens.reduce((a, b) => a + b, 0)}`);
  console.log(`chars/page min ${lens[0]} median ${lens[Math.floor(lens.length / 2)]} max ${lens[lens.length - 1]}`);
  console.log(`chunks ${chunks.length} | overview ${String(overview?.text ?? overview).length} chars`);
  console.log(`extract ${Math.round(tExtract)} ms | full pipeline ${Math.round(tAll)} ms`);

  for (const [q, term] of QUERIES) {
    const results = searchIndex(index, q);
    const list = Array.isArray(results) ? results : results?.results ?? [];
    const pagesHit = list.map((r) => r.page);
    const top = list[0];
    const termOnTop = top ? pageText(pages[top.page - 1]).toLowerCase().includes(term) : false;
    const pagesWithTerm = pages
      .map((p, i) => (pageText(p).toLowerCase().includes(term) ? i + 1 : null))
      .filter(Boolean);
    console.log(
      `  "${q}": pages [${pagesHit.join(', ')}] | term on top page: ${top ? termOnTop : 'n/a'} | term appears on pages [${pagesWithTerm.join(', ')}]`
    );
  }
}
