const express = require("express");
const validator = require("validator");
const { hashPassword, verifyPassword, verifyUnknownUserPassword } = require("../security/password");
const {
  createSessionToken,
  tokenDigest,
  csrfTokenForSession,
  setSessionCookie,
  clearSessionCookie,
} = require("../security/session");
const { createAuthMiddleware, requireTrustedOrigin } = require("../middleware/auth");
const { AUTH_RATE_LIMITS, createIpRateLimiter } = require("../middleware/ipRateLimit");
const { HttpError } = require("../utils/httpError");

const { stringLength } = require("../utils/validation");

function validateBody(body, requiredFields, allowedFields) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(422, "Request body must be an object");
  }
  if (Object.keys(body).some((key) => !allowedFields.includes(key))) {
    throw new HttpError(422, "Request contains unsupported fields");
  }
  if (requiredFields.some((key) => typeof body[key] !== "string")) {
    throw new HttpError(422, "Required fields are missing or invalid");
  }
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function isValidEmail(email) {
  return typeof email === "string" && email.length <= 254 && validator.isEmail(email, {
    allow_display_name: false,
    allow_utf8_local_part: true,
    require_tld: true,
  });
}

function validateRegistration(body) {
  validateBody(body, ["email", "full_name", "password"], ["email", "full_name", "password"]);
  const email = normalizeEmail(body.email);
  const fullName = body.full_name.trim();
  const passwordLength = stringLength(body.password);
  if (!isValidEmail(email)
    || stringLength(fullName) < 2 || stringLength(fullName) > 100
    || passwordLength < 12 || passwordLength > 128) {
    throw new HttpError(422, "Registration details are invalid");
  }
  return { email, fullName, password: body.password };
}

function validateLogin(body) {
  validateBody(body, ["email", "password"], ["email", "password"]);
  const email = normalizeEmail(body.email);
  const passwordLength = stringLength(body.password);
  if (!isValidEmail(email)
    || passwordLength < 1 || passwordLength > 128) {
    throw new HttpError(422, "Login details are invalid");
  }
  return { email, password: body.password };
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    full_name: user.fullName,
    role: user.role,
  };
}

async function findUserByEmail(prisma, email) {
  const rows = await prisma.$queryRaw`
    SELECT id, email, full_name, hashed_password, role
    FROM public.users
    WHERE lower(trim(email)) = lower(trim(${email}))
    LIMIT 1
  `;
  if (!rows.length) return null;
  const row = rows[0];
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    hashedPassword: row.hashed_password,
    role: row.role,
  };
}

function createAuthRouter({ prisma, config, rateLimits = AUTH_RATE_LIMITS }) {
  const router = express.Router();
  const { authenticate } = createAuthMiddleware({ prisma, config });
  const registrationRateLimit = createIpRateLimiter(rateLimits.registration);
  const loginRateLimit = createIpRateLimiter(rateLimits.login);

  router.post("/register", registrationRateLimit, async (req, res, next) => {
    try {
      requireTrustedOrigin(req, config);
      const payload = validateRegistration(req.body);
      const rawToken = createSessionToken();
      const hashedPassword = await hashPassword(payload.password);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + config.sessionTtlMinutes * 60 * 1000);

      const user = await prisma.$transaction(async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            email: payload.email,
            fullName: payload.fullName,
            hashedPassword,
            role: "user",
          },
        });
        await tx.userSession.create({
          data: {
            userId: createdUser.id,
            tokenHash: tokenDigest(rawToken),
            createdAt: now,
            expiresAt,
          },
        });
        return createdUser;
      });

      setSessionCookie(res, rawToken, config);
      return res.status(201).json({
        user: publicUser(user),
        csrf_token: csrfTokenForSession(rawToken),
      });
    } catch (error) {
      if (error?.code === "P2002") {
        return next(new HttpError(409, "An account with that email already exists"));
      }
      return next(error);
    }
  });

  router.post("/login", loginRateLimit, async (req, res, next) => {
    try {
      requireTrustedOrigin(req, config);
      const payload = validateLogin(req.body);
      const user = await findUserByEmail(prisma, payload.email);
      if (!user) {
        await verifyUnknownUserPassword(payload.password);
        throw new HttpError(401, "Incorrect email or password");
      }
      if (!(await verifyPassword(payload.password, user.hashedPassword))
        || !["user", "admin"].includes(user.role)) {
        throw new HttpError(401, "Incorrect email or password");
      }

      const rawToken = createSessionToken();
      const now = new Date();
      await prisma.userSession.create({
        data: {
          userId: user.id,
          tokenHash: tokenDigest(rawToken),
          createdAt: now,
          expiresAt: new Date(now.getTime() + config.sessionTtlMinutes * 60 * 1000),
        },
      });

      setSessionCookie(res, rawToken, config);
      return res.json({ user: publicUser(user), csrf_token: csrfTokenForSession(rawToken) });
    } catch (error) {
      return next(error);
    }
  });

  router.get("/me", authenticate, (req, res) => {
    const rawToken = req.cookies[config.cookieName];
    res.json({ user: publicUser(req.currentUser), csrf_token: csrfTokenForSession(rawToken) });
  });

  router.post("/logout", authenticate, async (req, res, next) => {
    try {
      await prisma.userSession.updateMany({
        where: { id: req.currentSession.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      clearSessionCookie(res, config);
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = {
  createAuthRouter,
  validateRegistration,
  validateLogin,
  publicUser,
  findUserByEmail,
  normalizeEmail,
  isValidEmail,
};
