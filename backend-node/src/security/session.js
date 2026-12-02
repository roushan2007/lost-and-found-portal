const crypto = require("node:crypto");

const CSRF_CONTEXT = "campus-lost-found-csrf-v1";

function createSessionToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function tokenDigest(token) {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function csrfTokenForSession(rawSessionToken) {
  return crypto
    .createHmac("sha256", rawSessionToken)
    .update(CSRF_CONTEXT, "utf8")
    .digest("base64url");
}

function safeTokenEqual(supplied, expected) {
  if (typeof supplied !== "string" || typeof expected !== "string") return false;
  const suppliedBytes = Buffer.from(supplied, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return suppliedBytes.length === expectedBytes.length
    && crypto.timingSafeEqual(suppliedBytes, expectedBytes);
}

function setSessionCookie(response, rawToken, config) {
  response.cookie(config.cookieName, rawToken, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: config.cookiePath,
    maxAge: config.sessionTtlMinutes * 60 * 1000,
  });
}

function clearSessionCookie(response, config) {
  response.clearCookie(config.cookieName, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: config.cookiePath,
  });
}

module.exports = {
  createSessionToken,
  tokenDigest,
  csrfTokenForSession,
  safeTokenEqual,
  setSessionCookie,
  clearSessionCookie,
};
