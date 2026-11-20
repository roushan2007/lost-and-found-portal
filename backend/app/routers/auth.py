from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import User, UserSession
from ..schemas import AuthResponse, CurrentUserResponse, LoginRequest, RegisterRequest, UserPublic
from ..security import (
    SESSION_COOKIE_NAME,
    clear_session_cookie,
    create_session,
    get_current_user,
    hash_password,
    require_trusted_origin,
    set_session_cookie,
    token_digest,
    utc_now_naive,
    verify_password,
    verify_unknown_user_password,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _public_user(user: User) -> UserPublic:
    return UserPublic(id=user.id, email=user.email, full_name=user.full_name, role=user.role)


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    require_trusted_origin(request)
    email = str(payload.email).strip().casefold()
    existing_user = db.query(User.id).filter(func.lower(User.email) == email).first()
    if existing_user:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with that email already exists")

    user = User(
        email=email,
        full_name=payload.full_name.strip(),
        hashed_password=hash_password(payload.password),
        role="user",
    )
    db.add(user)
    try:
        db.flush()
        session, raw_token, csrf_token = create_session(user)
        db.add(session)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with that email already exists")

    set_session_cookie(response, raw_token)
    return AuthResponse(user=_public_user(user), csrf_token=csrf_token)


@router.post("/login", response_model=AuthResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    require_trusted_origin(request)
    email = str(payload.email).strip().casefold()
    user = db.query(User).filter(func.lower(User.email) == email).first()
    if not user:
        verify_unknown_user_password(payload.password)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect email or password")
    if not verify_password(payload.password, user.hashed_password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect email or password")
    if user.role not in {"user", "admin"}:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect email or password")

    session, raw_token, csrf_token = create_session(user)
    db.add(session)
    db.commit()
    set_session_cookie(response, raw_token)
    return AuthResponse(user=_public_user(user), csrf_token=csrf_token)


@router.get("/me", response_model=CurrentUserResponse)
def current_user(
    request: Request,
    user: User = Depends(get_current_user),
):
    raw_token = request.cookies.get(SESSION_COOKIE_NAME, "")
    from ..security import csrf_token_for_session

    return CurrentUserResponse(user=_public_user(user), csrf_token=csrf_token_for_session(raw_token))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    raw_token = request.cookies.get(SESSION_COOKIE_NAME, "")
    session = db.query(UserSession).filter(
        UserSession.token_hash == token_digest(raw_token),
        UserSession.user_id == user.id,
        UserSession.revoked_at.is_(None),
    ).first()
    if session:
        session.revoked_at = utc_now_naive()
        db.commit()
    clear_session_cookie(response)
    response.status_code = status.HTTP_204_NO_CONTENT
    return response
