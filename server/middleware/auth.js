// auth.js — Bolna-facing endpoints require Authorization: ${TOOL_TOKEN},
// compared in constant time, per §5/§9. Wrong or missing -> 401.
//
// VERIFIED LIVE (Phase 4 probe P3, real test call): Bolna's custom-function
// api_token is sent as the RAW Authorization header value, with no "Bearer "
// scheme prefix (confirmed via a temporary header-logging probe: the real
// header was exactly the token string itself). The spec assumed a normal
// "Bearer <token>" scheme; this accepts both so a non-Bolna caller (tests,
// curl -H "Authorization: Bearer ...") keeps working too.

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
  // Bolna sends the bare token with no "Bearer " prefix (verified live);
  // accept that shape too rather than only the standard scheme.
  const provided = match ? match[1] : header;
  const expected = config.toolToken;

  if (!expected || !timingSafeEqualStrings(provided, expected)) {
    return res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Missing or invalid bearer token.' },
    });
  }
  next();
}
