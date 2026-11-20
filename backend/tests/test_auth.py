from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Claim, Item, User, UserSession
from app.security import hash_password, token_digest, utc_now_naive, verify_password


@pytest.fixture
def auth_client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    session_factory = sessionmaker(autoflush=False, bind=engine)

    def override_get_db():
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)
    try:
        yield client, session_factory
    finally:
        client.close()
        app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def register(client, email="user@example.edu", password="correct horse battery staple"):
    return client.post(
        "/api/auth/register",
        headers={"Origin": "http://localhost:3000"},
        json={"email": email, "full_name": "Test User", "password": password},
    )


def add_admin(session_factory, email="admin@example.edu", password="admin password 123"):
    with session_factory() as db:
        user = User(
            email=email,
            full_name="Test Administrator",
            hashed_password=hash_password(password),
            role="admin",
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        return user.id


def create_item(client, csrf_token, title="Test item", contact="private@example.edu"):
    return client.post(
        "/api/items/",
        headers={"X-CSRF-Token": csrf_token, "Origin": "http://localhost:3000"},
        json={
            "title": title,
            "description": "A sufficiently detailed item description.",
            "category": "Other",
            "status": "found",
            "location": "Library",
            "contact_info": contact,
        },
    )


def create_claim(client, csrf_token, item_id):
    return client.post(
        "/api/claims/",
        headers={"X-CSRF-Token": csrf_token, "Origin": "http://localhost:3000"},
        json={
            "item_id": item_id,
            "claimant_name": "Test Claimant",
            "claimant_contact": "claimant@example.edu",
            "proof_description": "A distinct and sufficiently detailed ownership mark.",
        },
    )


def test_successful_registration_hashes_password_and_uses_http_only_session(auth_client):
    client, session_factory = auth_client
    response = register(client)

    assert response.status_code == 201
    payload = response.json()
    assert payload["user"]["role"] == "user"
    assert "hashed_password" not in payload
    assert "session" not in payload
    assert payload["csrf_token"]
    cookie = response.cookies.get("lf_session")
    assert cookie
    assert "lf_session" not in response.text

    with session_factory() as db:
        stored_user = db.query(User).filter(User.email == "user@example.edu").one()
        stored_session = db.query(UserSession).filter(UserSession.user_id == stored_user.id).one()
        assert stored_user.hashed_password != "correct horse battery staple"
        assert stored_user.hashed_password.startswith("$argon2id$")
        assert verify_password("correct horse battery staple", stored_user.hashed_password)
        assert stored_session.token_hash == token_digest(cookie)
        assert cookie not in stored_session.token_hash


def test_duplicate_registration_and_self_selected_admin_role_are_rejected(auth_client):
    client, _ = auth_client
    assert register(client).status_code == 201
    duplicate = register(client)
    assert duplicate.status_code == 409

    elevated = client.post(
        "/api/auth/register",
        headers={"Origin": "http://localhost:3000"},
        json={
            "email": "attacker@example.edu",
            "full_name": "Attacker",
            "password": "correct horse battery staple",
            "role": "admin",
        },
    )
    assert elevated.status_code == 422


def test_incorrect_password_is_rejected_with_generic_error(auth_client):
    client, _ = auth_client
    assert register(client).status_code == 201
    client.post("/api/auth/logout", headers={"X-CSRF-Token": client.get("/api/auth/me").json()["csrf_token"]})

    response = client.post(
        "/api/auth/login",
        headers={"Origin": "http://localhost:3000"},
        json={"email": "user@example.edu", "password": "wrong password value"},
    )
    assert response.status_code == 401
    assert response.json()["detail"] == "Incorrect email or password"


def test_unauthenticated_requests_cannot_write_or_access_claim_administration(auth_client):
    client, _ = auth_client
    item_payload = {
        "title": "Anonymous item",
        "description": "A sufficiently detailed item description.",
        "category": "Other",
        "status": "found",
        "location": "Library",
    }
    assert client.post("/api/items/", json=item_payload).status_code == 401
    assert client.post("/api/claims/", json={"item_id": 1}).status_code == 401
    assert client.get("/api/claims/").status_code == 401
    assert client.patch("/api/claims/1/status", json={"status": "approved"}).status_code == 401
    assert client.post("/api/seed").status_code == 401
    assert client.get("/api/auth/me").status_code == 401


def test_user_cannot_review_claims_or_seed_database(auth_client):
    client, _ = auth_client
    csrf = register(client).json()["csrf_token"]
    item = create_item(client, csrf).json()
    claim = create_claim(client, csrf, item["id"]).json()

    assert client.get("/api/claims/").status_code == 403
    assert client.patch(
        f"/api/claims/{claim['id']}/status",
        headers={"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"},
        json={"status": "approved"},
    ).status_code == 403
    assert client.post(
        "/api/seed",
        headers={"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"},
    ).status_code == 403


def test_user_can_access_own_resources_but_public_item_contact_is_redacted(auth_client):
    client, session_factory = auth_client
    csrf = register(client).json()["csrf_token"]
    own_item = create_item(client, csrf).json()
    own_claim = create_claim(client, csrf, own_item["id"]).json()

    public_item = client.get(f"/api/items/{own_item['id']}").json()
    assert public_item["contact_info"] is None
    assert public_item["user_id"] is None
    assert client.get("/api/items/mine").json()[0]["contact_info"] == "private@example.edu"
    assert client.get("/api/claims/mine").json()[0]["id"] == own_claim["id"]
    assert client.get(f"/api/claims/{own_claim['id']}").status_code == 200
    assert client.get("/api/claims/").status_code == 403

    other_client = TestClient(app)
    try:
        other_csrf = register(other_client, "other@example.edu").json()["csrf_token"]
        assert other_client.get("/api/items/mine").json() == []
        assert other_client.get(f"/api/claims/{own_claim['id']}").status_code == 403
        assert other_client.patch(
            f"/api/items/{own_item['id']}",
            headers={"X-CSRF-Token": other_csrf, "Origin": "http://localhost:3000"},
            json={"title": "Attempted takeover"},
        ).status_code == 403
        assert other_client.get(f"/api/items/{own_item['id']}/claims").status_code == 403
    finally:
        other_client.close()


def test_admin_can_review_claim_and_preserved_transition_sets_item_claimed(auth_client):
    client, session_factory = auth_client
    user_csrf = register(client).json()["csrf_token"]
    item = create_item(client, user_csrf).json()
    claim = create_claim(client, user_csrf, item["id"]).json()
    admin_id = add_admin(session_factory)

    client.post("/api/auth/logout", headers={"X-CSRF-Token": user_csrf})
    admin_login = client.post(
        "/api/auth/login",
        headers={"Origin": "http://localhost:3000"},
        json={"email": "admin@example.edu", "password": "admin password 123"},
    )
    assert admin_login.status_code == 200
    admin_csrf = admin_login.json()["csrf_token"]
    assert admin_login.json()["user"]["id"] == admin_id

    listed_claims = client.get("/api/claims/").json()
    assert listed_claims[0]["id"] == claim["id"]
    assert listed_claims[0]["proof_description"] == "A distinct and sufficiently detailed ownership mark."

    reviewed = client.patch(
        f"/api/claims/{claim['id']}/status",
        headers={"X-CSRF-Token": admin_csrf, "Origin": "http://localhost:3000"},
        json={"status": "approved"},
    )
    assert reviewed.status_code == 200
    assert client.get(f"/api/items/{item['id']}").json()["status"] == "claimed"


def test_session_expiration_and_logout_revoke_access(auth_client):
    client, session_factory = auth_client
    response = register(client)
    csrf = response.json()["csrf_token"]
    assert client.get("/api/auth/me").status_code == 200

    with session_factory() as db:
        session = db.query(UserSession).one()
        session.expires_at = utc_now_naive() - timedelta(seconds=1)
        db.commit()
    assert client.get("/api/auth/me").status_code == 401

    client.cookies.clear()
    new_session = register(client, "second@example.edu")
    csrf = new_session.json()["csrf_token"]
    logout = client.post(
        "/api/auth/logout",
        headers={"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"},
    )
    assert logout.status_code == 204
    assert client.get("/api/auth/me").status_code == 401


def test_csrf_and_untrusted_origin_are_rejected(auth_client):
    client, _ = auth_client
    assert register(client).status_code == 201
    assert create_item(client, "missing-csrf").status_code == 403
    assert client.post(
        "/api/items/",
        headers={"X-CSRF-Token": "wrong", "Origin": "http://localhost:3000"},
        json={
            "title": "Bad CSRF item",
            "description": "A sufficiently detailed item description.",
            "category": "Other",
            "status": "found",
            "location": "Library",
        },
    ).status_code == 403
    assert client.post(
        "/api/auth/login",
        headers={"Origin": "https://attacker.invalid"},
        json={"email": "user@example.edu", "password": "correct horse battery staple"},
    ).status_code == 403


def test_user_cannot_change_item_status_or_approval(auth_client):
    client, _ = auth_client
    csrf = register(client).json()["csrf_token"]
    item = create_item(client, csrf).json()
    response = client.patch(
        f"/api/items/{item['id']}",
        headers={"X-CSRF-Token": csrf, "Origin": "http://localhost:3000"},
        json={"status": "resolved"},
    )
    assert response.status_code == 403


def test_invalid_or_missing_csrf_cookie_does_not_allow_admin_action(auth_client):
    client, session_factory = auth_client
    csrf = register(client).json()["csrf_token"]
    item = create_item(client, csrf).json()
    create_claim(client, csrf, item["id"])
    add_admin(session_factory)
    client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf})
    admin_response = client.post(
        "/api/auth/login",
        headers={"Origin": "http://localhost:3000"},
        json={"email": "admin@example.edu", "password": "admin password 123"},
    )
    assert admin_response.status_code == 200
    claim_id = client.get("/api/claims/").json()[0]["id"]
    client.post("/api/auth/logout", headers={"X-CSRF-Token": admin_response.json()["csrf_token"]})

    # A role label or forged CSRF header without a valid session cookie cannot authorize.
    client.cookies.clear()
    assert client.patch(
        f"/api/claims/{claim_id}/status",
        headers={"X-CSRF-Token": admin_response.json()["csrf_token"], "Origin": "http://localhost:3000"},
        json={"status": "approved"},
    ).status_code == 401
