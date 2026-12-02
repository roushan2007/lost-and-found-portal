const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const { createApp } = require("../src/server");
const { loadAuthConfig } = require("../src/config/auth");
const { loadMatchingConfig } = require("../src/config/matching");
const { csrfTokenForSession } = require("../src/security/session");
const { FakeMatchingPrisma } = require("./helpers/fakeMatchingPrisma");

const authConfig = loadAuthConfig({
  APP_ENV: "test",
  SESSION_COOKIE_SECURE: "false",
  SESSION_COOKIE_SAMESITE: "lax",
  SESSION_TTL_MINUTES: "60",
  CORS_ORIGINS: "http://localhost:3000",
});
const matchingConfig = {
  serviceUrl: "http://matching.internal:8100",
  serviceToken: "temporary-private-matching-service-token-123",
  minScore: 50,
  timeoutMs: 1000,
};
const ownerToken = "temporary-match-owner-session";
const adminToken = "temporary-match-admin-session";
const owner = { id: 31, email: "owner@example.edu", fullName: "Match Owner", role: "user" };
const admin = { id: 32, email: "admin@example.edu", fullName: "Match Admin", role: "admin" };

function item(id, status, overrides = {}) {
  return {
    id,
    title: `Item ${id}`,
    description: `Description for item ${id}`,
    category: "Books",
    status,
    location: "Campus Library",
    isApproved: true,
    userId: owner.id,
    contactInfo: "private@example.edu",
    ...overrides,
  };
}

function detail(lost, found, finalScore = 75) {
  return {
    lost_item_id: lost.id,
    found_item_id: found.id,
    lost_item_title: lost.title,
    found_item_title: found.title,
    lost_item_category: lost.category,
    found_item_category: found.category,
    lost_item_location: lost.location,
    found_item_location: found.location,
    semantic_similarity: 0.7,
    category_match: true,
    location_similarity: 0.25,
    final_score: finalScore,
  };
}

async function withServer({ items = [], fetchImpl, matchResponse, userSession = null }, callback) {
  const prisma = new FakeMatchingPrisma(items);
  if (userSession === "owner" || userSession === "both") prisma.addSession(ownerToken, owner);
  if (userSession === "admin" || userSession === "both") prisma.addSession(adminToken, admin);
  const fetchCalls = [];
  const matchingFetch = fetchImpl || (async (url, options) => {
    fetchCalls.push({ url, options, body: JSON.parse(options.body) });
    return { ok: true, status: 200, json: async () => matchResponse || { matches_count: 0, matches: [] } };
  });
  const app = createApp({ prismaClient: prisma, config: authConfig, matchingConfig, matchingFetch });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await callback({ base: `http://127.0.0.1:${server.address().port}`, prisma, fetchCalls });
  } finally {
    server.close();
    await once(server, "close");
  }
}

function sessionHeaders(role, method = "GET") {
  const token = role === "admin" ? adminToken : ownerToken;
  const headers = { Cookie: `${authConfig.cookieName}=${token}` };
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers.Origin = "http://localhost:3000";
    headers["X-CSRF-Token"] = csrfTokenForSession(token);
  }
  return headers;
}

test("global matching sends only approved opposite-status candidates and preserves its response contract", async () => {
  const lost = item(1, "lost");
  const found = item(3, "found");
  const rows = [lost, item(2, "lost", { isApproved: false }), found, item(4, "found", { isApproved: false })];
  const responseMatch = detail(lost, found, 82.5);
  await withServer({ items: rows, matchResponse: { matches_count: 1, matches: [responseMatch] } }, async ({ base, fetchCalls }) => {
    const response = await fetch(`${base}/api/matches/?limit=25`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      total_pairs_evaluated: 1,
      matches_count: 1,
      matches: [responseMatch],
    });
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, "http://matching.internal:8100/internal/matches/global");
    assert.equal(fetchCalls[0].options.headers.Authorization, `Bearer ${matchingConfig.serviceToken}`);
    assert.equal(fetchCalls[0].body.min_score, 50);
    assert.equal(fetchCalls[0].body.limit, 25);
    assert.deepEqual(fetchCalls[0].body.lost_items.map((row) => row.id), [1]);
    assert.deepEqual(fetchCalls[0].body.found_items.map((row) => row.id), [3]);
    assert.equal(JSON.stringify(fetchCalls[0].body).includes("contactInfo"), false);
    assert.equal(JSON.stringify(fetchCalls[0].body).includes("private@example.edu"), false);
  });
});

test("single-item matching restricts candidates to approved items of the opposite status", async () => {
  const target = item(1, "lost");
  const found = item(2, "found");
  const lostOther = item(3, "lost");
  const unapprovedFound = item(4, "found", { isApproved: false });
  const responseMatch = detail(target, found);
  await withServer({
    items: [target, found, lostOther, unapprovedFound],
    matchResponse: { matches_count: 1, matches: [responseMatch] },
  }, async ({ base, fetchCalls }) => {
    const response = await fetch(`${base}/api/matches/1?min_score=42.5&limit=7`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.target_item_id, 1);
    assert.equal(body.target_item_status, "lost");
    assert.deepEqual(body.matches, [responseMatch]);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url.endsWith("/internal/matches/item"), true);
    assert.equal(fetchCalls[0].body.min_score, 42.5);
    assert.equal(fetchCalls[0].body.limit, 7);
    assert.deepEqual(fetchCalls[0].body.candidate_items.map((candidate) => candidate.id), [2]);
    assert.equal(Object.hasOwn(fetchCalls[0].body.target_item, "contact_info"), false);
  });
});

test("unapproved target details require owner or admin visibility; same-status and empty cases avoid Python calls", async () => {
  const hidden = item(1, "lost", { isApproved: false });
  const noCandidates = item(2, "resolved", { userId: 999 });
  await withServer({ items: [hidden, item(3, "lost"), noCandidates], userSession: "both" }, async ({ base, fetchCalls }) => {
    assert.equal((await fetch(`${base}/api/matches/1`)).status, 404);
    const ownerResponse = await fetch(`${base}/api/matches/1`, { headers: sessionHeaders("owner") });
    assert.equal(ownerResponse.status, 200);
    assert.equal((await ownerResponse.json()).matches_count, 0);
    assert.equal(fetchCalls.length, 0);

    const adminResponse = await fetch(`${base}/api/matches/1`, { headers: sessionHeaders("admin") });
    assert.equal(adminResponse.status, 200);
    assert.equal(fetchCalls.length, 0);

    const noCandidateResponse = await fetch(`${base}/api/matches/2`);
    assert.equal(noCandidateResponse.status, 200);
    assert.deepEqual((await noCandidateResponse.json()).matches, []);
    const global = await fetch(`${base}/api/matches/`);
    assert.equal(global.status, 200);
    assert.deepEqual(await global.json(), { total_pairs_evaluated: 0, matches_count: 0, matches: [] });
    assert.equal(fetchCalls.length, 0);
  });
});

test("non-lost/found targets return the compatible empty response", async () => {
  await withServer({ items: [item(1, "resolved")] }, async ({ base, fetchCalls }) => {
    const response = await fetch(`${base}/api/matches/1`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      target_item_id: 1,
      target_item_title: "Item 1",
      target_item_status: "resolved",
      matches_count: 0,
      matches: [],
    });
    assert.equal(fetchCalls.length, 0);
  });
});

test("invalid Python response shape or IDs are rejected without returning partial data", async () => {
  const lost = item(1, "lost");
  const found = item(2, "found");
  for (const matchResponse of [
    { matches_count: 1, matches: [{ lost_item_id: 1 }] },
    { matches_count: 1, matches: [detail(item(9, "lost"), found)] },
    { matches_count: 1, matches: [detail(lost, found, 140)] },
  ]) {
    await withServer({ items: [lost, found], matchResponse }, async ({ base }) => {
      const response = await fetch(`${base}/api/matches/`);
      assert.equal(response.status, 502);
      assert.deepEqual(await response.json(), { detail: "Internal server error" });
    });
  }
});

test("Python service failures return generic errors without exposing internal details", async () => {
  await withServer({
    items: [item(1, "lost"), item(2, "found")],
    fetchImpl: async () => { throw new Error("private internal endpoint secret stack"); },
  }, async ({ base }) => {
    const response = await fetch(`${base}/api/matches/`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { detail: "Internal server error" });
  });
});

test("matching query limits and scores retain FastAPI-compatible validation responses", async () => {
  await withServer({ items: [item(1, "lost"), item(2, "found")] }, async ({ base, fetchCalls }) => {
    assert.equal((await fetch(`${base}/api/matches/?limit=0`)).status, 422);
    assert.equal((await fetch(`${base}/api/matches/?min_score=101`)).status, 422);
    assert.equal((await fetch(`${base}/api/matches/not-an-id`)).status, 422);
    assert.equal(fetchCalls.length, 0);
  });
});

test("matching configuration validates score, timeout, and transport security", () => {
  assert.equal(loadMatchingConfig({
    MATCHING_SERVICE_URL: "http://127.0.0.1:8100/",
    MATCHING_SERVICE_TOKEN: matchingConfig.serviceToken,
    MATCH_MIN_SCORE: "62.5",
    MATCHING_SERVICE_TIMEOUT_MS: "2000",
  }).serviceUrl, "http://127.0.0.1:8100");
  assert.equal(loadMatchingConfig({
    MATCHING_SERVICE_URL: "https://matching.example.internal",
    MATCHING_SERVICE_TOKEN: matchingConfig.serviceToken,
  }).minScore, 50);
  assert.throws(() => loadMatchingConfig({ MATCH_MIN_SCORE: "101" }), /between 0 and 100/);
  assert.throws(() => loadMatchingConfig({ MATCHING_SERVICE_URL: "http://matching.internal:8100" }), /must use HTTPS/);
});
