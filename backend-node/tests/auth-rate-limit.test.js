const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const { createApp } = require("../src/server");
const { loadAuthConfig } = require("../src/config/auth");
const { FakePrisma } = require("./helpers/fakePrisma");

const config = loadAuthConfig({
  APP_ENV: "test",
  SESSION_COOKIE_SECURE: "false",
  SESSION_COOKIE_SAMESITE: "lax",
  CORS_ORIGINS: "http://127.0.0.1:5500",
});

async function withServer(app, callback) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

async function attempt(baseUrl, endpoint, body) {
  return fetch(`${baseUrl}/api/auth/${endpoint}`, {
    method: "POST",
    headers: { Origin: "http://127.0.0.1:5500", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("login allows normal attempts and then returns a generic per-IP limit response", async () => {
  await withServer(createApp({ prismaClient: new FakePrisma(), config }), async baseUrl => {
    for (let index = 0; index < 30; index += 1) {
      const response = await attempt(baseUrl, "login", { email: "invalid", password: "x" });
      assert.equal(response.status, 422);
    }
    const limited = await attempt(baseUrl, "login", { email: "invalid", password: "x" });
    const body = await limited.json();
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("retry-after") !== null, true);
    assert.deepEqual(body, { detail: "Too many authentication attempts. Please try again later." });
  });
});

test("registration has an independent per-IP limit and does not disclose email state", async () => {
  await withServer(createApp({ prismaClient: new FakePrisma(), config }), async baseUrl => {
    for (let index = 0; index < 10; index += 1) {
      const response = await attempt(baseUrl, "register", { email: "invalid", full_name: "X", password: "x" });
      assert.equal(response.status, 422);
    }
    const limited = await attempt(baseUrl, "register", { email: "invalid", full_name: "X", password: "x" });
    const body = await limited.json();
    assert.equal(limited.status, 429);
    assert.deepEqual(body, { detail: "Too many authentication attempts. Please try again later." });
    assert.equal(JSON.stringify(body).includes("invalid"), false);
  });
});
