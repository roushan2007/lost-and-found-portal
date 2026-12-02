const assert = require("node:assert/strict");
const { once } = require("node:events");
const { spawnSync } = require("node:child_process");
const express = require("express");
const cookieParser = require("cookie-parser");
const test = require("node:test");
const { createApp } = require("../src/server");
const { loadAuthConfig } = require("../src/config/auth");
const { createAuthMiddleware } = require("../src/middleware/auth");
const { errorHandler } = require("../src/middleware/errorHandler");
const { hashPassword, verifyPassword } = require("../src/security/password");
const { createSessionToken, tokenDigest, csrfTokenForSession } = require("../src/security/session");
const { FakePrisma } = require("./helpers/fakePrisma");

const TEST_PASSWORD = "temporary-cross-library-password-123";
const childProcessEnv = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  WINDIR: process.env.WINDIR,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
};
const pythonArgonAvailable = spawnSync("python", ["-c", "import pwdlib, argon2"], {
  encoding: "utf8",
  env: childProcessEnv,
}).status === 0;
const config = loadAuthConfig({
  APP_ENV: "test",
  SESSION_COOKIE_SECURE: "false",
  SESSION_COOKIE_SAMESITE: "lax",
  SESSION_TTL_MINUTES: "60",
  CORS_ORIGINS: "http://localhost:3000",
});

async function withServer(app, callback) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

async function register(baseUrl, options = {}) {
  return fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { Origin: "http://localhost:3000", "Content-Type": "application/json", ...options.headers },
    body: JSON.stringify(options.body || {
      email: "student@example.edu",
      full_name: "Test Student",
      password: "temporary-test-password-123",
    }),
  });
}

function cookieFrom(response) {
  const header = response.headers.get("set-cookie") || "";
  return header.match(/(?:^|,\s*)lf_session=([^;]+)/)?.[1] || null;
}

function cookieHeader(token) {
  return `lf_session=${token}`;
}

function createTestApp(prisma) {
  return createApp({ prismaClient: prisma, config });
}

test("registration validates input, creates user and session atomically, and returns no secrets", async () => {
  const prisma = new FakePrisma();
  await withServer(createTestApp(prisma), async (baseUrl) => {
    const response = await register(baseUrl);
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.deepEqual(body.user, {
      id: 1,
      email: "student@example.edu",
      full_name: "Test Student",
      role: "user",
    });
    assert.ok(body.csrf_token);
    assert.equal(JSON.stringify(body).includes("hashed_password"), false);
    assert.equal(JSON.stringify(body).includes("hashedPassword"), false);
    assert.equal(JSON.stringify(body).includes("tokenHash"), false);
    assert.equal(prisma.sessions.length, 1);
    const rawCookie = cookieFrom(response);
    assert.ok(rawCookie);
    assert.equal(prisma.sessions[0].tokenHash, tokenDigest(rawCookie));
    assert.notEqual(prisma.sessions[0].tokenHash, rawCookie);
    assert.match(response.headers.get("set-cookie"), /HttpOnly/i);
    assert.match(response.headers.get("set-cookie"), /SameSite=Lax/i);
    assert.match(response.headers.get("set-cookie"), /Path=\//i);
    assert.equal(/Secure/i.test(response.headers.get("set-cookie")), false);
  });
});

test("registration rejects invalid fields, role injection, and duplicate emails", async () => {
  const prisma = new FakePrisma();
  await withServer(createTestApp(prisma), async (baseUrl) => {
    assert.equal((await register(baseUrl, { body: { email: "bad", full_name: "X", password: "short" } })).status, 422);
    assert.equal((await register(baseUrl, { body: {
      email: "admin@example.edu", full_name: "Injected Admin", password: "temporary-test-password-123", role: "admin",
    } })).status, 422);
    assert.equal((await register(baseUrl)).status, 201);
    const duplicate = await register(baseUrl, { body: {
      email: " STUDENT@example.edu ", full_name: "Duplicate Student", password: "temporary-test-password-123",
    } });
    assert.equal(duplicate.status, 409);
    assert.equal(prisma.users.length, 1);
  });
});

test("login succeeds, wrong and unknown-account failures are generic", async () => {
  const prisma = new FakePrisma();
  await withServer(createTestApp(prisma), async (baseUrl) => {
    await register(baseUrl);
    const successful = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
      body: JSON.stringify({ email: "STUDENT@example.edu", password: "temporary-test-password-123" }),
    });
    assert.equal(successful.status, 200);
    assert.ok(cookieFrom(successful));

    for (const credentials of [
      { email: "student@example.edu", password: "incorrect-temporary-password" },
      { email: "missing@example.edu", password: "incorrect-temporary-password" },
    ]) {
      const failed = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
        body: JSON.stringify(credentials),
      });
      assert.equal(failed.status, 401);
      assert.deepEqual(await failed.json(), { detail: "Incorrect email or password" });
    }
  });
});

test("current-user rejects expired sessions and logout revokes and clears a session", async () => {
  const prisma = new FakePrisma();
  await withServer(createTestApp(prisma), async (baseUrl) => {
    assert.equal((await fetch(`${baseUrl}/api/auth/me`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/auth/logout`, { method: "POST" })).status, 401);
    const created = await register(baseUrl);
    const cookie = cookieFrom(created);
    const csrf = (await created.json()).csrf_token;

    const current = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookieHeader(cookie) } });
    assert.equal(current.status, 200);
    assert.equal((await current.json()).user.role, "user");

    const logout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: {
        Cookie: cookieHeader(cookie),
        Origin: "http://localhost:3000",
        "X-CSRF-Token": csrf,
      },
    });
    assert.equal(logout.status, 204);
    assert.match(logout.headers.get("set-cookie"), /Max-Age=0|Expires=Thu, 01 Jan 1970/i);
    assert.ok(prisma.sessions[0].revokedAt instanceof Date);
    assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookieHeader(cookie) } })).status, 401);

    const second = await register(baseUrl, { body: {
      email: "second@example.edu", full_name: "Second Student", password: "temporary-test-password-456",
    } });
    const secondCookie = cookieFrom(second);
    prisma.sessions[1].expiresAt = new Date(Date.now() - 1000);
    assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookieHeader(secondCookie) } })).status, 401);
  });
});

test("CSRF and untrusted origins are rejected; trusted CORS is credentialed", async () => {
  const prisma = new FakePrisma();
  await withServer(createTestApp(prisma), async (baseUrl) => {
    const created = await register(baseUrl);
    const cookie = cookieFrom(created);
    const badOrigin = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: cookieHeader(cookie), Origin: "https://attacker.invalid", "X-CSRF-Token": "wrong" },
    });
    assert.equal(badOrigin.status, 403);

    const noCsrf = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: cookieHeader(cookie), Origin: "http://localhost:3000" },
    });
    assert.equal(noCsrf.status, 403);

    const preflight = await fetch(`${baseUrl}/api/auth/login`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,x-csrf-token",
      },
    });
    assert.equal(preflight.headers.get("access-control-allow-origin"), "http://localhost:3000");
    assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
  });
});

test("admin middleware trusts only the database role", async () => {
  const prisma = new FakePrisma();
  const user = await prisma.user.create({ data: {
    email: "ordinary@example.edu", fullName: "Ordinary User", hashedPassword: "unused", role: "user",
  } });
  const admin = await prisma.user.create({ data: {
    email: "admin@example.edu", fullName: "Test Admin", hashedPassword: "unused", role: "admin",
  } });
  const userToken = createSessionToken();
  const adminToken = createSessionToken();
  await prisma.userSession.create({ data: {
    userId: user.id, tokenHash: tokenDigest(userToken), createdAt: new Date(), expiresAt: new Date(Date.now() + 60000),
  } });
  await prisma.userSession.create({ data: {
    userId: admin.id, tokenHash: tokenDigest(adminToken), createdAt: new Date(), expiresAt: new Date(Date.now() + 60000),
  } });

  const app = express();
  app.use(cookieParser());
  const middleware = createAuthMiddleware({ prisma, config });
  app.get("/admin", middleware.authenticate, middleware.requireAdmin, (req, res) => res.json({ ok: true }));
  app.use(errorHandler);
  await withServer(app, async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/admin`, { headers: { Cookie: cookieHeader(userToken) } });
    assert.equal(denied.status, 403);
    const allowed = await fetch(`${baseUrl}/admin`, { headers: { Cookie: cookieHeader(adminToken) } });
    assert.equal(allowed.status, 200);
  });
});

test("authentication rejects null and unsupported database roles", async () => {
  const prisma = new FakePrisma();
  const invalidUsers = [];
  for (const [email, role] of [["null-role@example.edu", null], ["unknown-role@example.edu", "manager"]]) {
    const user = await prisma.user.create({ data: {
      email,
      fullName: "Invalid Role",
      hashedPassword: "unused",
      role,
    } });
    const token = createSessionToken();
    await prisma.userSession.create({ data: {
      userId: user.id,
      tokenHash: tokenDigest(token),
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60000),
    } });
    invalidUsers.push(token);
  }
  await withServer(createTestApp(prisma), async (baseUrl) => {
    for (const token of invalidUsers) {
      const response = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookieHeader(token) } });
      assert.equal(response.status, 401);
    }
  });
});

test("production cookie config requires Secure and the __Host- prefix", () => {
  assert.throws(() => loadAuthConfig({ APP_ENV: "production" }), /SESSION_COOKIE_SECURE/);
  assert.throws(() => loadAuthConfig({ APP_ENV: "production", SESSION_COOKIE_SECURE: "true" }), /CORS_ORIGINS/);
  assert.throws(() => loadAuthConfig({
    APP_ENV: "development",
    SESSION_COOKIE_SECURE: "false",
    SESSION_COOKIE_NAME: "__Host-lf_session",
  }), /__Host-/);
  const production = loadAuthConfig({
    APP_ENV: "production",
    SESSION_COOKIE_SECURE: "true",
    CORS_ORIGINS: "https://portal.example.edu",
  });
  assert.equal(production.cookieName, "__Host-lf_session");
  assert.equal(production.cookieSecure, true);
  assert.equal(production.cookiePath, "/");
});

test("production registration emits a Secure __Host- cookie", async () => {
  const prisma = new FakePrisma();
  const production = loadAuthConfig({
    APP_ENV: "production",
    SESSION_COOKIE_SECURE: "true",
    SESSION_COOKIE_SAMESITE: "lax",
    CORS_ORIGINS: "https://portal.example.edu",
  });
  const app = createApp({ prismaClient: prisma, config: production });
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { Origin: "https://portal.example.edu", "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "secure@example.edu",
        full_name: "Secure Student",
        password: "temporary-secure-password-123",
      }),
    });
    assert.equal(response.status, 201);
    const cookie = response.headers.get("set-cookie");
    assert.match(cookie, /^__Host-lf_session=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    assert.match(cookie, /Path=\//i);
    assert.doesNotMatch(cookie, /Domain=/i);
  });
});

test("Argon2id hashes verify, reject incorrect passwords, and malformed hashes fail safely", async () => {
  const encoded = await hashPassword(TEST_PASSWORD);
  assert.match(encoded, /^\$argon2id\$/);
  assert.equal(await verifyPassword(TEST_PASSWORD, encoded), true);
  assert.equal(await verifyPassword("wrong-temporary-password", encoded), false);
  assert.equal(await verifyPassword(TEST_PASSWORD, "not-an-argon2-hash"), false);
});

test("Python pwdlib-generated hash verifies in Node", { skip: !pythonArgonAvailable && "Python pwdlib/argon2 dependencies are unavailable" }, async () => {
  const generated = spawnSync("python", ["-c", "from pwdlib import PasswordHash; print(PasswordHash.recommended().hash('temporary-cross-library-password-123'))"], { encoding: "utf8" });
  assert.equal(generated.status, 0);
  const pythonHash = generated.stdout.trim();
  assert.equal(await verifyPassword(TEST_PASSWORD, pythonHash), true);
});

test("Node-generated hash verifies in Python pwdlib", { skip: !pythonArgonAvailable && "Python pwdlib/argon2 dependencies are unavailable" }, async () => {
  const nodeHash = await hashPassword(TEST_PASSWORD);
  const verified = spawnSync("python", ["-c", "import os; from pwdlib import PasswordHash; print('OK' if PasswordHash.recommended().verify(os.environ['TEST_PASSWORD'], os.environ['TEST_HASH']) else 'NO')"], {
    encoding: "utf8",
    env: { ...childProcessEnv, TEST_PASSWORD, TEST_HASH: nodeHash },
  });
  assert.equal(verified.status, 0);
  assert.equal(verified.stdout.trim(), "OK");
});
