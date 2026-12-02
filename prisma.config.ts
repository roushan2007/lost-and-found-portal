import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { defineConfig, env } from "prisma/config";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { loadEnvironment } = require("./backend-node/src/config/environment.js");
loadEnvironment({ projectRoot });

export default defineConfig({
  schema: path.join(projectRoot, "prisma/schema.prisma"),
  datasource: {
    url: env("DATABASE_URL_UNPOOLED"),
  },
});
