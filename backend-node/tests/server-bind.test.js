const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { getListenHost, startServer } = require("../src/server");

test("development and test listeners are loopback-only while production keeps its prior default bind", () => {
  assert.equal(getListenHost("development"), "127.0.0.1");
  assert.equal(getListenHost("test"), "127.0.0.1");
  assert.equal(getListenHost("production"), undefined);
});

test("development server startup binds to loopback", async () => {
  const server = startServer({ listenPort: 0, mode: "development" });
  await once(server, "listening");
  try {
    assert.equal(server.address().address, "127.0.0.1");
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("documented frontend and VS Code Live Server startup are loopback-only", () => {
  const root = path.resolve(__dirname, "../..");
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const settings = JSON.parse(fs.readFileSync(path.join(root, ".vscode/settings.json"), "utf8"));

  assert.match(packageJson.scripts["start:frontend:dev"], /--bind 127\.0\.0\.1/);
  assert.equal(settings["liveServer.settings.host"], "127.0.0.1");
});
