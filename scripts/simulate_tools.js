// simulate_tools.js — drives fake tool calls against a running server, so the
// web UI's Policy Card and Sources panels can be previewed before any real
// Bolna agent exists (Phase 3 exit gate: "manual walkthrough with
// screenshots"). Mimics the agent's own START OF CONVERSATION script (§7):
// search a battery of terms, then submit a card built from what was found.
//
// Usage: start the server (npm start), open http://localhost:<port> in a
// browser, upload a PDF there, then run this script with that session's id:
//   node scripts/simulate_tools.js <session_id> [baseUrl]
// Or with no session id, it uploads its own synthetic fixture and prints the
// session id so you can watch the whole thing happen from a cold start.

import { config } from '../server/config.js';
import { buildTextPolicyPdf } from './make_fixtures.js';

const baseUrl = process.argv[3] ?? `http://127.0.0.1:${config.port}`;

async function callTool(route, body) {
  const res = await fetch(`${baseUrl}/tools/${route}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.toolToken}`,
    },
    body: JSON.stringify(body),
  });
  if (res.status === 401) {
    throw new Error('401 Unauthorized — is TOOL_TOKEN set the same in .env as the running server?');
  }
  return res.json();
}

async function uploadFixture() {
  const pdf = await buildTextPolicyPdf();
  const form = new FormData();
  form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'sample_policy.pdf');
  const res = await fetch(`${baseUrl}/api/policy`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`upload failed: ${res.status} ${await res.text()}`);
  return res.json();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  let sessionId = process.argv[2];

  if (!sessionId) {
    console.log('No session id given — uploading a synthetic fixture policy...');
    const { session_id, pages } = await uploadFixture();
    sessionId = session_id;
    console.log(`Uploaded. session_id=${sessionId} pages=${pages}`);
    console.log('Open the web UI and this session will already be gone by the time you look -');
    console.log('the page only knows about a session it uploaded itself. Re-run with no args and');
    console.log('upload through the browser first if you want to watch it live end-to-end.');
  }

  console.log(`\nSimulating agent search battery against session ${sessionId}...`);
  const queries = [
    'sum insured',
    'exclusions',
    'waiting period',
    'co-payment',
    'room rent',
    'sub-limits',
  ];

  const found = [];
  for (const query of queries) {
    await sleep(150);
    const result = await callTool('search_policy', { session_id: sessionId, query });
    console.log(`  search_policy("${query}") -> found=${result.found} error=${result.error ?? '-'}`);
    if (result.found) found.push({ query, results: result.results });
  }

  if (found.length === 0) {
    console.log('\nNo search results at all (unknown session?) — not submitting a card.');
    return;
  }

  // Build card items using real quotes copied from search results, exactly
  // as the agent's system prompt instructs (§7) — this is what makes them
  // pass verify.js.
  const pick = (query) => found.find((f) => f.query === query)?.results?.[0];

  const items = [];
  const sumInsured = pick('sum insured');
  if (sumInsured) items.push({ kind: 'key_numbers', text: 'Sum insured', page: sumInsured.page, quote: sumInsured.text });

  const waiting = pick('waiting period');
  if (waiting) items.push({ kind: 'not_covered', text: 'Waiting period applies', page: waiting.page, quote: waiting.text });

  const roomRent = pick('room rent');
  if (roomRent) items.push({ kind: 'key_numbers', text: 'Room rent limit', page: roomRent.page, quote: roomRent.text });

  const copay = pick('co-payment');
  if (copay) items.push({ kind: 'red_flags', text: 'Co-payment applies above 60', page: copay.page, quote: copay.text });

  // Each show_policy_card call REPLACES the session's whole card (matching
  // how the real agent is meant to call it once per update, per §6/§7), so
  // the fabricated item is folded into the SAME card object here rather
  // than sent as a separate call — otherwise a second call would overwrite
  // the first and the UI would show nothing at all, which looks like a bug
  // but is really just this script submitting twice.
  const card = { session_id: sessionId };
  for (const item of items) {
    card[item.kind] = card[item.kind] ?? [];
    card[item.kind].push({ text: item.text, page: item.page, quote: item.quote });
  }
  card.red_flags = card.red_flags ?? [];
  card.red_flags.push({
    text: 'Made up clause',
    page: 1,
    quote: 'this sentence does not appear anywhere in the real document',
  });

  console.log('\nSubmitting show_policy_card with real quotes, plus one fabricated quote mixed in...');
  const cardResult = await callTool('show_policy_card', card);
  console.log(`  accepted=${cardResult.accepted} rejected=${JSON.stringify(cardResult.rejected)}`);
  console.log('  (the fabricated item should appear in "rejected" above, and never in the browser\'s card)');

  console.log('\nDone. If a browser tab has this session open, its Policy Card and Sources panels just updated live.');
}

main().catch((err) => {
  console.error('simulate_tools.js failed:', err.message);
  process.exitCode = 1;
});
