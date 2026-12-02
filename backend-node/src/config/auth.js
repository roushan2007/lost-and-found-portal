const DEVELOPMENT_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
];

function parseOrigins(value) {
  const origins = (value || DEVELOPMENT_ORIGINS.join(","))
    .split(",")
    .map((entry) => entry.trim().replace(/\/$/, ""))
    .filter(Boolean);

  for (const origin of origins) {
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error("CORS_ORIGINS must contain valid origins");
    }
    if (!/^https?:$/.test(parsed.protocol) || parsed.origin !== origin) {
      throw new Error("CORS_ORIGINS must contain exact HTTP or HTTPS origins without paths");
    }
  }

  return [...new Set(origins)];
}

function loadAuthConfig(env = process.env) {
  const appEnv = (env.APP_ENV || "development").trim().toLowerCase();
  const secureCookies = (env.SESSION_COOKIE_SECURE || "false").trim().toLowerCase() === "true";
  const sameSite = (env.SESSION_COOKIE_SAMESITE || "lax").trim().toLowerCase();
  const ttlMinutes = Number.parseInt(env.SESSION_TTL_MINUTES || "480", 10);

  if (appEnv === "production" && !secureCookies) {
    throw new Error("SESSION_COOKIE_SECURE=true is required in production");
  }
  if (appEnv === "production" && !env.CORS_ORIGINS?.trim()) {
    throw new Error("CORS_ORIGINS must be explicitly configured in production");
  }
  if (!Number.isInteger(ttlMinutes) || ttlMinutes < 1) {
    throw new Error("SESSION_TTL_MINUTES must be an integer of at least 1");
  }
  if (!["lax", "strict", "none"].includes(sameSite)) {
    throw new Error("SESSION_COOKIE_SAMESITE must be Lax, Strict, or None");
  }
  if (sameSite === "none" && !secureCookies) {
    throw new Error("SESSION_COOKIE_SECURE=true is required when SameSite=None");
  }

  const cookieName = env.SESSION_COOKIE_NAME || (secureCookies ? "__Host-lf_session" : "lf_session");
  if (secureCookies && !cookieName.startsWith("__Host-")) {
    throw new Error("Secure session cookies must use the __Host- prefix");
  }
  if (!secureCookies && cookieName.startsWith("__Host-")) {
    throw new Error("__Host- session cookies require SESSION_COOKIE_SECURE=true");
  }

  return Object.freeze({
    appEnv,
    cookieName,
    cookieSecure: secureCookies,
    cookieSameSite: sameSite,
    cookiePath: "/",
    sessionTtlMinutes: ttlMinutes,
    allowedOrigins: Object.freeze(parseOrigins(env.CORS_ORIGINS)),
  });
}

module.exports = { loadAuthConfig, parseOrigins };
