const { tokenDigest } = require("../../src/security/session");

function matchesCondition(value, condition) {
  if (condition && typeof condition === "object" && !(condition instanceof Date)) {
    if (Object.hasOwn(condition, "in")) return condition.in.includes(value);
    if (Object.hasOwn(condition, "contains")) {
      const left = condition.mode === "insensitive" ? String(value ?? "").toLowerCase() : String(value ?? "");
      const right = condition.mode === "insensitive" ? condition.contains.toLowerCase() : condition.contains;
      return left.includes(right);
    }
    return true;
  }
  return value === condition;
}

function matchesWhere(row, where = {}) {
  for (const [key, condition] of Object.entries(where)) {
    if (key === "OR") {
      if (!condition.some((part) => matchesWhere(row, part))) return false;
    } else if (!matchesCondition(row[key], condition)) {
      return false;
    }
  }
  return true;
}

function selectRow(row, select) {
  if (!select) return structuredClone(row);
  const result = {};
  for (const [field, enabled] of Object.entries(select)) {
    if (field === "_count" && enabled?.select?.claims) {
      result._count = { claims: row.claimsCount || 0 };
    } else if (enabled === true) {
      result[field] = row[field];
    }
  }
  return result;
}

class FakeItemsPrisma {
  constructor(items = []) {
    this.items = structuredClone(items);
    this.claims = [];
    this.sessions = [];
    this.nextId = Math.max(0, ...items.map((item) => item.id)) + 1;
    this.item = {
      findMany: async ({ where, orderBy, skip = 0, take = Number.MAX_SAFE_INTEGER, select }) => {
        let rows = this.items.filter((item) => matchesWhere(item, where));
        if (orderBy?.createdAt === "desc") rows.sort((a, b) => b.createdAt - a.createdAt);
        return rows.slice(skip, skip + take).map((item) => selectRow(item, select));
      },
      findUnique: async ({ where, select }) => {
        const row = this.items.find((item) => item.id === where.id);
        return row ? selectRow(row, select) : null;
      },
      create: async ({ data, select }) => {
        const now = new Date();
        const row = {
          id: this.nextId++,
          ...data,
          isApproved: data.isApproved ?? true,
          createdAt: now,
          updatedAt: now,
          claimsCount: 0,
        };
        this.items.push(row);
        return selectRow(row, select);
      },
      update: async ({ where, data, select }) => {
        const row = this.items.find((item) => item.id === where.id);
        if (!row) throw new Error("Record to update not found");
        Object.assign(row, data, { updatedAt: new Date() });
        return selectRow(row, select);
      },
    };
    this.claim = {
      findMany: async ({ where = {}, orderBy }) => {
        let rows = this.claims.filter((claim) => claim.itemId === where.itemId);
        if (orderBy?.createdAt === "desc") rows = [...rows].sort((a, b) => b.createdAt - a.createdAt);
        return structuredClone(rows);
      },
    };
    this.userSession = {
      findFirst: async ({ where }) => {
        const session = this.sessions.find((entry) => entry.tokenHash === where.tokenHash
          && entry.revokedAt === null && entry.expiresAt > where.expiresAt.gt);
        if (!session) return null;
        return {
          ...session,
          user: { id: session.user.id, email: session.user.email, fullName: session.user.fullName, role: session.user.role },
        };
      },
    };
  }

  addSession(token, user) {
    this.sessions.push({
      id: this.sessions.length + 1,
      tokenHash: tokenDigest(token),
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      user,
    });
  }
}

module.exports = { FakeItemsPrisma };
