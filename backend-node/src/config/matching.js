function loadMatchingConfig(env = process.env) {
  const configuredMinimum = env.MATCH_MIN_SCORE === undefined ? 50 : Number(env.MATCH_MIN_SCORE);
  const timeoutMs = env.MATCHING_SERVICE_TIMEOUT_MS === undefined ? 15000 : Number(env.MATCHING_SERVICE_TIMEOUT_MS);
  const serviceUrl = env.MATCHING_SERVICE_URL?.trim().replace(/\/+$/, "") || null;

  if (!Number.isFinite(configuredMinimum) || configuredMinimum < 0 || configuredMinimum > 100) {
    throw new Error("MATCH_MIN_SCORE must be between 0 and 100");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) {
    throw new Error("MATCHING_SERVICE_TIMEOUT_MS must be between 100 and 120000");
  }
  if (serviceUrl) {
    let parsed;
    try {
      parsed = new URL(serviceUrl);
    } catch {
      throw new Error("MATCHING_SERVICE_URL must be a valid HTTP(S) URL");
    }
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || parsed.hash) {
      throw new Error("MATCHING_SERVICE_URL must be an HTTP(S) URL without credentials or a fragment");
    }
    const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname.toLowerCase());
    if (parsed.protocol === "http:" && !isLoopback) {
      throw new Error("MATCHING_SERVICE_URL must use HTTPS unless it targets loopback");
    }
  }

  return Object.freeze({
    serviceUrl,
    serviceToken: env.MATCHING_SERVICE_TOKEN?.trim() || null,
    minScore: configuredMinimum,
    timeoutMs,
  });
}

module.exports = { loadMatchingConfig };
