const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const { createApp } = require("../src/server");
const { loadAuthConfig } = require("../src/config/auth");
const { csrfTokenForSession } = require("../src/security/session");
const { FakeClaimsPrisma } = require("./helpers/fakeClaimsPrisma");

const config = loadAuthConfig({
  APP_ENV: "test",
  SESSION_COOKIE_SECURE: "false",
  SESSION_COOKIE_SAMESITE: "lax",
  SESSION_TTL_MINUTES: "60",
  CORS_ORIGINS: "http://localhost:3000",
});
const tokens = { claimant: "temporary-claimant-session", other: "temporary-other-session", admin: "temporary-admin-session" };
const users = {
  claimant: { id: 21, email: "claimant@example.edu", fullName: "Test Claimant", role: "user" },
  other: { id: 22, email: "other@example.edu", fullName: "Test Other", role: "user" },
  admin: { id: 23, email: "admin@example.edu", fullName: "Test Admin", role: "admin" },
};

function makeItem(id, status, overrides = {}) {
  return { id, title: `Item ${id}`, status, isApproved: true, ...overrides };
}

function makeClaim(id, itemId, status = "pending", userId = users.claimant.id, overrides = {}) {
  const createdAt = new Date(2026, 0, id);
  return {
    id,
    itemId,
    userId,
    claimantName: `Claimant ${id}`,
    claimantContact: `claimant${id}@example.edu`,
    proofDescription: `Distinct identifying proof for claim ${id}`,
    status,
    previousItemStatus: null,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

function createPrisma({ items = [], claims = [] } = {}) {
  const prisma = new FakeClaimsPrisma({ items, claims });
  for (const [name, user] of Object.entries(users)) prisma.addSession(tokens[name], user);
  return prisma;
}

function headersFor(name, method = "GET", csrf = true) {
  const headers = { Cookie: `${config.cookieName}=${tokens[name]}` };
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers.Origin = "http://localhost:3000";
    if (csrf) headers["X-CSRF-Token"] = csrfTokenForSession(tokens[name]);
  }
  return headers;
}

async function request(url, { method = "GET", user, body, csrf = true } = {}) {
  const headers = user ? headersFor(user, method, csrf) : {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

async function withServer(prisma, callback) {
  const app = createApp({ prismaClient: prisma, config });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

const validClaim = {
  item_id: 1,
  claimant_name: " Test Claimant ",
  claimant_contact: " claimant@example.edu ",
  proof_description: " The item has a unique blue mark. ",
};

test("claim submission validates fields, uses authenticated ownership, and preserves permissive item/duplicate rules", async () => {
  const prisma = createPrisma({ items: [makeItem(1, "resolved", { isApproved: false })] });
  await withServer(prisma, async (base) => {
    assert.equal((await request(`${base}/api/claims/`, { method: "POST", body: validClaim })).status, 401);
    assert.equal((await request(`${base}/api/claims/`, { method: "POST", user: "claimant", body: validClaim, csrf: false })).status, 403);

    const injected = await request(`${base}/api/claims/`, {
      method: "POST", user: "claimant", body: { ...validClaim, user_id: users.admin.id },
    });
    assert.equal(injected.status, 422);

    const created = await request(`${base}/api/claims/`, { method: "POST", user: "claimant", body: validClaim });
    assert.equal(created.status, 201);
    const body = await created.json();
    assert.equal(body.user_id, users.claimant.id);
    assert.equal(body.status, "pending");
    assert.equal(body.item_title, "Item 1");
    assert.equal(body.claimant_name, "Test Claimant");
    assert.equal(body.claimant_contact, "claimant@example.edu");
    assert.ok(body.proof_description);

    const duplicate = await request(`${base}/api/claims/`, { method: "POST", user: "claimant", body: validClaim });
    assert.equal(duplicate.status, 201);
    assert.equal(prisma.claims.length, 2);
  });
});

test("claim validation returns 422 and a missing target item returns 404", async () => {
  const prisma = createPrisma({ items: [makeItem(1, "lost")] });
  await withServer(prisma, async (base) => {
    for (const field of ["claimant_name", "claimant_contact", "proof_description"]) {
      const short = { ...validClaim, [field]: "x" };
      assert.equal((await request(`${base}/api/claims/`, { method: "POST", user: "claimant", body: short })).status, 422);
    }
    assert.equal((await request(`${base}/api/claims/`, {
      method: "POST", user: "claimant", body: { ...validClaim, item_id: 999 },
    })).status, 404);
    assert.equal((await request(`${base}/api/claims/`, {
      method: "POST", user: "claimant", body: { ...validClaim, item_id: "1" },
    })).status, 422);
  });
});

test("claimants can read their own sensitive claim data; other users cannot; admins can list and review", async () => {
  const prisma = createPrisma({ items: [makeItem(1, "found")], claims: [makeClaim(1, 1)] });
  await withServer(prisma, async (base) => {
    assert.equal((await request(`${base}/api/claims/1`)).status, 401);
    const own = await request(`${base}/api/claims/1`, { user: "claimant" });
    assert.equal(own.status, 200);
    assert.ok((await own.json()).proof_description);
    assert.equal((await request(`${base}/api/claims/1`, { user: "other" })).status, 403);

    const mine = await request(`${base}/api/claims/mine`, { user: "claimant" });
    assert.equal(mine.status, 200);
    assert.deepEqual((await mine.json()).map((claim) => claim.id), [1]);
    assert.equal((await request(`${base}/api/claims/mine`)).status, 401);

    assert.equal((await request(`${base}/api/claims/`)).status, 401);
    assert.equal((await request(`${base}/api/claims/`, { user: "claimant" })).status, 403);
    const adminList = await request(`${base}/api/claims/?status=pending&item_id=1`, { user: "admin" });
    assert.equal(adminList.status, 200);
    const claims = await adminList.json();
    assert.equal(claims.length, 1);
    assert.ok(claims[0].claimant_contact);
    assert.ok(claims[0].proof_description);

    assert.equal((await request(`${base}/api/claims/1/status`, {
      method: "PATCH", user: "claimant", body: { status: "approved" },
    })).status, 403);
    assert.equal((await request(`${base}/api/claims/1/status`, {
      method: "PATCH", user: "admin", body: { status: "approved" }, csrf: false,
    })).status, 403);
  });
});

test("pending approval, repeated approval, rejection restoration and reapproval preserve item status", async () => {
  const prisma = createPrisma({ items: [makeItem(1, "found")], claims: [makeClaim(1, 1)] });
  await withServer(prisma, async (base) => {
    const approve = () => request(`${base}/api/claims/1/status`, { method: "PATCH", user: "admin", body: { status: "approved" } });
    const first = await approve();
    assert.equal(first.status, 200);
    assert.equal(prisma.items[0].status, "claimed");
    assert.equal(prisma.claims[0].previousItemStatus, "found");
    assert.equal((await approve()).status, 200);
    assert.equal(prisma.claims[0].previousItemStatus, "found");

    const reject = await request(`${base}/api/claims/1/status`, { method: "PATCH", user: "admin", body: { status: "rejected" } });
    assert.equal(reject.status, 200);
    assert.equal(prisma.items[0].status, "found");
    assert.equal((await request(`${base}/api/claims/1/status`, { method: "PATCH", user: "admin", body: { status: "rejected" } })).status, 200);
    assert.equal(prisma.items[0].status, "found");

    const reapprove = await approve();
    assert.equal(reapprove.status, 200);
    assert.equal(prisma.claims[0].previousItemStatus, "found");
    assert.equal(prisma.items[0].status, "claimed");
  });
});

test("pending rejection leaves the item unchanged and unsupported transitions return 409", async () => {
  const prisma = createPrisma({ items: [makeItem(1, "lost")], claims: [makeClaim(1, 1)] });
  await withServer(prisma, async (base) => {
    const rejected = await request(`${base}/api/claims/1/status`, { method: "PATCH", user: "admin", body: { status: "rejected" } });
    assert.equal(rejected.status, 200);
    assert.equal(prisma.items[0].status, "lost");
    assert.equal(prisma.claims[0].previousItemStatus, null);
    const repeated = await request(`${base}/api/claims/1/status`, { method: "PATCH", user: "admin", body: { status: "rejected" } });
    assert.equal(repeated.status, 200);
    const invalid = await request(`${base}/api/claims/1/status`, { method: "PATCH", user: "admin", body: { status: "pending" } });
    assert.equal(invalid.status, 409);
    const invalidStatus = await request(`${base}/api/claims/1/status`, { method: "PATCH", user: "admin", body: { status: "unknown" } });
    assert.equal(invalidStatus.status, 422);
  });
});

test("approval conflicts with another approved claim and rejection restores when no approval remains", async () => {
  const prisma = createPrisma({
    items: [makeItem(1, "claimed")],
    claims: [makeClaim(1, 1, "approved", users.claimant.id, { previousItemStatus: "lost" }), makeClaim(2, 1, "pending", users.other.id)],
  });
  await withServer(prisma, async (base) => {
    const approval = await request(`${base}/api/claims/2/status`, { method: "PATCH", user: "admin", body: { status: "approved" } });
    assert.equal(approval.status, 409);
    const rejection = await request(`${base}/api/claims/1/status`, { method: "PATCH", user: "admin", body: { status: "rejected" } });
    assert.equal(rejection.status, 200);
    assert.equal(prisma.items[0].status, "lost");
  });
});

test("rejecting one of multiple legacy approved claims does not restore the item yet", async () => {
  const prisma = createPrisma({
    items: [makeItem(1, "claimed")],
    claims: [
      makeClaim(1, 1, "approved", users.claimant.id, { previousItemStatus: "lost" }),
      makeClaim(2, 1, "approved", users.other.id, { previousItemStatus: "found" }),
    ],
  });
  await withServer(prisma, async (base) => {
    const rejection = await request(`${base}/api/claims/1/status`, { method: "PATCH", user: "admin", body: { status: "rejected" } });
    assert.equal(rejection.status, 200);
    assert.equal(prisma.items[0].status, "claimed");
    assert.equal(prisma.claims[1].status, "approved");
  });
});

test("concurrent approvals serialize: only one claim can be approved", async () => {
  const prisma = createPrisma({
    items: [makeItem(1, "lost")],
    claims: [makeClaim(1, 1, "pending", users.claimant.id), makeClaim(2, 1, "pending", users.other.id)],
  });
  await withServer(prisma, async (base) => {
    const outcomes = await Promise.all([1, 2].map((id) => request(`${base}/api/claims/${id}/status`, {
      method: "PATCH", user: "admin", body: { status: "approved" },
    })));
    assert.deepEqual(outcomes.map((response) => response.status).sort(), [200, 409]);
    assert.equal(prisma.claims.filter((claim) => claim.status === "approved").length, 1);
    assert.equal(prisma.items[0].status, "claimed");
    assert.ok(prisma.transactionOptions.every((options) => options.isolationLevel === "Serializable"));
  });
});

test("serializable conflict retries the whole transition", async () => {
  const prisma = createPrisma({ items: [makeItem(1, "found")], claims: [makeClaim(1, 1)] });
  prisma.serializationFailures = 1;
  await withServer(prisma, async (base) => {
    const response = await request(`${base}/api/claims/1/status`, { method: "PATCH", user: "admin", body: { status: "approved" } });
    assert.equal(response.status, 200);
    assert.equal(prisma.transactionOptions.length, 2);
    assert.ok(prisma.transactionOptions.every((options) => options.isolationLevel === "Serializable"));
    assert.equal(prisma.items[0].status, "claimed");
  });
});

test("admin stats return live database counts and deny non-admin users", async () => {
  const prisma = createPrisma({
    items: [makeItem(1, "lost"), makeItem(2, "found"), makeItem(3, "claimed"), makeItem(4, "resolved"), makeItem(5, null)],
    claims: [makeClaim(1, 1, "pending"), makeClaim(2, 2, "approved"), makeClaim(3, 3, "pending")],
  });
  await withServer(prisma, async (base) => {
    assert.equal((await request(`${base}/api/admin/stats`)).status, 401);
    assert.equal((await request(`${base}/api/admin/stats`, { user: "claimant" })).status, 403);
    const response = await request(`${base}/api/admin/stats`, { user: "admin" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      total_items: 5,
      lost_items: 1,
      found_items: 1,
      claimed_items: 1,
      resolved_items: 1,
      pending_claims: 2,
    });
  });
});

test("admin stats return zeros for an empty database", async () => {
  await withServer(createPrisma(), async (base) => {
    const response = await request(`${base}/api/admin/stats`, { user: "admin" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      total_items: 0, lost_items: 0, found_items: 0, claimed_items: 0, resolved_items: 0, pending_claims: 0,
    });
  });
});

test("resolved-case deletion is admin-only, single-record, and refuses cases with claims or wrong status", async () => {
  const prisma = createPrisma({
    items: [makeItem(1, "resolved"), makeItem(2, "resolved"), makeItem(3, "lost")],
    claims: [makeClaim(1, 2)],
  });
  await withServer(prisma, async (base) => {
    assert.equal((await request(`${base}/api/admin/items/1`, { method: "DELETE" })).status, 401);
    assert.equal((await request(`${base}/api/admin/items/1`, { method: "DELETE", user: "claimant" })).status, 403);
    assert.equal((await request(`${base}/api/admin/items/1`, { method: "DELETE", user: "admin", csrf: false })).status, 403);
    assert.equal((await request(`${base}/api/admin/items/999`, { method: "DELETE", user: "admin" })).status, 404);
    assert.equal((await request(`${base}/api/admin/items/3`, { method: "DELETE", user: "admin" })).status, 409);
    assert.equal((await request(`${base}/api/admin/items/2`, { method: "DELETE", user: "admin" })).status, 409);

    const deleted = await request(`${base}/api/admin/items/1`, { method: "DELETE", user: "admin" });
    assert.equal(deleted.status, 204);
    assert.equal(await deleted.text(), "");
    assert.deepEqual(prisma.items.map((item) => item.id).sort(), [2, 3]);
    assert.deepEqual(prisma.claims.map((claim) => claim.id), [1]);
  });
});
