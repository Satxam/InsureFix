# InsureFix v2

Voice agent that lets a policyholder upload their insurance policy PDF and ask
about it out loud, in Hindi or English, with every answer grounded in and
cited to their own document. See `MASTER_PROMPT_v2.md` (project doc) for the
full spec, decisions, and phase plan.

## Status

Phase 0 (Skeleton) complete. See `logs/app.log` for structured runtime logs.

## Setup

```bash
npm install
cp .env.example .env   # fill in values as later phases need them
npm test                # runs node:test suite in test/
npm start                # starts the server on $PORT (default 3000)
```

`GET /api/health` reports which required secrets are configured, as booleans
only — never their values.

## Environment variables

See `.env.example`. `TOOL_TOKEN` is required before `PUBLIC_BASE_URL` is set
(the server refuses to start otherwise — see `server/config.js`).

## Repository layout

See `MASTER_PROMPT_v2.md` §4 for the full intended layout. Scaffolded so far:
`server/index.js`, `server/config.js`, `server/log.js`, `test/health.test.js`.

## Notes

- No real policy documents are ever committed (see `.gitignore`).
- Secrets are never logged — only presence (`set`/`missing`).
