# InsureFix v2

Voice agent that lets a policyholder upload their insurance policy PDF and ask
about it out loud, in Hindi or English, with every answer grounded in and
cited to their own document. See `MASTER_PROMPT_v2.md` (project doc) for the
full spec, decisions, and phase plan.

## Status

Phases 0-3 complete and verified live (skeleton, document pipeline, tools +
guardrails, web UI). See `logs/app.log` for structured runtime logs.

Phase 3 exit gate evidence: uploaded a real 18-page Star Health policy PDF
through the browser on the user's own Windows machine, ran
`node scripts/simulate_tools.js <session_id>` against the live session, and
confirmed the Policy Card renders only verified items (4 accepted, each with
its real page number) while a deliberately fabricated quote submitted in the
same call was rejected (`QUOTE_NOT_FOUND`) and never appeared in the UI.

Not yet started: Phase 4 (Bolna probes), Phase 5 (integration), Phase 6
(hardening + demo).

## Setup

```bash
npm install
cp .env.example .env   # fill in BOLNA_API_KEY, TOOL_TOKEN, etc. as later phases need them
npm test                # runs node:test suite in test/
npm start                # starts the server on $PORT (default 3000)
```

Open `http://localhost:<port>` to use the web UI, or run
`node scripts/simulate_tools.js [session_id]` in a second terminal (while
`npm start` is running) to preview the Policy Card and Sources panels filling
in live, without a real Bolna agent.

`GET /api/health` reports which required secrets are configured, as booleans
only — never their values.

## Environment variables

See `.env.example`. `TOOL_TOKEN` is required before `PUBLIC_BASE_URL` is set
(the server refuses to start otherwise — see `server/config.js`).

## Repository layout

See `MASTER_PROMPT_v2.md` §4 for the full intended layout.

- `server/index.js` — Express app: health, upload, session, SSE, tool routes
- `server/config.js`, `server/log.js` — env/config loading, structured logging
- `server/pdf/extract.js` — PDF text extraction (pdfjs-dist)
- `server/pdf/chunk.js`, `server/search/index.js`, `server/overview.js` — chunking, search index, overview
- `server/sessions.js`, `server/events.js` — in-memory session store + SSE fan-out
- `server/verify.js` — quote verification against the source document
- `server/middleware/auth.js`, `server/rateLimit.js` — tool auth, rate limiting
- `server/tools/search_policy.js`, `server/tools/show_policy_card.js` — Bolna-facing tool endpoints
- `web/` — static one-page UI (no build step, no browser storage)
- `scripts/make_fixtures.js` — synthetic test PDFs
- `scripts/simulate_tools.js` — stands in for a real Bolna agent for manual testing
- `test/` — automated test suite (`node --test "test/*.test.js"`)

## Noted, not fixed

- `@napi-rs/canvas` (a transitive dependency of `pdfjs-dist`) logs a
  "Cannot find native binding" warning on startup on some machines when
  `node_modules` was installed under a different OS/arch than the one
  running `npm start`. It's non-fatal — canvas is only used for optional
  rendering pdfjs doesn't need here — but a clean
  `rm -rf node_modules package-lock.json && npm install` on the machine
  that will run the server clears it.

## Notes

- No real policy documents are ever committed (see `.gitignore`).
- Secrets are never logged — only presence (`set`/`missing`).
- User content (document text, queries, transcripts) is never logged.
