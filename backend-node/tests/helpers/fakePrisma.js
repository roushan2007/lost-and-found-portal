class FakePrisma {
  constructor() {
    this.users = [];
    this.sessions = [];
    this.nextUserId = 1;
    this.nextSessionId = 1;

    this.user = {
      create: async ({ data }) => this.createUser(data),
      findFirst: async ({ where = {} }) => this.users.find((user) => (
        where.role === undefined || user.role === where.role
      )) || null,
      count: async ({ where = {} } = {}) => this.users.filter((user) => (
        where.role === undefined || user.role === where.role
      )).length,
    };

    this.userSession = {
      create: async ({ data }) => this.createSession(data),
      findFirst: async ({ where = {}, include }) => this.findSession(where, include),
      updateMany: async ({ where = {}, data }) => this.revokeSessions(where, data),
    };
  }

  async createUser(data) {
    const normalized = data.email.trim().toLowerCase();
    if (this.users.some((user) => user.email.trim().toLowerCase() === normalized)) {
      const error = new Error("unique constraint");
      error.code = "P2002";
      throw error;
    }
    const user = { id: this.nextUserId++, createdAt: new Date(), ...data };
    this.users.push(user);
    return { ...user };
  }

  async createSession(data) {
    const session = { id: this.nextSessionId++, revokedAt: null, ...data };
    this.sessions.push(session);
    return { ...session };
  }

  async findSession(where, include) {
    const session = this.sessions.find((candidate) => (
      candidate.tokenHash === where.tokenHash
      && candidate.revokedAt === where.revokedAt
      && candidate.expiresAt > where.expiresAt.gt
    ));
    if (!session) return null;
    const user = this.users.find((candidate) => candidate.id === session.userId);
    if (!user) return null;
    const result = { ...session };
    if (include?.user) {
      result.user = {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
      };
    }
    return result;
  }

  async revokeSessions(where, data) {
    let count = 0;
    for (const session of this.sessions) {
      if (session.id === where.id && session.revokedAt === where.revokedAt) {
        Object.assign(session, data);
        count += 1;
      }
    }
    return { count };
  }

  async $queryRaw(strings, ...values) {
    const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
    if (!sql.includes("FROM public.users") || !sql.includes("lower(trim(email))")) {
      throw new Error("Unexpected test query");
    }
    const normalized = String(values[0]).trim().toLowerCase();
    const user = this.users.find((candidate) => candidate.email.trim().toLowerCase() === normalized);
    if (!user) return [];
    return [{
      id: user.id,
      email: user.email,
      full_name: user.fullName,
      hashed_password: user.hashedPassword,
      role: user.role,
    }];
  }

  async $transaction(callback) {
    const snapshot = structuredClone({
      users: this.users,
      sessions: this.sessions,
      nextUserId: this.nextUserId,
      nextSessionId: this.nextSessionId,
    });
    try {
      return await callback(this);
    } catch (error) {
      this.users = snapshot.users;
      this.sessions = snapshot.sessions;
      this.nextUserId = snapshot.nextUserId;
      this.nextSessionId = snapshot.nextSessionId;
      throw error;
    }
  }

  async $disconnect() {}
}

module.exports = { FakePrisma };
