// log.js — structured JSON line logger.
// Writes every event to stdout AND logs/app.log, with redaction of sensitive fields.
// Rule: never log secret values, document text, queries, or transcripts.
// Only lengths, counts, and the first 6 chars of a session id may be logged.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = path.join(__dirname, '..', 'logs');
// Test runs (node --test sets NODE_TEST_CONTEXT) log to their own file so
// fake webhooks and uploads never look like live evidence in app.log.
const LOG_FILE = path.join(LOG_DIR, process.env.NODE_TEST_CONTEXT ? 'test.log' : 'app.log');

// Field names that must never appear with real values in a log line.
const FORBIDDEN_KEYS = new Set([
  'bolna_api_key',
  'bolnaApiKey',
  'tool_token',
  'toolToken',
  'api_key',
  'apiKey',
  'password',
  'secret',
  'document_text',
  'documentText',
  'query_text',
  'transcript',
]);

function ensureLogDir() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}
ensureLogDir();

function redact(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (FORBIDDEN_KEYS.has(key)) {
      out[key] = '[redacted]';
    } else {
      out[key] = value;
    }
  }
  return out;
}

function write(level, event, fields = {}) {
  const line = {
    ts: new Date().toISOString(),
    level,
    event,
    ...redact(fields),
  };
  const serialized = JSON.stringify(line);
  // stdout
  // eslint-disable-next-line no-console
  console.log(serialized);
  // append to file; fire-and-forget but errors are surfaced to stderr
  fs.appendFile(LOG_FILE, serialized + '\n', (err) => {
    if (err) {
      // eslint-disable-next-line no-console
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'error',
          event: 'log_write_failed',
          message: err.message,
        })
      );
    }
  });
}

export const log = {
  info: (event, fields) => write('info', event, fields),
  warn: (event, fields) => write('warn', event, fields),
  error: (event, fields) => write('error', event, fields),
};

export const sid6 = (sessionId) =>
  typeof sessionId === 'string' ? sessionId.slice(0, 6) : undefined;

export default log;
