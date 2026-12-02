const path = require("node:path");
const { spawnSync } = require("node:child_process");

process.env.NODE_ENV = "development";
const prismaCli = path.resolve(__dirname, "../../node_modules/prisma/build/index.js");
const result = spawnSync(process.execPath, [prismaCli, ...process.argv.slice(2)], {
  env: process.env,
  stdio: "inherit",
});

if (result.error) {
  console.error("Prisma CLI could not be started.");
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
