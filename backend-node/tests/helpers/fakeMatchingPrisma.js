const { tokenDigest } = require("../../src/security/session");

class FakeMatchingPrisma {
  constructor(items = []) {
    this.items = structuredClone(items);
    this.sessions = [];
    this.item = {
      findUnique: async ({ where, select }) => {
        const item = this.items.find((row) => row.id === where.id);
        if (!item) return null;
        return Object.fromEntries(Object.keys(select || {}).filter((field) => select[field] === true).map((field) => [field, item[field]]));
      },
      findMany: async ({ where, select }) => this.items
        .filter((item) => item.status === where.status && item.isApproved === where.isApproved
          && (!where.id?.not || item.id !== where.id.not))
        .map((item) => Object.fromEntries(Object.keys(select || {}).map((field) => [field, item[field]]))),
    };
    this.userSession = {
      findFirst: async ({ where }) => {
        const session = this.sessions.find((entry) => entry.tokenHash === where.tokenHash
          && entry.revokedAt === null && entry.expiresAt > where.expiresAt.gt);
        return session ? { ...session, user: { ...session.user } } : null;
      },
    };
  }

  addSession(token, user) {
    this.sessions.push({
      tokenHash: tokenDigest(token),
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      user,
    });
  }
}

module.exports = { FakeMatchingPrisma };
