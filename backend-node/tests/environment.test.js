const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { loadEnvironment } = require("../src/config/environment");

function temporaryProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lost-found-env-"));
  const development = [
    "APP_ENV=development",
    "DATABASE_URL=postgresql://dev:sample@dev-pooler.example.test/db?sslmode=require",
    "DATABASE_URL_UNPOOLED=postgresql://dev:sample@dev.example.test/db?sslmode=require",
    "MATCHING_SERVICE_URL=http://127.0.0.1:8100",
    "MATCHING_SERVICE_TOKEN=development-placeholder-token-with-32-plus-characters",
  ].join("\n");
  const production = [
    "APP_ENV=production",
    "DATABASE_URL=postgresql://prod:sample@prod-pooler.example.test/db?sslmode=require",
    "DATABASE_URL_UNPOOLED=postgresql://prod:sample@prod.example.test/db?sslmode=require",
  ].join("\n");
  fs.writeFileSync(path.join(root, ".env.development.local"), development);
  fs.writeFileSync(path.join(root, ".env.local"), production);
  return { root, production };
}

test("environment selection requires an explicit supported NODE_ENV", () => {
  assert.throws(() => loadEnvironment({ env: {}, projectRoot: os.tmpdir() }), /explicitly set/);
  assert.throws(() => loadEnvironment({ env: { NODE_ENV: "staging" }, projectRoot: os.tmpdir() }), /explicitly set/);
});

test("development selects its file and overrides inherited database URLs", (t) => {
  const project = temporaryProject();
  t.after(() => fs.rmSync(project.root, { recursive: true, force: true }));
  const env = {
    NODE_ENV: "development",
    DATABASE_URL: "postgresql://inherited:sample@prod-pooler.example.test/db",
    DATABASE_URL_UNPOOLED: "postgresql://inherited:sample@prod.example.test/db",
    MATCHING_SERVICE_URL: "https://untrusted.example.test",
    MATCHING_SERVICE_TOKEN: "inherited-untrusted-token-with-at-least-32-characters",
  };
  const selected = loadEnvironment({ env, projectRoot: project.root });
  assert.equal(path.basename(selected.filePath), ".env.development.local");
  assert.match(env.DATABASE_URL, /dev-pooler/);
  assert.match(env.DATABASE_URL_UNPOOLED, /dev\.example/);
  assert.equal(env.MATCHING_SERVICE_URL, "http://127.0.0.1:8100");
  assert.match(env.MATCHING_SERVICE_TOKEN, /^development-placeholder/);
  assert.equal(env.APP_ENV, "development");
});

test("production is selected only when explicitly requested", (t) => {
  const project = temporaryProject();
  t.after(() => fs.rmSync(project.root, { recursive: true, force: true }));
  const env = { NODE_ENV: "production" };
  const selected = loadEnvironment({ env, projectRoot: project.root });
  assert.equal(path.basename(selected.filePath), ".env.local");
  assert.match(env.DATABASE_URL, /prod-pooler/);
  assert.match(env.DATABASE_URL_UNPOOLED, /prod\.example/);
  assert.equal(env.APP_ENV, "production");
});

test("development cannot point at the production endpoint", (t) => {
  const project = temporaryProject();
  t.after(() => fs.rmSync(project.root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(project.root, ".env.development.local"), [
    project.production,
    "MATCHING_SERVICE_URL=http://127.0.0.1:8100",
    "MATCHING_SERVICE_TOKEN=development-placeholder-token-with-32-plus-characters",
  ].join("\n"));
  assert.throws(() => loadEnvironment({ env: { NODE_ENV: "development" }, projectRoot: project.root }), /separate from production/);
});

test("test mode clears inherited database URLs and never loads a live environment file", () => {
  const env = { NODE_ENV: "test", DATABASE_URL: "inherited", DATABASE_URL_UNPOOLED: "inherited" };
  const selected = loadEnvironment({ env, projectRoot: os.tmpdir() });
  assert.equal(selected.filePath, null);
  assert.equal(env.DATABASE_URL, undefined);
  assert.equal(env.DATABASE_URL_UNPOOLED, undefined);
  assert.equal(env.MATCHING_SERVICE_URL, undefined);
  assert.equal(env.MATCHING_SERVICE_TOKEN, undefined);
});

test("missing selected files and malformed database URL pairs fail without exposing values", (t) => {
  const project = temporaryProject();
  t.after(() => fs.rmSync(project.root, { recursive: true, force: true }));
  fs.rmSync(path.join(project.root, ".env.development.local"));
  assert.throws(() => loadEnvironment({ env: { NODE_ENV: "development" }, projectRoot: project.root }), /\.env\.development\.local is missing/);
  fs.writeFileSync(path.join(project.root, ".env.development.local"), "DATABASE_URL=not-a-url\nDATABASE_URL_UNPOOLED=also-not-a-url");
  assert.throws(() => loadEnvironment({ env: { NODE_ENV: "development" }, projectRoot: project.root }), /valid pooled DATABASE_URL/);
});
