const crypto = require("node:crypto");
const argon2 = require("argon2");

const ARGON2_OPTIONS = Object.freeze({ type: argon2.argon2id });
// Match the Python implementation's one-time dummy-hash work for unknown users.
const DUMMY_HASH = argon2.hash(crypto.randomBytes(32), ARGON2_OPTIONS);

async function hashPassword(password) {
  return argon2.hash(password, ARGON2_OPTIONS);
}

async function verifyPassword(password, encodedHash) {
  if (typeof password !== "string" || typeof encodedHash !== "string") return false;
  try {
    return await argon2.verify(encodedHash, password);
  } catch {
    return false;
  }
}

async function verifyUnknownUserPassword(password) {
  const dummyHash = await DUMMY_HASH;
  return verifyPassword(password, dummyHash);
}

module.exports = { hashPassword, verifyPassword, verifyUnknownUserPassword };
