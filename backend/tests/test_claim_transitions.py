import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker

from app.database import Base, initialize_database
from app.models import Claim, Item, User
from app.routers.claims import update_claim_status
from app.schemas import ClaimStatusUpdate


@pytest.fixture
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine, autoflush=False)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def make_claim(db, item_status="found"):
    item = Item(
        title="Test item",
        description="Detailed test item description",
        category="Other",
        status=item_status,
        location="Test Hall",
    )
    db.add(item)
    db.flush()
    claim = Claim(
        item_id=item.id,
        claimant_name="Test Claimant",
        claimant_contact="test@example.edu",
        proof_description="A sufficiently detailed proof description.",
        status="pending",
    )
    db.add(claim)
    db.commit()
    db.refresh(item)
    db.refresh(claim)
    return item, claim


def set_claim_status(db, claim, new_status):
    admin = db.query(User).filter(User.role == "admin").first()
    if admin is None:
        admin = User(email="admin@test.local", full_name="Test Admin", hashed_password="not-used", role="admin")
        db.add(admin)
        db.commit()
    return update_claim_status(
        claim_id=claim.id,
        status_update=ClaimStatusUpdate(status=new_status),
        db=db,
        current_user=admin,
    )


def test_pending_to_rejected_leaves_item_unchanged(db):
    item, claim = make_claim(db, item_status="lost")

    set_claim_status(db, claim, "rejected")

    db.refresh(item)
    db.refresh(claim)
    assert claim.status == "rejected"
    assert claim.previous_item_status is None
    assert item.status == "lost"


def test_pending_to_approved_stores_status_and_marks_item_claimed(db):
    item, claim = make_claim(db, item_status="resolved")

    set_claim_status(db, claim, "approved")

    db.refresh(item)
    db.refresh(claim)
    assert claim.status == "approved"
    assert claim.previous_item_status == "resolved"
    assert item.status == "claimed"


def test_approved_to_rejected_restores_exact_previous_status(db):
    item, claim = make_claim(db, item_status="lost")
    set_claim_status(db, claim, "approved")
    set_claim_status(db, claim, "rejected")

    db.refresh(item)
    db.refresh(claim)
    assert claim.status == "rejected"
    assert claim.previous_item_status == "lost"
    assert item.status == "lost"


def test_rejected_to_approved_and_back_again(db):
    item, claim = make_claim(db, item_status="found")
    set_claim_status(db, claim, "rejected")
    set_claim_status(db, claim, "approved")

    db.refresh(item)
    db.refresh(claim)
    assert claim.status == "approved"
    assert claim.previous_item_status == "found"
    assert item.status == "claimed"

    set_claim_status(db, claim, "rejected")
    db.refresh(item)
    assert item.status == "found"


def test_repeated_approval_and_rejection_are_idempotent(db):
    item, claim = make_claim(db, item_status="lost")
    set_claim_status(db, claim, "approved")
    set_claim_status(db, claim, "approved")

    db.refresh(item)
    db.refresh(claim)
    assert claim.previous_item_status == "lost"
    assert item.status == "claimed"

    set_claim_status(db, claim, "rejected")
    set_claim_status(db, claim, "rejected")
    db.refresh(item)
    assert item.status == "lost"


@pytest.mark.parametrize(
    ("starting_status", "requested_status"),
    [("approved", "pending"), ("rejected", "pending")],
)
def test_invalid_transitions_return_conflict_without_mutation(db, starting_status, requested_status):
    item, claim = make_claim(db)
    set_claim_status(db, claim, starting_status)
    item_status_before = item.status

    with pytest.raises(HTTPException) as exc_info:
        set_claim_status(db, claim, requested_status)

    db.refresh(item)
    db.refresh(claim)
    assert exc_info.value.status_code == 409
    assert item.status == item_status_before
    assert claim.status == starting_status


def test_second_approved_claim_for_item_is_rejected(db):
    item, first_claim = make_claim(db)
    set_claim_status(db, first_claim, "approved")
    second_claim = Claim(
        item_id=item.id,
        claimant_name="Second Claimant",
        claimant_contact="second@example.edu",
        proof_description="A second sufficiently detailed proof.",
        status="pending",
    )
    db.add(second_claim)
    db.commit()

    with pytest.raises(HTTPException) as exc_info:
        set_claim_status(db, second_claim, "approved")

    db.refresh(item)
    db.refresh(second_claim)
    assert exc_info.value.status_code == 409
    assert second_claim.status == "pending"
    assert second_claim.previous_item_status is None
    assert item.status == "claimed"


def test_rejecting_one_approved_claim_keeps_item_claimed_while_another_is_approved(db):
    item, first_claim = make_claim(db)
    second_claim = Claim(
        item_id=item.id,
        claimant_name="Second Claimant",
        claimant_contact="second@example.edu",
        proof_description="A second sufficiently detailed proof.",
        status="approved",
        previous_item_status="found",
    )
    first_claim.status = "approved"
    first_claim.previous_item_status = "found"
    item.status = "claimed"
    db.add(second_claim)
    db.commit()

    set_claim_status(db, first_claim, "rejected")
    db.refresh(item)
    assert item.status == "claimed"

    set_claim_status(db, second_claim, "rejected")
    db.refresh(item)
    assert item.status == "found"


def test_startup_adds_previous_status_column_to_existing_database():
    legacy_engine = create_engine("sqlite:///:memory:")
    with legacy_engine.begin() as connection:
        connection.exec_driver_sql("CREATE TABLE claims (id INTEGER PRIMARY KEY)")

    initialize_database(legacy_engine)
    initialize_database(legacy_engine)

    column_names = {column["name"] for column in inspect(legacy_engine).get_columns("claims")}
    assert "previous_item_status" in column_names
    legacy_engine.dispose()
