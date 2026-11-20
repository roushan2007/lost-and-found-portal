import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Claim, Item, User
from app.security import hash_password


@pytest.fixture
def stats_client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    sessions = sessionmaker(autoflush=False, bind=engine)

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
        engine.dispose()


def create_account(sessions, role, email):
    with sessions() as db:
        user = User(
            email=email,
            full_name="Statistics Test Account",
            hashed_password=hash_password("secure test password 123"),
            role=role,
        )
        db.add(user)
        db.commit()


def sign_in(client, email):
    return client.post(
        "/api/auth/login",
        headers={"Origin": "http://localhost:3000"},
        json={"email": email, "password": "secure test password 123"},
    )


def test_statistics_require_an_admin_session(stats_client):
    client, sessions = stats_client
    assert client.get("/api/admin/stats").status_code == 401

    create_account(sessions, "user", "regular@example.edu")
    assert sign_in(client, "regular@example.edu").status_code == 200
    assert client.get("/api/admin/stats").status_code == 403


def test_admin_statistics_are_calculated_from_database_records(stats_client):
    client, sessions = stats_client
    create_account(sessions, "admin", "admin@example.edu")
    assert sign_in(client, "admin@example.edu").status_code == 200

    with sessions() as db:
        statuses = ["lost", "lost", "found", "claimed", "resolved"]
        items = []
        for index, item_status in enumerate(statuses):
            item = Item(
                title=f"Statistics item {index}",
                description="Persisted item for a live count test.",
                category="Other",
                status=item_status,
                location="Test Hall",
            )
            db.add(item)
            items.append(item)
        db.flush()
        db.add_all([
            Claim(item_id=items[0].id, claimant_name="Claim One", claimant_contact="one@example.edu", proof_description="Proof details one", status="pending"),
            Claim(item_id=items[2].id, claimant_name="Claim Two", claimant_contact="two@example.edu", proof_description="Proof details two", status="approved"),
        ])
        db.commit()

    response = client.get("/api/admin/stats")
    assert response.status_code == 200
    assert response.json() == {
        "total_items": 5,
        "lost_items": 2,
        "found_items": 1,
        "claimed_items": 1,
        "resolved_items": 1,
        "pending_claims": 1,
    }


def test_empty_database_statistics_are_zero(stats_client):
    client, sessions = stats_client
    create_account(sessions, "admin", "empty-admin@example.edu")
    assert sign_in(client, "empty-admin@example.edu").status_code == 200

    response = client.get("/api/admin/stats")
    assert response.status_code == 200
    assert response.json() == {
        "total_items": 0,
        "lost_items": 0,
        "found_items": 0,
        "claimed_items": 0,
        "resolved_items": 0,
        "pending_claims": 0,
    }
