# InsureFix

Upload an insurance policy PDF and ask about it out loud, in Hindi, English or
Hinglish. The voice assistant answers from that document only, and the page shows
the exact passages and page numbers it used. Nothing is stored: the document lives
in server memory for one session and is deleted when the call ends, when the user
deletes it, or after 30 minutes.

| Upload | Ready to talk | Summary card and evidence | Phone (375 px) |
|---|---|---|---|
| ![Upload screen](docs/screenshots/01-upload.jpg) | ![Ready state](docs/screenshots/02-ready.jpg) | ![Policy card and evidence list](docs/screenshots/03-card-and-evidence.jpg) | ![Mobile layout](docs/screenshots/04-mobile.jpg) |

Screenshots are of the running app with an 18-page health policy. In the third
one, the searches and card points were sent to the real tool endpoints by a
script rather than by a live voice call.

## Status

**Working and verified on live calls**

- PDF upload, text extraction, chunking and per-session search.
- Web voice calls through Bolna (`@bolna/web-call`), with the agent calling
  `search_policy` against the user's own document. One short query per topic.
- Bolna's tool authentication (Bolna sends the token with no `Bearer ` prefix;
  both forms are accepted).
- Bolna's end-of-call webhook deletes the session. The status is
  `call-disconnected`, then `completed`. The session id comes back at
  `context_details.recipient_data.session_id`.

**Implemented, waiting on one live call to confirm**

- `add_card_item`: the agent adds summary-card points one call at a time. It
  replaced `show_policy_card`, which the agent never called on three live calls.
  The endpoint is tested; the agent actually using it is not yet confirmed.
- Silencing Bolna's default "Just give me a moment" line, which it speaks before
  every tool call (set to a single space; an empty value did not work).
- The agent ending the call when the user says goodbye (`hangup_after_LLMCall`).

**Not done**

- Acceptance scenarios A1–A9 have not been run as a formal set.
- Extraction tested on one real policy only (plus synthetic fixtures).
- Not deployed. Runs locally behind an HTTPS tunnel.

## How it works

```
Browser (web/)                 Node server (server/)                  Bolna cloud
--------------                 ---------------------                  -----------
upload PDF ------------------> POST /api/policy
                               extract -> chunk -> index, in memory
"Start talking" -------------> POST /api/voice-session --- mint ----> web-call session
WebRTC audio <--------------------------------------------------------> STT -> LLM -> TTS
                               POST /tools/search_policy <----------- tool call
                               POST /tools/add_card_item <----------- tool call
live updates <--- SSE -------- GET /api/session/:id/events
                               POST /webhooks/bolna <---------------- call ended
                               -> session deleted
```

Bolna's servers call the `/tools/*` and `/webhooks/*` routes, so the server has to
be reachable over public HTTPS.

Decisions worth knowing:

- **The document stays on our server, not in Bolna's knowledge base.** A knowledge
  base attaches to an agent, so two people using the same agent at once would
  search each other's documents. Each session gets its own in-memory index instead.
- **Every summary point is checked in code.** `server/verify.js` accepts a point
  only if its quote appears in the document: on the stated page, the page either
  side, or with at least 85% word overlap. Anything else is rejected and never
  reaches the screen.
- **An unknown session id is never replaced with another one.** Every tool resolves
  its session by id and returns `SESSION_NOT_FOUND` when it can't find it.
- **One agent, defined in code.** `server/bolna/agent.js` is the source of truth;
  `scripts/sync_agent.js` pushes it to Bolna.

## Setup

Requires Node.js 20 or newer.

```bash
npm install
cp .env.example .env
npm test
npm start
```

Open http://localhost:3000. Uploading and reading a policy works without any
Bolna configuration; voice needs the steps below.

To see the summary card and evidence list fill in without a voice call, upload a
PDF, copy the `session_id` from the `POST /api/policy` response (browser dev tools,
Network tab), then in a second terminal:

```bash
node scripts/simulate_tools.js <session_id>
```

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
docs/screenshots/        images used in this README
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
