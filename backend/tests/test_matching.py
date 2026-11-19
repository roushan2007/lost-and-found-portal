import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Item
from app.schemas import ItemCreate
from app.routers.items import create_item
from app.routers.matches import get_item_matches, get_global_matches
from app.services.matching import (
    format_item_text,
    compute_location_similarity,
    find_matches_for_item,
    find_all_matches
)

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


# --- 1. Semantic Similarity Discrimination Tests ---

def test_similar_vs_unrelated_descriptions(db):
    """
    Verify genuine semantic discrimination:
    A lost AirPods report must score significantly higher against a found AirPods report
    than against an unrelated item (e.g. umbrella).
    """
    lost_airpods = create_item(
        item_in=ItemCreate(
            title="Apple AirPods Pro",
            description="White wireless earbuds in MagSafe charging case with green silicone lanyard.",
            category="Electronics",
            status="lost",
            location="Library 2nd Floor"
        ),
        db=db
    )

    found_airpods = create_item(
        item_in=ItemCreate(
            title="AirPods Earbuds with Case",
            description="Found white Apple charging case with green cover and lanyard.",
            category="Electronics",
            status="found",
            location="Library 2nd Floor Study Room"
        ),
        db=db
    )

    found_umbrella = create_item(
        item_in=ItemCreate(
            title="Black Rain Umbrella",
            description="Foldable black rain umbrella with wooden curved handle.",
            category="Accessories",
            status="found",
            location="Campus Bus Stop"
        ),
        db=db
    )

    # Compute matches for the lost AirPods
    result = get_item_matches(item_id=lost_airpods["id"], min_score=0.0, limit=10, db=db)
    matches = result["matches"]

    assert len(matches) == 2
    airpods_match = next(m for m in matches if m["found_item_id"] == found_airpods["id"])
    umbrella_match = next(m for m in matches if m["found_item_id"] == found_umbrella["id"])

    # Semantic similarity of genuine match must be high (> 0.70)
    assert airpods_match["semantic_similarity"] > 0.70
    # Semantic similarity of unrelated item must be low (< 0.40)
    assert umbrella_match["semantic_similarity"] < 0.40
    # Final composite score of genuine match must vastly exceed unrelated
    assert airpods_match["final_score"] > umbrella_match["final_score"] + 35.0


# --- 2. Category and Location Signal Tests ---

def test_category_and_location_signals():
    """
    Verify category exact-match and location token overlap contribute distinct signals.
    """
    # Location overlap test
    high_overlap = compute_location_similarity(
        "Library 2nd Floor Silent Study",
        "Library 2nd Floor Desk #14"
    )
    no_overlap = compute_location_similarity(
        "Library 2nd Floor",
        "Sports Complex Swimming Pool"
    )

    assert high_overlap > 0.40
    assert no_overlap == 0.0

    # Format text with missing fields
    assert format_item_text("Keys", None) == "Keys"
    assert format_item_text(None, "Blue water bottle") == "Blue water bottle"
    assert format_item_text(None, None) == "unspecified campus item"


# --- 3. Lost-to-Found and Found-to-Lost Matching Tests ---

def test_lost_to_found_and_found_to_lost_matching(db):
    """
    Verify endpoint matches symmetrically:
    - Querying a lost item searches found candidates.
    - Querying a found item searches lost candidates.
    """
    lost = create_item(
        item_in=ItemCreate(
            title="TI-84 Graphing Calculator",
            description="Black Texas Instruments calculator with yellow slide cover.",
            category="Electronics",
            status="lost",
            location="Math Hall 201"
        ),
        db=db
    )

    found = create_item(
        item_in=ItemCreate(
            title="TI 84 Calculator",
            description="Found scientific graphing calculator in mathematics building.",
            category="Electronics",
            status="found",
            location="Math Hall Room 201"
        ),
        db=db
    )

    # Test lost -> found
    res_lost = get_item_matches(item_id=lost["id"], min_score=30.0, db=db)
    assert res_lost["target_item_id"] == lost["id"]
    assert res_lost["target_item_status"] == "lost"
    assert len(res_lost["matches"]) == 1
    assert res_lost["matches"][0]["found_item_id"] == found["id"]

    # Test found -> lost
    res_found = get_item_matches(item_id=found["id"], min_score=30.0, db=db)
    assert res_found["target_item_id"] == found["id"]
    assert res_found["target_item_status"] == "found"
    assert len(res_found["matches"]) == 1
    assert res_found["matches"][0]["lost_item_id"] == lost["id"]


# --- 4. No Matches & Edge Cases Tests ---

def test_no_matches_available(db):
    """
    Verify safe response when no opposite reports exist or scores are below threshold.
    """
    lost = create_item(
        item_in=ItemCreate(
            title="Silver Fountain Pen",
            description="Vintage metal pen with fine nib.",
            category="Accessories",
            status="lost",
            location="Humanities Quad"
        ),
        db=db
    )

    # Database has zero found items
    res = get_item_matches(item_id=lost["id"], min_score=30.0, db=db)
    assert res["matches_count"] == 0
    assert res["matches"] == []


def test_invalid_item_id_returns_404(db):
    """
    Verify invalid item ID raises a 404 HTTPException.
    """
    with pytest.raises(HTTPException) as excinfo:
        get_item_matches(item_id=999999, db=db)
    assert excinfo.value.status_code == 404
    assert "999999 not found" in excinfo.value.detail


# --- 5. Global Matching Endpoint Tests ---

def test_global_matches_endpoint(db):
    """
    Verify GET /api/matches/ returns ranked pairs across the whole system.
    """
    # Create 2 lost and 2 found items
    create_item(
        item_in=ItemCreate(
            title="Blue Hydro Flask",
            description="32oz water bottle with mountain stickers.",
            category="Accessories",
            status="lost",
            location="Gymnasium"
        ),
        db=db
    )
    create_item(
        item_in=ItemCreate(
            title="Hydro Flask Bottle Blue",
            description="Blue insulated bottle found near basketball court.",
            category="Accessories",
            status="found",
            location="Gymnasium Court"
        ),
        db=db
    )
    create_item(
        item_in=ItemCreate(
            title="Physics Textbook",
            description="University Physics with Modern Physics 14th edition.",
            category="Books",
            status="lost",
            location="Physics Lab"
        ),
        db=db
    )
    create_item(
        item_in=ItemCreate(
            title="Physics Book",
            description="Hardcover Physics volume left on lab bench.",
            category="Books",
            status="found",
            location="Physics Lab Bench"
        ),
        db=db
    )

    res = get_global_matches(min_score=30.0, limit=10, db=db)
    assert res["total_pairs_evaluated"] == 4  # 2 lost * 2 found
    assert res["matches_count"] >= 2

    # Check matches are sorted descending by final score
    scores = [m["final_score"] for m in res["matches"]]
    assert scores == sorted(scores, reverse=True)
