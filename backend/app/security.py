"""Password, session-cookie, and authorization helpers."""
import base64
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request, status
from pwdlib import PasswordHash
from sqlalchemy.orm import Session

from .config import (
    SESSION_COOKIE_NAME,
    SESSION_COOKIE_SECURE,
    SESSION_COOKIE_SAMESITE,
    SESSION_TTL_MINUTES,
    allowed_origins,
)
from .database import get_db
from .models import User, UserSession


CSRF_HEADER_NAME = "X-CSRF-Token"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

_password_hasher = PasswordHash.recommended()
_dummy_password_hash = _password_hasher.hash(secrets.token_urlsafe(24))


def hash_password(password: str) -> str:
    return _password_hasher.hash(password)


def verify_password(password: str, encoded_hash: str) -> bool:
    try:
        return _password_hasher.verify(password, encoded_hash)
    except (ValueError, TypeError):
        return False


def verify_unknown_user_password(password: str) -> None:
    """Perform password-hash work for unknown emails to reduce timing leaks."""
    verify_password(password, _dummy_password_hash)


def utc_now_naive() -> datetime:
    """Return UTC as a naive value for SQLite's timezone-naive DateTime type."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def csrf_token_for_session(raw_session_token: str) -> str:
    digest = hmac.new(
        raw_session_token.encode("utf-8"),
        b"campus-lost-found-csrf-v1",
        hashlib.sha256,
    ).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def create_session(user: User) -> tuple[UserSession, str, str]:
    raw_token = secrets.token_urlsafe(32)
    session = UserSession(
        user_id=user.id,
        token_hash=token_digest(raw_token),
        created_at=utc_now_naive(),
        expires_at=utc_now_naive() + timedelta(minutes=SESSION_TTL_MINUTES),
    )
    return session, raw_token, csrf_token_for_session(raw_token)


def set_session_cookie(response, raw_token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        max_age=SESSION_TTL_MINUTES * 60,
        httponly=True,
        secure=SESSION_COOKIE_SECURE,
        samesite=SESSION_COOKIE_SAMESITE,
        path="/",
    )


def clear_session_cookie(response) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        secure=SESSION_COOKIE_SECURE,
        samesite=SESSION_COOKIE_SAMESITE,
        path="/",
    )


def require_trusted_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    if not origin:
        return
    normalized_origin = origin.rstrip("/")
    allowed = set(allowed_origins())
    if normalized_origin not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Request origin is not allowed",
        )


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    raw_token = request.cookies.get(SESSION_COOKIE_NAME)
    if not raw_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")

    session = db.query(UserSession).filter(
        UserSession.token_hash == token_digest(raw_token),
        UserSession.revoked_at.is_(None),
        UserSession.expires_at > utc_now_naive(),
    ).first()
    if not session or not session.user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")

    require_trusted_origin(request) if request.method not in SAFE_METHODS else None
    if request.method not in SAFE_METHODS:
        supplied_csrf = request.headers.get(CSRF_HEADER_NAME, "")
        expected_csrf = csrf_token_for_session(raw_token)
        if not supplied_csrf or not hmac.compare_digest(supplied_csrf, expected_csrf):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="CSRF validation failed")

    if session.user.role not in {"user", "admin"}:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    return session.user


def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Administrator access required")
    return current_user
