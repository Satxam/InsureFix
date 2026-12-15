// rateLimit.js — tiny in-memory fixed-window rate limiter, per §9.
// Uploads: 5/min per IP. Tool calls: 60/min per session.

const buckets = new Map();

export function checkRateLimit(key, limit, windowMs) {
  const now = Date.now();
  const bucket = buckets.get(key);

  if (!bucket || now - bucket.windowStart >= windowMs) {
    buckets.set(key, { count: 1, windowStart: now });
    return { allowed: true };
  }
  if (bucket.count >= limit) {
    return { allowed: false };
  }
  bucket.count += 1;
  return { allowed: true };
}

export function rateLimitMiddleware({ keyFn, limit, windowMs }) {
  return (req, res, next) => {
    const key = keyFn(req);
    const { allowed } = checkRateLimit(key, limit, windowMs);
    if (!allowed) {
      return res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests.' },
      });
    }
    next();
  };
}

// Only used by tests to get a clean slate between runs.
export function _clearRateLimitsForTests() {
  buckets.clear();
}
