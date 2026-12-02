const { tokenDigest } = require("../../src/security/session");

function matchesWhere(row, where = {}) {
  return Object.entries(where).every(([field, expected]) => {
    if (field === "id" && expected && typeof expected === "object" && "not" in expected) return row.id !== expected.not;
    return row[field] === expected;
  });
}

function shapeClaim(claim, relation = true) {
  const result = structuredClone(claim);
  if (relation) {
    const item = this.items.find((entry) => entry.id === claim.itemId);
    result.item = item ? { id: item.id, title: item.title, status: item.status } : null;
  }
  return result;
}

class FakeClaimsPrisma {
  constructor({ items = [], claims = [] } = {}) {
    this.items = structuredClone(items.map((item) => ({ claimsCount: 0, ...item })));
    this.claims = structuredClone(claims.map((claim) => ({ previousItemStatus: null, ...claim })));
    this.sessions = [];
    this.transactionOptions = [];
    this.transactionQueue = Promise.resolve();
    this.serializationFailures = 0;
    this.nextClaimId = Math.max(0, ...this.claims.map((claim) => claim.id)) + 1;

    this.userSession = {
      findFirst: async ({ where }) => {
        const session = this.sessions.find((entry) => entry.tokenHash === where.tokenHash
          && entry.revokedAt === null && entry.expiresAt > where.expiresAt.gt);
        return session ? { ...structuredClone(session), user: structuredClone(session.user) } : null;
      },
    };

    this.item = {
      findUnique: async ({ where, select }) => {
        const item = this.items.find((entry) => entry.id === where.id);
        if (!item) return null;
        const result = {};
        for (const [key, include] of Object.entries(select || {})) {
          if (key === "_count" && include?.select?.claims) {
            result._count = { claims: this.claims.filter((claim) => claim.itemId === item.id).length };
          } else if (include === true) result[key] = structuredClone(item[key]);
        }
        return result;
      },
      update: async ({ where, data }) => {
        const item = this.items.find((entry) => entry.id === where.id);
        if (!item) throw Object.assign(new Error("missing item"), { code: "P2025" });
        Object.assign(item, data, { updatedAt: new Date() });
        return structuredClone(item);
      },
      delete: async ({ where }) => {
        const index = this.items.findIndex((entry) => entry.id === where.id);
        if (index < 0) throw Object.assign(new Error("missing item"), { code: "P2025" });
        if (this.claims.some((claim) => claim.itemId === where.id)) throw Object.assign(new Error("foreign key"), { code: "P2003" });
        return this.items.splice(index, 1)[0];
      },
      groupBy: async () => {
        const groups = new Map();
        for (const item of this.items) {
          const key = item.status ?? null;
          groups.set(key, (groups.get(key) || 0) + 1);
        }
        return [...groups].map(([status, count]) => ({ status, _count: { _all: count } }));
      },
    };

    this.claim = {
      create: async ({ data }) => {
        const now = new Date();
        const claim = { id: this.nextClaimId++, createdAt: now, updatedAt: now, previousItemStatus: null, ...data };
        this.claims.push(claim);
        return shapeClaim.call(this, claim);
      },
      findUnique: async ({ where, include }) => {
        const claim = this.claims.find((entry) => entry.id === where.id);
        return claim ? shapeClaim.call(this, claim, Boolean(include?.item || include)) : null;
      },
      findFirst: async ({ where }) => {
        const claim = this.claims.find((entry) => matchesWhere(entry, where));
        return claim ? { id: claim.id } : null;
      },
      findMany: async ({ where = {}, orderBy }) => {
        let rows = this.claims.filter((claim) => matchesWhere(claim, where));
        if (orderBy?.createdAt === "desc") rows = [...rows].sort((a, b) => b.createdAt - a.createdAt);
        return rows.map((claim) => shapeClaim.call(this, claim));
      },
      update: async ({ where, data }) => {
        const claim = this.claims.find((entry) => entry.id === where.id);
        if (!claim) throw Object.assign(new Error("missing claim"), { code: "P2025" });
        Object.assign(claim, data, { updatedAt: new Date() });
        return shapeClaim.call(this, claim);
      },
      count: async ({ where = {} } = {}) => this.claims.filter((claim) => matchesWhere(claim, where)).length,
    };
  }

  addSession(token, user) {
    this.sessions.push({
      id: this.sessions.length + 1,
      tokenHash: tokenDigest(token),
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      user: structuredClone(user),
    });
  }

  async $transaction(callback, options = {}) {
    this.transactionOptions.push(options);
    const previous = this.transactionQueue;
    let release;
    this.transactionQueue = new Promise((resolve) => { release = resolve; });
    await previous;
    const snapshot = structuredClone({ items: this.items, claims: this.claims, nextClaimId: this.nextClaimId });
    try {
      if (this.serializationFailures > 0) {
        this.serializationFailures -= 1;
        throw Object.assign(new Error("serialization conflict"), { code: "P2034" });
      }
      return await callback(this);
    } catch (error) {
      this.items = snapshot.items;
      this.claims = snapshot.claims;
      this.nextClaimId = snapshot.nextClaimId;
      throw error;
    } finally {
      release();
    }
  }
}

module.exports = { FakeClaimsPrisma };
