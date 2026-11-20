from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Item
from ..schemas import ItemMatchesResponse, GlobalMatchesResponse, MatchDetail
from ..services.matching import find_matches_for_item, find_all_matches
from ..services.matching import MATCH_MIN_SCORE

router = APIRouter(prefix="/matches", tags=["AI Matching"])


@router.get("/", response_model=GlobalMatchesResponse)
def get_global_matches(
    min_score: float = Query(MATCH_MIN_SCORE, ge=0.0, le=100.0, description="Minimum weighted match score (0-100; not a probability)"),
    limit: int = Query(20, ge=1, le=100, description="Maximum number of ranked pairs to return"),
    db: Session = Depends(get_db)
):
    """
    Compare all lost reports against all found reports in the system using Sentence Transformers.
    Returns ranked pairs with semantic similarity, category match, and location signals.
    """
    min_score_val = min_score if isinstance(min_score, (int, float)) else MATCH_MIN_SCORE
    limit_val = limit if isinstance(limit, int) else 20

    lost_items = db.query(Item).filter(Item.status == "lost", Item.is_approved == True).all()
    found_items = db.query(Item).filter(Item.status == "found", Item.is_approved == True).all()

    total_pairs = len(lost_items) * len(found_items)
    if total_pairs == 0:
        return {
            "total_pairs_evaluated": 0,
            "matches_count": 0,
            "matches": []
        }

    matches = find_all_matches(
        lost_items=lost_items,
        found_items=found_items,
        min_score=min_score_val,
        limit=limit_val
    )

    return {
        "total_pairs_evaluated": total_pairs,
        "matches_count": len(matches),
        "matches": matches
    }


@router.get("/{item_id}", response_model=ItemMatchesResponse)
def get_item_matches(
    item_id: int,
    min_score: float = Query(MATCH_MIN_SCORE, ge=0.0, le=100.0, description="Minimum weighted match score (0-100; not a probability)"),
    limit: int = Query(10, ge=1, le=50, description="Maximum matches to return"),
    db: Session = Depends(get_db)
):
    """
    Find best matching opposite-status items for a specific item using AI semantic embedding.
    - If target item is 'lost', compares against all approved 'found' items.
    - If target item is 'found', compares against all approved 'lost' items.
    """
    min_score_val = min_score if isinstance(min_score, (int, float)) else MATCH_MIN_SCORE
    limit_val = limit if isinstance(limit, int) else 10

    target = db.query(Item).filter(Item.id == item_id).first()
    if not target:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Item with ID {item_id} not found"
        )

    target_status = (target.status or "").lower()
    if target_status == "lost":
        opposite_status = "found"
    elif target_status == "found":
        opposite_status = "lost"
    else:
        return {
            "target_item_id": target.id,
            "target_item_title": target.title,
            "target_item_status": target.status,
            "matches_count": 0,
            "matches": [],
        }

    candidates = db.query(Item).filter(
        Item.status == opposite_status,
        Item.is_approved == True,
        Item.id != target.id
    ).all()

    matches = find_matches_for_item(
        target_item=target,
        candidate_items=candidates,
        min_score=min_score_val,
        limit=limit_val
    )

    return {
        "target_item_id": target.id,
        "target_item_title": target.title,
        "target_item_status": target.status,
        "matches_count": len(matches),
        "matches": matches
    }
