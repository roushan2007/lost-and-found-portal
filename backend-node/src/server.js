const path = require("node:path");
const dotenv = require("dotenv");
const { loadEnvironment } = require("./config/environment");

loadEnvironment();
if (process.env.NODE_ENV !== "test") {
  dotenv.config({ path: path.resolve(__dirname, "../.env") });
}

const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const { prisma, checkDatabase } = require("./config/prisma");
const { loadAuthConfig } = require("./config/auth");
const { loadUploadConfig } = require("./config/uploads");
const { loadMatchingConfig } = require("./config/matching");
const { createAuthRouter } = require("./routes/auth");
const { createItemsRouter } = require("./routes/items");
const { createClaimsRouter } = require("./routes/claims");
const { createAdminRouter } = require("./routes/admin");
const { createMatchesRouter } = require("./routes/matches");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");

const authConfig = loadAuthConfig();
const port = Number.parseInt(process.env.PORT || "3001", 10);

function createApp({
  prismaClient = prisma,
  config = authConfig,
  uploadConfig = loadUploadConfig(),
  uploadIdFactory,
  matchingConfig = loadMatchingConfig(),
  matchingFetch = globalThis.fetch,
} = {}) {
  const app = express();
  const allowedOrigins = new Set(config.allowedOrigins);

  app.disable("x-powered-by");
  app.use(cors({
    origin(origin, callback) {
      callback(null, Boolean(origin && allowedOrigins.has(origin.replace(/\/$/, ""))));
    },
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token"],
  }));
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));
  app.use("/uploads", express.static(uploadConfig.uploadDir, {
    dotfiles: "deny",
    index: false,
    fallthrough: true,
    setHeaders(response) {
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Content-Disposition", "inline");
    },
  }));

  app.get("/api/health", async (req, res, next) => {
    try {
      const database = await checkDatabase(prismaClient);
      return res.json({ status: "ok", database });
    } catch (error) {
      return next(error);
    }
  });
  app.use("/api/auth", createAuthRouter({ prisma: prismaClient, config }));
  app.use("/api/items", createItemsRouter({ prisma: prismaClient, config, uploadConfig, uploadIdFactory }));
  app.use("/api/claims", createClaimsRouter({ prisma: prismaClient, config }));
  app.use("/api/admin", createAdminRouter({ prisma: prismaClient, config }));
  app.use("/api/matches", createMatchesRouter({
    prisma: prismaClient,
    config,
    matchingConfig,
    fetchImpl: matchingFetch,
  }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const app = createApp();

function getListenHost(mode = process.env.NODE_ENV) {
  return mode === "production" ? undefined : "127.0.0.1";
}

function startServer({ listenPort = port, mode = process.env.NODE_ENV } = {}) {
  const host = getListenHost(mode);
  const onListening = () => {
    console.log(`Node API listening on port ${listenPort}`);
  };
  return host ? app.listen(listenPort, host, onListening) : app.listen(listenPort, onListening);
}

if (require.main === module) {
  startServer();
}

module.exports = { app, createApp, getListenHost, startServer };
