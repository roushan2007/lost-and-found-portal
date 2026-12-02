const assert = require("node:assert/strict");
const test = require("node:test");
const { AUTH_RATE_LIMITS, RATE_LIMIT_DETAIL, createIpRateLimiter } = require("../src/middleware/ipRateLimit");

function invoke(middleware, ip) {
  const result = { statusCode: null, headers: {}, body: null, passed: false };
  const res = {
    set(name, value) { result.headers[name.toLowerCase()] = value; return this; },
    status(code) { result.statusCode = code; return this; },
    json(body) { result.body = body; return this; },
  };
  middleware({ ip, socket: { remoteAddress: ip } }, res, () => { result.passed = true; });
  return result;
}

test("auth rate limits allow normal attempts, isolate IPs, and return a generic response after the limit", () => {
  let now = 1000;
  const loginLimit = createIpRateLimiter({ limit: 2, windowMs: 60_000, now: () => now });

  assert.equal(invoke(loginLimit, "127.0.0.1").passed, true);
  assert.equal(invoke(loginLimit, "127.0.0.1").passed, true);
  const limited = invoke(loginLimit, "127.0.0.1");
  assert.equal(limited.passed, false);
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.body.detail, RATE_LIMIT_DETAIL);
  assert.equal(limited.headers["retry-after"], "60");
  assert.equal(JSON.stringify(limited).includes("email"), false);
  assert.equal(invoke(loginLimit, "127.0.0.2").passed, true);

  now += 60_001;
  assert.equal(invoke(loginLimit, "127.0.0.1").passed, true);
});

test("login and registration use separate, development-appropriate limits", () => {
  assert.deepEqual(AUTH_RATE_LIMITS.login, { limit: 30, windowMs: 15 * 60 * 1000 });
  assert.deepEqual(AUTH_RATE_LIMITS.registration, { limit: 10, windowMs: 60 * 60 * 1000 });
});

test("invalid rate-limit configuration is rejected", () => {
  assert.throws(() => createIpRateLimiter({ limit: 0, windowMs: 1000 }), TypeError);
  assert.throws(() => createIpRateLimiter({ limit: 1, windowMs: 0 }), TypeError);
});
