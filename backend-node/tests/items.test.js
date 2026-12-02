const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const { createApp } = require("../src/server");
const { loadAuthConfig } = require("../src/config/auth");
const { csrfTokenForSession } = require("../src/security/session");
const { FakeItemsPrisma } = require("./helpers/fakeItemsPrisma");

const config = loadAuthConfig({
  APP_ENV: "test",
  SESSION_COOKIE_SECURE: "false",
  SESSION_COOKIE_SAMESITE: "lax",
  SESSION_TTL_MINUTES: "60",
  CORS_ORIGINS: "http://localhost:3000",
});
const tokens = {
  owner: "temporary-owner-session-token",
  other: "temporary-other-session-token",
  admin: "temporary-admin-session-token",
};
const users = {
  owner: { id: 10, email: "owner@example.edu", fullName: "Test Owner", role: "user" },
  other: { id: 11, email: "other@example.edu", fullName: "Test Other", role: "user" },
  admin: { id: 12, email: "admin@example.edu", fullName: "Test Admin", role: "admin" },
};

function item(id, overrides = {}) {
  return {
    id,
    title: `Campus item ${id}`,
    description: "A detailed description of this campus object.",
    category: "Electronics",
    status: "lost",
    location: "Library second floor",
    dateEvent: "2026-01-05",
    imageUrl: null,
    contactInfo: `owner${id}@example.edu`,
    userId: users.owner.id,
    isApproved: true,
    createdAt: new Date(2026, 0, id),
    updatedAt: new Date(2026, 0, id),
    claimsCount: id % 3,
    ...overrides,
  };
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

function makePrisma(items = []) {
  const prisma = new FakeItemsPrisma(items);
  for (const [name, user] of Object.entries(users)) prisma.addSession(tokens[name], user);
  return prisma;
}

function authHeaders(name, method = "GET") {
  const headers = { Cookie: `${config.cookieName}=${tokens[name]}` };
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers.Origin = "http://localhost:3000";
    headers["X-CSRF-Token"] = csrfTokenForSession(tokens[name]);
  }
  return headers;
}

async function jsonRequest(url, { method = "GET", user, body, csrf = true } = {}) {
  const headers = {};
  if (user) Object.assign(headers, authHeaders(user, method));
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (user && csrf && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers["X-CSRF-Token"] = csrfTokenForSession(tokens[user]);
  }
  if (user && !csrf && !["GET", "HEAD", "OPTIONS"].includes(method)) delete headers["X-CSRF-Token"];
  return fetch(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

function appFor(prisma) {
  return createApp({ prismaClient: prisma, config });
}

test("public listing filters to approved records, sorts newest first, paginates and redacts private fields", async () => {
  const prisma = makePrisma([
    item(1),
    item(2, { status: "found", category: "Books", location: "Science Building", isApproved: false }),
    item(3, { status: "found", category: "Books", location: "Science Building" }),
  ]);
  await withServer(appFor(prisma), async (base) => {
    const response = await fetch(`${base}/api/items/`);
    assert.equal(response.status, 200);
    const rows = await response.json();
    assert.deepEqual(rows.map((row) => row.id), [3, 1]);
    assert.equal(rows[0].contact_info, null);
    assert.equal(rows[0].user_id, null);
    assert.equal(rows[0].claims_count, 0);
    assert.ok(Object.hasOwn(rows[0], "date_event"));
    assert.ok(Object.hasOwn(rows[0], "created_at"));

    const page = await (await fetch(`${base}/api/items/?limit=1&offset=1`)).json();
    assert.deepEqual(page.map((row) => row.id), [1]);
  });
});

test("public listing supports comma-separated status, exact category, partial location and text search", async () => {
  const prisma = makePrisma([
    item(1, { title: "Blue notebook", description: "Chemistry notes", category: "Books", status: "lost", location: "North Library" }),
    item(2, { title: "Blue notebook", description: "Found item", category: "Books", status: "found", location: "North Library desk" }),
    item(3, { title: "Blue notebook", category: "Other", status: "found", location: "North Library" }),
    item(4, { title: "Blue notebook", category: "Books", status: "resolved", location: "North Library" }),
  ]);
  await withServer(appFor(prisma), async (base) => {
    const rows = await (await fetch(`${base}/api/items/?status=lost%2Cfound&category=Books&location=library&search=chemistry`)).json();
    assert.deepEqual(rows.map((row) => row.id), [1]);
    const found = await (await fetch(`${base}/api/items/?status=found&category=Books`)).json();
    assert.deepEqual(found.map((row) => row.id), [2]);
  });
});

test("public item details redact private fields and hide unapproved items from non-owners", async () => {
  const prisma = makePrisma([
    item(1),
    item(2, { isApproved: false }),
  ]);
  await withServer(appFor(prisma), async (base) => {
    const publicDetail = await (await fetch(`${base}/api/items/1`)).json();
    assert.equal(publicDetail.contact_info, null);
    assert.equal(publicDetail.user_id, null);

    assert.equal((await fetch(`${base}/api/items/2`)).status, 404);
    assert.equal((await jsonRequest(`${base}/api/items/2`, { user: "other" })).status, 404);

    const ownerResponse = await jsonRequest(`${base}/api/items/2`, { user: "owner" });
    assert.equal(ownerResponse.status, 200);
    const ownerDetail = await ownerResponse.json();
    assert.equal(ownerDetail.contact_info, "owner2@example.edu");
    assert.equal(ownerDetail.user_id, users.owner.id);

    const adminResponse = await jsonRequest(`${base}/api/items/2`, { user: "admin" });
    assert.equal(adminResponse.status, 200);
    assert.equal((await adminResponse.json()).is_approved, false);
  });
});

test("mine requires authentication and returns only the user's reports with private fields", async () => {
  const prisma = makePrisma([
    item(1),
    item(2, { userId: users.other.id, contactInfo: "other@example.edu" }),
  ]);
  await withServer(appFor(prisma), async (base) => {
    assert.equal((await fetch(`${base}/api/items/mine`)).status, 401);
    const response = await jsonRequest(`${base}/api/items/mine`, { user: "owner" });
    assert.equal(response.status, 200);
    const rows = await response.json();
    assert.deepEqual(rows.map((row) => row.id), [1]);
    assert.equal(rows[0].contact_info, "owner1@example.edu");
    assert.equal(rows[0].user_id, users.owner.id);
  });
});

test("item-specific claim details remain admin-only", async () => {
  const prisma = makePrisma([item(1)]);
  prisma.claims.push({
    id: 8,
    itemId: 1,
    userId: users.other.id,
    claimantName: "Private Claimant",
    claimantContact: "private@example.edu",
    proofDescription: "A private identifying detail",
    status: "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await withServer(appFor(prisma), async (base) => {
    assert.equal((await fetch(`${base}/api/items/1/claims`)).status, 401);
    assert.equal((await jsonRequest(`${base}/api/items/1/claims`, { user: "owner" })).status, 403);
    const response = await jsonRequest(`${base}/api/items/1/claims`, { user: "admin" });
    assert.equal(response.status, 200);
    const [claim] = await response.json();
    assert.equal(claim.claimant_contact, "private@example.edu");
    assert.equal(claim.proof_description, "A private identifying detail");
  });
});

test("item reporting requires authentication and CSRF, assigns ownership from session and rejects injected fields", async () => {
  const prisma = makePrisma();
  await withServer(appFor(prisma), async (base) => {
    const payload = {
      title: "  Lost wallet  ",
      description: "  Brown leather wallet with a campus card.  ",
      category: "Accessories",
      status: "lost",
      location: "  Main hall  ",
      contact_info: "owner@example.edu",
      image_url: null,
    };
    assert.equal((await jsonRequest(`${base}/api/items/`, { method: "POST", body: payload })).status, 401);
    assert.equal((await jsonRequest(`${base}/api/items/`, { method: "POST", user: "owner", body: payload, csrf: false })).status, 403);

    const injected = await jsonRequest(`${base}/api/items/`, {
      method: "POST", user: "owner", body: { ...payload, user_id: users.admin.id },
    });
    assert.equal(injected.status, 422);

    const response = await jsonRequest(`${base}/api/items/`, { method: "POST", user: "owner", body: payload });
    assert.equal(response.status, 201);
    const created = await response.json();
    assert.equal(created.title, "Lost wallet");
    assert.equal(created.description, "Brown leather wallet with a campus card.");
    assert.equal(created.user_id, users.owner.id);
    assert.equal(created.contact_info, "owner@example.edu");
    assert.equal(created.is_approved, true);

    const badStatus = await jsonRequest(`${base}/api/items/`, {
      method: "POST", user: "owner", body: { ...payload, status: "claimed" },
    });
    assert.equal(badStatus.status, 422);
  });
});

test("item editing enforces owner authorization and admin-only status/approval fields", async () => {
  const prisma = makePrisma([item(1), item(2, { userId: users.other.id })]);
  await withServer(appFor(prisma), async (base) => {
    assert.equal((await jsonRequest(`${base}/api/items/1`, { method: "PATCH", body: { title: "Updated title" } })).status, 401);
    assert.equal((await jsonRequest(`${base}/api/items/1`, { method: "PATCH", user: "owner", body: { title: "Updated title" }, csrf: false })).status, 403);

    const notOwner = await jsonRequest(`${base}/api/items/2`, { method: "PATCH", user: "owner", body: { title: "Changed" } });
    assert.equal(notOwner.status, 403);
    const ownerStatus = await jsonRequest(`${base}/api/items/1`, { method: "PATCH", user: "owner", body: { status: "resolved" } });
    assert.equal(ownerStatus.status, 403);
    const ownerApproval = await jsonRequest(`${base}/api/items/1`, { method: "PATCH", user: "owner", body: { is_approved: false } });
    assert.equal(ownerApproval.status, 403);

    const ownerEdit = await jsonRequest(`${base}/api/items/1`, { method: "PATCH", user: "owner", body: { title: "Updated title" } });
    assert.equal(ownerEdit.status, 200);
    assert.equal((await ownerEdit.json()).title, "Updated title");
    const adminEdit = await jsonRequest(`${base}/api/items/2`, {
      method: "PATCH", user: "admin", body: { status: "resolved", is_approved: true },
    });
    assert.equal(adminEdit.status, 200);
    const updated = await adminEdit.json();
    assert.equal(updated.status, "resolved");
    assert.equal(updated.is_approved, true);

    const unknown = await jsonRequest(`${base}/api/items/1`, { method: "PATCH", user: "owner", body: { role: "admin" } });
    assert.equal(unknown.status, 422);
  });
});

test("item routes return 422 for invalid IDs and input, 404 for missing items", async () => {
  const prisma = makePrisma([item(1)]);
  await withServer(appFor(prisma), async (base) => {
    assert.equal((await fetch(`${base}/api/items/not-a-number`)).status, 422);
    assert.equal((await fetch(`${base}/api/items/0`)).status, 422);
    assert.equal((await fetch(`${base}/api/items/999`)).status, 404);
    assert.equal((await fetch(`${base}/api/items/?limit=-1`)).status, 422);

    const invalid = await jsonRequest(`${base}/api/items/`, {
      method: "POST", user: "owner", body: {
        title: "x", description: "short", category: "Books", status: "lost", location: "Library",
      },
    });
    assert.equal(invalid.status, 422);
    const missing = await jsonRequest(`${base}/api/items/999`, {
      method: "PATCH", user: "admin", body: { title: "Updated title" },
    });
    assert.equal(missing.status, 404);
  });
});
