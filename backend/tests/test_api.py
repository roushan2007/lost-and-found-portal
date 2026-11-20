import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Item, Claim, User
from app.routers.items import create_item as create_item_route
from app.schemas import ItemCreate, ItemUpdate, ClaimCreate, ClaimStatusUpdate
from app.main import root, health_check, trigger_seed
from app.routers.items import list_items, create_item, get_item, update_item, get_item_claims
from app.routers.claims import list_claims, submit_claim, get_claim, update_claim_status
from app.seed import seed_database


def make_test_user(db, role="user"):
    user = db.query(User).filter(User.role == role).first()
    if user is None:
        user = User(email=f"{role}@test.local", full_name="Test Account", hashed_password="not-used", role=role)
        db.add(user)
        db.commit()
    return user


def create_item(*, item_in, db):
    return create_item_route(item_in=item_in, db=db, current_user=make_test_user(db))

# In-memory SQLite database for isolated test execution
TEST_DATABASE_URL = "sqlite:///:memory:"
test_engine = create_engine(TEST_DATABASE_URL, connect_args={"check_same_thread": False})
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


@pytest.fixture(scope="function")
def db():
    Base.metadata.create_all(bind=test_engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=test_engine)


# --- 1. System & Health Tests ---

def test_root_endpoint():
    """Verify GET / returns application metadata and online status."""
    res = root()
    assert res["name"] == "Campus Lost & Found Portal API"
    assert res["version"] == "1.0.0"
    assert res["status"] == "online"
    assert "docs_url" in res


def test_health_check_endpoint(db):
    """Verify GET /api/health verifies database connectivity."""
    res = health_check(db=db)
    assert res["status"] == "healthy"
    assert res["database"] == "connected"
    assert res["timestamp"] is not None


def test_sqlite_db_connection(db):
    """Verify raw SQLite database query execution."""
    result = db.execute(text("SELECT 1")).scalar()
    assert result == 1


# --- 2. Item Creation, Persistence & Retrieval Tests ---

def test_create_and_retrieve_item(db):
    """Verify storing a lost item in SQLite and reading it back."""
    item_in = ItemCreate(
        title="Dell XPS 15 Charger",
        description="130W USB-C black charger with braided cord",
        category="Electronics",
        status="lost",
        location="Engineering Block C Room 102",
        date_event="2026-11-19",
        contact_info="student@campus.edu"
    )

    created = create_item(item_in=item_in, db=db)
    assert created["id"] is not None
    assert created["title"] == "Dell XPS 15 Charger"
    assert created["status"] == "lost"

    # Query directly from DB to verify persistence
    db_item = db.query(Item).filter(Item.id == created["id"]).first()
    assert db_item is not None
    assert db_item.location == "Engineering Block C Room 102"

    # Query through router endpoint
    fetched = get_item(item_id=created["id"], db=db)
    assert fetched["id"] == created["id"]
    assert fetched["title"] == created["title"]


def test_update_item(db):
    """Verify updating item details and status."""
    item = create_item(
        item_in=ItemCreate(
            title="Winter Scarf",
            description="Red wool knitted scarf",
            category="Clothing",
            status="lost",
            location="Campus Bus Stop",
        ),
        db=db
    )

    update_payload = ItemUpdate(status="resolved", contact_info="retrieved@campus.edu")
    updated = update_item(item_id=item["id"], item_update=update_payload, db=db, current_user=make_test_user(db, "admin"))
    assert updated["status"] == "resolved"
    assert updated["contact_info"] == "retrieved@campus.edu"


# --- 3. Filtering & Search Tests ---

def test_item_filtering(db):
    """Verify filtering items by status, category, location, and search text."""
    # Seed 3 distinct items
    create_item(
        item_in=ItemCreate(
            title="MacBook Air M2",
            description="Silver laptop with stickers",
            category="Electronics",
            status="lost",
            location="Main Library 3rd Floor"
        ),
        db=db
    )
    create_item(
        item_in=ItemCreate(
            title="AirPods Charging Case",
            description="White charging case found on seat",
            category="Electronics",
            status="found",
            location="Main Library 2nd Floor"
        ),
        db=db
    )
    create_item(
        item_in=ItemCreate(
            title="Biology Lab Notebook",
            description="Spiral notebook with lab notes",
            category="Books",
            status="lost",
            location="Science Hall Room 204"
        ),
        db=db
    )

    # Filter by status: lost
    lost_items = list_items(status="lost", db=db)
    assert len(lost_items) == 2

    # Filter by status: found
    found_items = list_items(status="found", db=db)
    assert len(found_items) == 1
    assert found_items[0]["title"] == "AirPods Charging Case"

    # Filter by category: Books
    book_items = list_items(category="Books", db=db)
    assert len(book_items) == 1
    assert book_items[0]["title"] == "Biology Lab Notebook"

    # Filter by location: Library
    library_items = list_items(location="Library", db=db)
    assert len(library_items) == 2

    # Search keyword: 'Silver'
    searched = list_items(search="Silver", db=db)
    assert len(searched) == 1
    assert searched[0]["title"] == "MacBook Air M2"


# --- 4. Claim Submission & Relationship Persistence Tests ---

def test_claim_submission_and_relationship(db):
    """Verify submitting a claim, relationship mapping, and status update."""
    # 1. Create a found item
    item = create_item(
        item_in=ItemCreate(
            title="Gold Wedding Band",
            description="Metallic gold ring with inner engraving found in gym locker",
            category="Accessories",
            status="found",
            location="Campus Recreation Center"
        ),
        db=db
    )

    # 2. Submit a claim
    claim = submit_claim(
        claim_in=ClaimCreate(
            item_id=item["id"],
            claimant_name="Professor Evans",
            claimant_contact="evans@campus.edu",
            proof_description="Engraved with initials 'A&E 2018' on the interior band."
        ),
        db=db,
        current_user=make_test_user(db)
    )
    assert claim["id"] is not None
    assert claim["item_id"] == item["id"]
    assert claim["status"] == "pending"
    assert claim["item_title"] == "Gold Wedding Band"

    # 3. Verify SQLite persistence
    db_claim = db.query(Claim).filter(Claim.id == claim["id"]).first()
    assert db_claim is not None
    assert db_claim.claimant_name == "Professor Evans"
    assert db_claim.item.title == "Gold Wedding Band"

    # 4. Verify relationship query on item
    item_claims = get_item_claims(item_id=item["id"], db=db)
    assert len(item_claims) == 1
    assert item_claims[0]["claimant_name"] == "Professor Evans"

    # 5. Verify claim listing and status filter
    pending_claims = list_claims(status="pending", db=db)
    assert len(pending_claims) == 1

    # 6. Approve claim and verify item status transitions to 'claimed'
    updated_claim = update_claim_status(
        claim_id=claim["id"],
        status_update=ClaimStatusUpdate(status="approved"),
        db=db,
        current_user=make_test_user(db, "admin")
    )
    assert updated_claim["status"] == "approved"

    # Verify item status updated
    refreshed_item = get_item(item_id=item["id"], db=db)
    assert refreshed_item["status"] == "claimed"


# --- 5. Seed Data & Idempotency Tests ---

def test_database_seed_and_idempotency(db):
    """Verify seed populates realistic records and multiple runs produce no duplicates."""
    # First seed execution
    res1 = seed_database(db=db)
    assert res1["status"] == "success"
    assert res1["items_seeded"] == 14
    assert res1["claims_seeded"] == 2
    assert res1["items_skipped"] == 0
    assert res1["claims_skipped"] == 0

    # Verify counts in DB
    total_items = db.query(Item).count()
    total_claims = db.query(Claim).count()
    assert total_items == 14
    assert total_claims == 2

    # Second seed execution (Idempotency test)
    res2 = seed_database(db=db)
    assert res2["status"] == "success"
    assert res2["items_seeded"] == 0
    assert res2["claims_seeded"] == 0
    assert res2["items_skipped"] == 14
    assert res2["claims_skipped"] == 2

    # DB counts must remain strictly unchanged
    assert db.query(Item).count() == 14
    assert db.query(Claim).count() == 2


def test_trigger_seed_api_endpoint(db):
    """Verify POST /api/seed endpoint invokes seed cleanly."""
    res = trigger_seed(db=db, current_user=make_test_user(db, "admin"))
    assert res["status"] == "success"
    assert res["items_seeded"] == 14
