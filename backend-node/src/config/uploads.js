const path = require("node:path");

const BACKEND_NODE_DIR = path.resolve(__dirname, "../..");
const FASTAPI_UPLOAD_DIR = path.resolve(BACKEND_NODE_DIR, "../backend/uploads");
const DEFAULT_MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function isWithinDirectory(directory, target) {
  const relative = path.relative(directory, target);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function loadUploadConfig(env = process.env) {
  const configuredMax = env.UPLOAD_MAX_BYTES === undefined
    ? DEFAULT_MAX_UPLOAD_BYTES
    : Number(env.UPLOAD_MAX_BYTES);
  if (!Number.isSafeInteger(configuredMax) || configuredMax < 1) {
    throw new Error("UPLOAD_MAX_BYTES must be a positive safe integer");
  }

  const configuredDirectory = env.UPLOAD_DIR?.trim() || "uploads";
  const uploadDir = path.isAbsolute(configuredDirectory)
    ? path.normalize(configuredDirectory)
    : path.resolve(BACKEND_NODE_DIR, configuredDirectory);
  if (isWithinDirectory(FASTAPI_UPLOAD_DIR, uploadDir)) {
    throw new Error("UPLOAD_DIR must not point into the existing FastAPI upload directory");
  }

  return Object.freeze({ uploadDir, maxUploadBytes: configuredMax });
}

module.exports = { loadUploadConfig, DEFAULT_MAX_UPLOAD_BYTES };
