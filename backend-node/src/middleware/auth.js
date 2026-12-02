const { tokenDigest, csrfTokenForSession, safeTokenEqual } = require("../security/session");
const { HttpError } = require("../utils/httpError");

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function createAuthMiddleware({ prisma, config }) {
  async function authenticate(req, res, next) {
    try {
      const rawToken = req.cookies?.[config.cookieName];
      if (!rawToken) throw new HttpError(401, "Authentication required");

      const session = await prisma.userSession.findFirst({
        where: {
          tokenHash: tokenDigest(rawToken),
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        include: {
          user: { select: { id: true, email: true, fullName: true, role: true } },
        },
      });

      if (!session?.user || !["user", "admin"].includes(session.user.role)) {
        throw new HttpError(401, "Authentication required");
      }

      if (!SAFE_METHODS.has(req.method)) {
        requireTrustedOrigin(req, config);
        const supplied = req.get("X-CSRF-Token") || "";
        if (!safeTokenEqual(supplied, csrfTokenForSession(rawToken))) {
          throw new HttpError(403, "CSRF validation failed");
        }
      }

      req.currentUser = session.user;
      req.currentSession = session;
      next();
    } catch (error) {
      next(error);
    }
  }

  function requireAdmin(req, res, next) {
    if (req.currentUser?.role !== "admin") {
      return next(new HttpError(403, "Administrator access required"));
    }
    return next();
  }

  // Public item details may be requested without a session. If a cookie is
  // present, still validate it so a stale/invalid session cannot be treated
  // as an anonymous request when checking access to an unapproved report.
  function optionalAuthenticate(req, res, next) {
    if (!req.cookies?.[config.cookieName]) return next();
    return authenticate(req, res, next);
  }

  return { authenticate, requireAdmin, optionalAuthenticate };
}

function requireTrustedOrigin(req, config) {
  const origin = req.get("Origin");
  if (!origin) return;
  const normalized = origin.replace(/\/$/, "");
  if (!config.allowedOrigins.includes(normalized)) {
    throw new HttpError(403, "Request origin is not allowed");
  }
}

module.exports = { createAuthMiddleware, requireTrustedOrigin, SAFE_METHODS };
