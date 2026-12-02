const fs = require("node:fs");
const path = require("node:path");
const dotenv = require("dotenv");

const ENV_FILES = Object.freeze({
  development: ".env.development.local",
  production: ".env.local",
});

function databaseUrl(value) {
  try {
    const parsed = new URL(value);
    if (!["postgres:", "postgresql:"].includes(parsed.protocol)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function requireValidUrls(parsed) {
  const pooled = databaseUrl(parsed.DATABASE_URL);
  const direct = databaseUrl(parsed.DATABASE_URL_UNPOOLED);
  if (!pooled || !direct || !pooled.hostname.includes("-pooler") || direct.hostname.includes("-pooler")) {
    throw new Error("Selected environment must define valid pooled DATABASE_URL and direct DATABASE_URL_UNPOOLED values.");
  }
  return { pooled, direct };
}

function loadEnvironment({ env = process.env, projectRoot = path.resolve(__dirname, "../../..") } = {}) {
  const mode = env.NODE_ENV;
  if (mode !== "development" && mode !== "production" && mode !== "test") {
    throw new Error("NODE_ENV must be explicitly set to development, production, or test.");
  }

  env.NODE_ENV = mode;
  env.APP_ENV = mode;
  if (mode === "test") {
    // Route tests use mocked Prisma clients and must never inherit a live DB URL.
    delete env.DATABASE_URL;
    delete env.DATABASE_URL_UNPOOLED;
    delete env.MATCHING_SERVICE_URL;
    delete env.MATCHING_SERVICE_TOKEN;
    return Object.freeze({ mode, filePath: null });
  }

  const filename = ENV_FILES[mode];
  const filePath = path.join(projectRoot, filename);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Required environment file ${filename} is missing.`);
  }

  let parsed;
  try {
    parsed = dotenv.parse(fs.readFileSync(filePath));
  } catch {
    throw new Error(`Required environment file ${filename} could not be read.`);
  }
  const { pooled, direct } = requireValidUrls(parsed);

  if (mode === "development") {
    let matchingUrl;
    try {
      matchingUrl = new URL(parsed.MATCHING_SERVICE_URL);
    } catch {
      throw new Error("Development environment must configure the private matching service on loopback.");
    }
    if (matchingUrl.protocol !== "http:" || matchingUrl.hostname !== "127.0.0.1"
      || matchingUrl.username || matchingUrl.password || matchingUrl.hash
      || typeof parsed.MATCHING_SERVICE_TOKEN !== "string" || parsed.MATCHING_SERVICE_TOKEN.trim().length < 32) {
      throw new Error("Development matching service configuration is invalid or incomplete.");
    }

    const productionPath = path.join(projectRoot, ENV_FILES.production);
    if (fs.existsSync(productionPath)) {
      let production;
      try {
        production = dotenv.parse(fs.readFileSync(productionPath));
      } catch {
        throw new Error("Development database isolation could not be verified.");
      }
      const productionPooled = databaseUrl(production.DATABASE_URL);
      const productionDirect = databaseUrl(production.DATABASE_URL_UNPOOLED);
      if ((productionPooled && pooled.hostname === productionPooled.hostname)
        || (productionDirect && direct.hostname === productionDirect.hostname)) {
        throw new Error("Development database settings must use endpoints separate from production.");
      }
    }
  }

  // Load non-database settings normally, then explicitly pin both DB URLs to
  // the selected file so inherited shell variables cannot change the target.
  for (const [key, value] of Object.entries(parsed)) {
    if (env[key] === undefined) env[key] = value;
  }
  env.DATABASE_URL = parsed.DATABASE_URL;
  env.DATABASE_URL_UNPOOLED = parsed.DATABASE_URL_UNPOOLED;
  if (mode === "development") {
    env.MATCHING_SERVICE_URL = parsed.MATCHING_SERVICE_URL;
    env.MATCHING_SERVICE_TOKEN = parsed.MATCHING_SERVICE_TOKEN;
  }
  env.NODE_ENV = mode;
  env.APP_ENV = mode;

  return Object.freeze({ mode, filePath });
}

module.exports = { ENV_FILES, loadEnvironment };
