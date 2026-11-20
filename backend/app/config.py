import os


def allowed_origins() -> list[str]:
    configured = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5500,http://127.0.0.1:5500")
    return [origin.strip().rstrip("/") for origin in configured.split(",") if origin.strip()]


APP_ENV = os.getenv("APP_ENV", "development").strip().lower()
SESSION_COOKIE_SECURE = os.getenv("SESSION_COOKIE_SECURE", "false").strip().lower() == "true"
SESSION_COOKIE_NAME = os.getenv(
    "SESSION_COOKIE_NAME",
    "__Host-lf_session" if SESSION_COOKIE_SECURE else "lf_session",
)
SESSION_COOKIE_SAMESITE = os.getenv("SESSION_COOKIE_SAMESITE", "lax").strip().lower()
SESSION_TTL_MINUTES = int(os.getenv("SESSION_TTL_MINUTES", "480"))

if SESSION_TTL_MINUTES < 1:
    raise RuntimeError("SESSION_TTL_MINUTES must be at least 1")
if APP_ENV == "production" and not SESSION_COOKIE_SECURE:
    raise RuntimeError("SESSION_COOKIE_SECURE=true is required when APP_ENV=production")
if SESSION_COOKIE_SAMESITE not in {"lax", "strict", "none"}:
    raise RuntimeError("SESSION_COOKIE_SAMESITE must be Lax, Strict, or None")
if SESSION_COOKIE_SAMESITE == "none" and not SESSION_COOKIE_SECURE:
    raise RuntimeError("SESSION_COOKIE_SECURE=true is required when SESSION_COOKIE_SAMESITE=None")
