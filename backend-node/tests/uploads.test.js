const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const test = require("node:test");
const { createApp } = require("../src/server");
const { loadAuthConfig } = require("../src/config/auth");
const { loadUploadConfig, DEFAULT_MAX_UPLOAD_BYTES } = require("../src/config/uploads");
const { csrfTokenForSession } = require("../src/security/session");
const { FakeItemsPrisma } = require("./helpers/fakeItemsPrisma");

const authConfig = loadAuthConfig({
  APP_ENV: "test",
  SESSION_COOKIE_SECURE: "false",
  SESSION_COOKIE_SAMESITE: "lax",
  SESSION_TTL_MINUTES: "60",
  CORS_ORIGINS: "http://localhost:3000",
});
const token = "temporary-upload-session-token";
const user = { id: 7, email: "upload-user@example.edu", fullName: "Upload User", role: "user" };
const boundary = "lost-found-test-boundary-2099";

const signatures = {
  jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]),
  png: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]),
  webp: Buffer.from("52494646100000005745425056503820", "hex"),
  gif: Buffer.from("GIF89a01000100800000", "ascii"),
};

function makeMultipart(filename, bytes, mime = "application/octet-stream") {
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  return Buffer.concat([header, bytes, footer]);
}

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

async function withUploadApp(callback, { maxBytes = DEFAULT_MAX_UPLOAD_BYTES, idFactory } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "lost-found-upload-test-"));
  const prisma = new FakeItemsPrisma();
  prisma.addSession(token, user);
  const uploadConfig = loadUploadConfig({ UPLOAD_DIR: directory, UPLOAD_MAX_BYTES: String(maxBytes) });
  const app = createApp({ prismaClient: prisma, config: authConfig, uploadConfig, uploadIdFactory: idFactory });
  try {
    await withServer(app, (base) => callback({ base, directory }));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

function uploadRequest(base, { filename = "campus-image.png", bytes = signatures.png, userToken = true, csrf = "valid", mime } = {}) {
  const headers = {
    "Content-Type": `multipart/form-data; boundary=${boundary}`,
  };
  if (userToken) headers.Cookie = `${authConfig.cookieName}=${token}`;
  if (userToken) headers.Origin = "http://localhost:3000";
  if (csrf === "valid") headers["X-CSRF-Token"] = csrfTokenForSession(token);
  if (csrf === "invalid") headers["X-CSRF-Token"] = "invalid-temporary-csrf-token";
  const body = makeMultipart(filename, bytes, mime);
  return fetch(`${base}/api/items/upload`, { method: "POST", headers, body });
}

test("accepts each allowed image signature and returns the compatible response shape", async () => {
  const ids = ["00000000000000000000000000000001", "00000000000000000000000000000002", "00000000000000000000000000000003", "00000000000000000000000000000004", "00000000000000000000000000000005"];
  const idFactory = () => ids.shift();
  await withUploadApp(async ({ base, directory }) => {
    const samples = [
      ["photo.jpg", signatures.jpeg],
      ["photo.jpeg", signatures.jpeg],
      ["photo.png", signatures.png],
      ["photo.webp", signatures.webp],
      ["photo.gif", signatures.gif],
    ];
    for (const [filename, bytes] of samples) {
      const response = await uploadRequest(base, { filename, bytes });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.deepEqual(Object.keys(result).sort(), ["filename", "url"]);
      assert.match(result.filename, /^[a-f0-9]{32}\.(jpg|jpeg|png|webp|gif)$/);
      assert.equal(result.url, `/uploads/${result.filename}`);
      assert.deepEqual(await fs.readFile(path.join(directory, result.filename)), bytes);
    }
  }, { idFactory });
});

test("rejects unsupported extensions and image content that does not match the extension", async () => {
  await withUploadApp(async ({ base, directory }) => {
    const unsupported = await uploadRequest(base, { filename: "payload.svg", bytes: signatures.png });
    assert.equal(unsupported.status, 400);
    const invalid = await uploadRequest(base, { filename: "fake.png", bytes: Buffer.from("<script>not an image</script>"), mime: "image/png" });
    assert.equal(invalid.status, 400);
    const mismatch = await uploadRequest(base, { filename: "wrong.jpg", bytes: signatures.png });
    assert.equal(mismatch.status, 400);
    assert.deepEqual(await fs.readdir(directory), []);
  });
});

test("enforces configured maximum file size and does not retain oversized uploads", async () => {
  await withUploadApp(async ({ base, directory }) => {
    const response = await uploadRequest(base, { bytes: Buffer.concat([signatures.png, Buffer.alloc(128)]) });
    assert.equal(response.status, 413);
    assert.doesNotMatch((await response.text()), /[A-Z]:\\|\/tmp\\/i);
    assert.deepEqual(await fs.readdir(directory), []);
  }, { maxBytes: 32 });
});

test("requires authentication and CSRF protection", async () => {
  await withUploadApp(async ({ base, directory }) => {
    const missingAuth = await uploadRequest(base, { userToken: false, csrf: "none" });
    assert.equal(missingAuth.status, 401);
    const missingCsrf = await uploadRequest(base, { csrf: "none" });
    assert.equal(missingCsrf.status, 403);
    const invalidCsrf = await uploadRequest(base, { csrf: "invalid" });
    assert.equal(invalidCsrf.status, 403);
    assert.deepEqual(await fs.readdir(directory), []);
  });
});

test("rejects path traversal names and uses safe generated names", async () => {
  await withUploadApp(async ({ base, directory }) => {
    const response = await uploadRequest(base, { filename: "../../outside.png" });
    assert.equal(response.status, 400);
    assert.deepEqual(await fs.readdir(directory), []);
  }, { idFactory: () => "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" });
});

test("resolves generated filename collisions without overwriting existing files", async () => {
  const values = ["bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "cccccccc-cccc-cccc-cccc-cccccccccccc"];
  await withUploadApp(async ({ base, directory }) => {
    const original = Buffer.from("existing-safe-file");
    await fs.writeFile(path.join(directory, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png"), original, { flag: "wx" });
    const response = await uploadRequest(base);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.filename, "cccccccccccccccccccccccccccccccc.png");
    assert.deepEqual(await fs.readFile(path.join(directory, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png")), original);
    assert.deepEqual(await fs.readFile(path.join(directory, result.filename)), signatures.png);
  }, { idFactory: () => values.shift() });
});

test("serves uploaded files through the compatible static /uploads URL", async () => {
  const idFactory = () => "dddddddd-dddd-dddd-dddd-dddddddddddd";
  await withUploadApp(async ({ base }) => {
    const uploaded = await uploadRequest(base, { filename: "photo.png" });
    const { url } = await uploaded.json();
    const response = await fetch(`${base}${url}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /image\/png/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("content-disposition"), "inline");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), signatures.png);
  }, { idFactory });
});

test("upload configuration rejects invalid size values and resolves paths independently of cwd", () => {
  assert.throws(() => loadUploadConfig({ UPLOAD_MAX_BYTES: "0" }), /positive safe integer/);
  const config = loadUploadConfig({ UPLOAD_DIR: "private-images", UPLOAD_MAX_BYTES: "1024" });
  assert.equal(config.uploadDir, path.resolve(__dirname, "../../backend-node/private-images"));
  assert.equal(config.maxUploadBytes, 1024);
  assert.throws(() => loadUploadConfig({ UPLOAD_DIR: "../backend/uploads" }), /existing FastAPI upload directory/);
});
