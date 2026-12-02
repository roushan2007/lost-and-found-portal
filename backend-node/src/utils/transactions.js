const { HttpError } = require("./httpError");

const MAX_SERIALIZABLE_ATTEMPTS = 3;

async function serializableTransaction(prisma, operation, { attempts = MAX_SERIALIZABLE_ATTEMPTS } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await prisma.$transaction(operation, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error?.code !== "P2034") throw error;
      if (attempt === attempts) {
        throw new HttpError(409, "A concurrent update occurred. Please retry the request.");
      }
    }
  }
  throw new HttpError(409, "A concurrent update occurred. Please retry the request.");
}

module.exports = { serializableTransaction, MAX_SERIALIZABLE_ATTEMPTS };
