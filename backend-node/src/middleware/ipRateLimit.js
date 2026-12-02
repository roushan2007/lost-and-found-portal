const AUTH_RATE_LIMITS = Object.freeze({
  login: Object.freeze({ limit: 30, windowMs: 15 * 60 * 1000 }),
  registration: Object.freeze({ limit: 10, windowMs: 60 * 60 * 1000 }),
});
const MAX_TRACKED_CLIENTS = 2048;
const RATE_LIMIT_DETAIL = "Too many authentication attempts. Please try again later.";

function createIpRateLimiter({ limit, windowMs, now = Date.now }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new TypeError("Rate limit and window must be positive integers");
  }

  const buckets = new Map();
  return function ipRateLimit(req, res, next) {
    const currentTime = now();
    const clientKey = req.ip || req.socket?.remoteAddress || "unknown";
    let bucket = buckets.get(clientKey);

    if (!bucket || currentTime - bucket.startedAt >= windowMs) {
      if (!bucket && buckets.size >= MAX_TRACKED_CLIENTS) {
        for (const [key, value] of buckets) {
          if (currentTime - value.startedAt >= windowMs) buckets.delete(key);
        }
        if (buckets.size >= MAX_TRACKED_CLIENTS) {
          res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
          return res.status(429).json({ detail: RATE_LIMIT_DETAIL });
        }
      }
      bucket = { startedAt: currentTime, count: 0 };
      buckets.set(clientKey, bucket);
    }

    if (bucket.count >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.startedAt + windowMs - currentTime) / 1000));
      res.set("Retry-After", String(retryAfterSeconds));
      return res.status(429).json({ detail: RATE_LIMIT_DETAIL });
    }

    bucket.count += 1;
    return next();
  };
}

module.exports = { AUTH_RATE_LIMITS, RATE_LIMIT_DETAIL, createIpRateLimiter };
