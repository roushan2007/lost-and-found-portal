const { loadEnvironment } = require("./environment");
loadEnvironment();
const { PrismaClient } = require("@prisma/client");
const { PrismaNeon } = require("@prisma/adapter-neon");

let prisma = null;
if (process.env.NODE_ENV !== "test") {
  const adapter = new PrismaNeon({ connectionString: process.env.DATABASE_URL });
  prisma = new PrismaClient({ adapter });
}

async function checkDatabase(client = prisma) {
  if (process.env.NODE_ENV === "test" || !client) {
    const error = new Error("Database access is disabled in this environment");
    error.status = 503;
    throw error;
  }

  try {
    await client.$queryRaw`SELECT 1`;
    return { status: "connected", isConnected: true, query: "ok" };
  } catch {
    const error = new Error("Database query failed");
    error.status = 503;
    throw error;
  }
}

module.exports = { prisma, checkDatabase };
