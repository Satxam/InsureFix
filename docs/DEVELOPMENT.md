# InsureFix: developer guide

Setup details, the HTTP API, security notes and known limitations. For the
overview, see the [README](../README.md).

## Running with voice

1. Fill in `.env`:

   | Variable | Purpose |
   |---|---|
   | `PORT` | Local port, default `3000` |
   | `PUBLIC_BASE_URL` | Public HTTPS URL that forwards to the local port |
   | `TOOL_TOKEN` | Shared secret Bolna sends when calling `/tools/*` and `/webhooks/*`. Required once `PUBLIC_BASE_URL` is set; the server refuses to start without it |
   | `BOLNA_API_KEY` | Bolna API key. Server-side only, never sent to the browser |
   | `BOLNA_AGENT_ID` | The id of the one Bolna agent |

2. Start an HTTPS tunnel to the local port and put its URL in `PUBLIC_BASE_URL`.
   Development used ngrok:

   ```bash
   ngrok http --url=<your-domain> 3000
   ```

3. Push the agent definition (prompt, tools, webhook URL) to Bolna. Run this
   again whenever `PUBLIC_BASE_URL`, `server/bolna/agent.js` or
   `agent/system_prompt.md` changes:

   ```bash
   node scripts/sync_agent.js <agent_id>              # 180 s call limit
   node scripts/sync_agent.js <agent_id> --mode=demo  # 600 s call limit
   ```

4. Run `npm start`, open http://localhost:3000, upload a policy and press
   **Start talking**. Use headphones so the agent doesn't hear itself.

`GET /api/health` reports whether each setting is present, as `true`/`false` only.

## Scripts

| Script | What it does |
|---|---|
| `scripts/sync_agent.js` | Creates/updates the Bolna agent from `server/bolna/agent.js` |
| `scripts/simulate_tools.js` | Sends tool calls to a session, including one fabricated quote that should be rejected |
| `scripts/make_fixtures.js` | Builds the synthetic PDFs used by the tests |
| `scripts/probe_p1_web_session.js`, `probe_p2_user_data.js` | Standalone checks of Bolna's session minting and `user_data` limits |
| `scripts/probe_p5_extract.js` | Runs the document pipeline on local PDFs and prints counts and page numbers only |

## HTTP API

Errors are always `{ "error": { "code": "UPPER_SNAKE", "message": "..." } }`.

| Route | Purpose |
|---|---|
| `POST /api/policy` | Upload a PDF (multipart `file`). Returns `session_id`, `pages`, `chars`, `expires_at`. Rejects with `TOO_LARGE`, `NOT_PDF`, `SCANNED_PDF`, `ENCRYPTED`, `EMPTY`, `RATE_LIMITED` |
| `POST /api/voice-session` | Mints a Bolna web-call session for a document session |
| `GET /api/session/:id` | Session status and current card |
| `GET /api/session/:id/events` | Server-sent events: `card_updated`, `sources_shown`, `session_ended`, `deleted` |
| `POST /api/session/:id/end`, `DELETE /api/session/:id` | End or delete a session. Both are idempotent |
| `POST /tools/search_policy` | Called by Bolna. Top 4 passages, each up to 600 characters |
| `POST /tools/add_card_item` | Called by Bolna. Adds one quote-verified point to the card |
| `POST /tools/show_policy_card` | Earlier whole-card version, kept for compatibility. The agent no longer uses it |
| `POST /webhooks/bolna?token=` | Bolna status updates. A terminal status deletes the session |
| `GET /api/health` | Configuration presence as booleans |

## Privacy and security

- Policies are never written to disk. The upload buffer is dropped after
  extraction, and sessions expire 30 minutes after creation (swept every 60 s).
- The browser uses no `localStorage`, `sessionStorage` or IndexedDB; a refresh
  clears the page.
- Logs (`logs/app.log`) never contain document text, questions or transcripts.
  They record events, counts, timings and the first 6 characters of a session id.
  Test runs log to `logs/test.log` instead.
- The Bolna key stays on the server. A test checks that it never appears in any
  HTTP response.
- Tool routes compare the token in constant time. Rate limits: 5 uploads per
  minute per IP, 60 tool calls per minute per session.
- The session id (128-bit random) works as a capability: anyone holding it can
  read that session until it ends.
- `.gitignore` excludes `.env`, `*.pdf` and `logs/*.log`.

## Known limitations

- Scanned (image-only) PDFs are rejected; there is no OCR.
- Sessions live in one process's memory, so it must run as a single instance.
  A restart ends every session.
- The browser page does not detect a call that Bolna ends on its own. The webhook
  still deletes the session, and the page switches to its ended state on the
  resulting `deleted` event.
- How Bolna's Hindi voice reads numbers and rupee amounts is controlled only
  through the prompt.
- `pdfjs-dist` may print "Unable to load font data" warnings during extraction.
  They don't affect text extraction. On some machines `@napi-rs/canvas` (a
  dependency of `pdfjs-dist`) also warns about a missing native binding when
  `node_modules` was installed on a different OS or architecture; reinstalling
  on the machine that runs the server clears it.

## Project layout

```
server/
  index.js            routes, upload handling, error handler
  config.js, log.js   environment loading, structured JSON logging
  pdf/                extract.js (pdfjs-dist), chunk.js
  search/index.js     per-session MiniSearch index
  overview.js         policy overview passed to the agent at call start
  sessions.js         in-memory store, TTL sweeper
  events.js           per-session server-sent events
  verify.js           quote verification
  middleware/auth.js  tool token check
  rateLimit.js        fixed-window rate limiter
  tools/              search_policy, add_card_item, show_policy_card
  bolna/              agent.js (agent definition), client.js (session minting)
  webhooks/bolna.js   end-of-call handling
agent/system_prompt.md   the agent's instructions
web/                     one page, no build step: index.html, app.js, styles.css, brand/
scripts/                 see Scripts above
test/                    node:test suite (npm test)
docs/                    this guide, architecture diagram, README screenshots
```

## Tests

```bash
npm test
```

31 tests using `node:test`, each starting the server on a random port. They cover:

- uploads: text PDF accepted with the right page count, scanned PDF and non-PDF rejected
- search ranking the right page for "room rent", "waiting period" and "co-payment"
- tool auth (missing or wrong token, Bolna's bare-token form) and the tool rate limit
- unknown session ids returning `SESSION_NOT_FOUND` with no fallback
- card endpoints: fabricated quotes, bad sections and duplicates rejected
- prompt-injection text in a PDF returned as plain data
- voice-session minting, including that the Bolna key never appears in a response
- the webhook, including Bolna's real payload shape
- server-sent events, session end/delete, and static file serving

Not covered by automated tests yet: encrypted PDFs, the 30-minute expiry sweep,
and two sessions running at the same time. Test PDFs are generated in memory; no
real policies are committed.
