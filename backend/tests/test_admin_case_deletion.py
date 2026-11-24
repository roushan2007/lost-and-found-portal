import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Claim, Item, User, UserSession
from app.security import hash_password


@pytest.fixture
def deletion_client():
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=test_engine)
    sessions = sessionmaker(autoflush=False, bind=test_engine)

    def override_get_db():
        db = sessions()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)
    try:
        yield client, sessions
    finally:
        client.close()
        app.dependency_overrides.pop(get_db, None)
        test_engine.dispose()


def add_user(sessions, email, role):
    with sessions() as db:
        user = User(
            email=email,
            full_name=email,
            hashed_password=hash_password("a secure test password"),
            role=role,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        return user.id


def sign_in(client, email):
    response = client.post(
        "/api/auth/login",
        headers={"Origin": "http://localhost:3000"},
        json={"email": email, "password": "a secure test password"},
    )
    assert response.status_code == 200
    return response.json()["csrf_token"]


def add_item(sessions, title, item_status, user_id=None):
    with sessions() as db:
        item = Item(
            title=title,
            description=f"Description for {title}.",
            category="Other",
            status=item_status,
            location="Test Hall",
            user_id=user_id,
        )
        db.add(item)
        db.commit()
        db.refresh(item)
        return item.id


def test_admin_deletes_only_selected_resolved_case_and_preserves_unrelated_records(deletion_client):
    client, sessions = deletion_client
    admin_id = add_user(sessions, "admin-delete@example.edu", "admin")
    claimant_id = add_user(sessions, "claimant-delete@example.edu", "user")
    csrf = sign_in(client, "admin-delete@example.edu")

    target_id = add_item(sessions, "Resolved case to delete", "resolved")
    other_resolved_id = add_item(sessions, "Other resolved case", "resolved")
    active_lost_id = add_item(sessions, "Active lost report", "lost", claimant_id)
    active_claimed_id = add_item(sessions, "Active claimed report", "claimed")
    with sessions() as db:
        pending_claim = Claim(
            item_id=active_lost_id,
            user_id=claimant_id,
            claimant_name="Test Claimant",
            claimant_contact="claimant@example.edu",
            proof_description="A unique detail on the test item.",
            status="pending",
        )
        db.add(pending_claim)
        db.commit()
        pending_claim_id = pending_claim.id

    response = client.delete(
        f"/api/admin/items/{target_id}",
        headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf},
    )

    assert response.status_code == 204
    with sessions() as db:
        assert db.get(Item, target_id) is None
        assert db.get(Item, other_resolved_id).status == "resolved"
        assert db.get(Item, active_lost_id).status == "lost"
        assert db.get(Item, active_claimed_id).status == "claimed"
        assert db.get(Claim, pending_claim_id).status == "pending"
        assert {user.id for user in db.query(User).all()} == {admin_id, claimant_id}
        assert db.query(UserSession).filter(UserSession.user_id == admin_id).count() == 1
        assert db.query(Claim).count() == 1


def test_only_admin_can_delete_resolved_cases(deletion_client):
    client, sessions = deletion_client
    item_id = add_item(sessions, "Protected resolved case", "resolved")

    assert client.delete(f"/api/admin/items/{item_id}").status_code == 401

    add_user(sessions, "regular-delete@example.edu", "user")
    csrf = sign_in(client, "regular-delete@example.edu")
    response = client.delete(
        f"/api/admin/items/{item_id}",
        headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf},
    )

    assert response.status_code == 403
    with sessions() as db:
        assert db.get(Item, item_id).status == "resolved"


@pytest.mark.parametrize("item_status", ["lost", "found", "claimed"])
def test_unresolved_cases_cannot_be_deleted(deletion_client, item_status):
    client, sessions = deletion_client
    add_user(sessions, "admin-unresolved@example.edu", "admin")
    csrf = sign_in(client, "admin-unresolved@example.edu")
    item_id = add_item(sessions, f"{item_status} case", item_status)

    response = client.delete(
        f"/api/admin/items/{item_id}",
        headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf},
    )

    assert response.status_code == 409
    with sessions() as db:
        assert db.get(Item, item_id).status == item_status


def test_case_with_claims_cannot_be_deleted_or_cascade_claim_records(deletion_client):
    client, sessions = deletion_client
    add_user(sessions, "admin-claims@example.edu", "admin")
    claimant_id = add_user(sessions, "claimant-claims@example.edu", "user")
    csrf = sign_in(client, "admin-claims@example.edu")
    item_id = add_item(sessions, "Resolved case with pending claim", "resolved")
    with sessions() as db:
        claim = Claim(
            item_id=item_id,
            user_id=claimant_id,
            claimant_name="Test Claimant",
            claimant_contact="claimant@example.edu",
            proof_description="A unique detail on the test item.",
            status="pending",
        )
        db.add(claim)
        db.commit()
        claim_id = claim.id

    response = client.delete(
        f"/api/admin/items/{item_id}",
        headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf},
    )

    assert response.status_code == 409
    with sessions() as db:
        assert db.get(Item, item_id).status == "resolved"
        assert db.get(Claim, claim_id).status == "pending"


def test_deleting_unknown_case_returns_not_found(deletion_client):
    client, sessions = deletion_client
    add_user(sessions, "admin-missing@example.edu", "admin")
    csrf = sign_in(client, "admin-missing@example.edu")

    response = client.delete(
        "/api/admin/items/999999",
        headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf},
    )

    assert response.status_code == 404
