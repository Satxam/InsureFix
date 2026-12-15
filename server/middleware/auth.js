// auth.js — Bolna-facing endpoints require Authorization: Bearer ${TOOL_TOKEN},
// compared in constant time, per §5/§9. Wrong or missing -> 401.

import crypto from 'node:crypto';
import { config } from '../config.js';

function timingSafeEqualStrings(a, b) {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) {
    // Still run a constant-time comparison (against itself) so a length
    // mismatch doesn't short-circuit noticeably faster than a full compare.
    crypto.timingSafeEqual(aBuf, aBuf);
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function requireToolToken(req, res, next) {
  const header = req.get('authorization') ?? '';
  const match = /^Bearer (.+)$/.exec(header);
  const provided = match ? match[1] : '';
  const expected = config.toolToken;

  if (!expected || !timingSafeEqualStrings(provided, expected)) {
    return res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Missing or invalid bearer token.' },
    });
  }
  next();
}
