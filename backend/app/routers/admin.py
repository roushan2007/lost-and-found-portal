from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Claim, Item
from ..schemas import AdminStatisticsResponse
from ..security import require_admin

router = APIRouter(prefix="/admin", tags=["Administration"], dependencies=[Depends(require_admin)])


@router.get("/stats", response_model=AdminStatisticsResponse)
def get_admin_statistics(db: Session = Depends(get_db)):
    """Return live counts from persisted item and claim records for administrators."""
    item_count = func.count(Item.id)
    item_rows = db.query(Item.status, item_count).group_by(Item.status).all()
    item_counts = {str(item_status or "").lower(): int(count) for item_status, count in item_rows}

    pending_claims = int(
        db.query(func.count(Claim.id)).filter(Claim.status == "pending").scalar() or 0
    )
    return {
        "total_items": sum(item_counts.values()),
        "lost_items": item_counts.get("lost", 0),
        "found_items": item_counts.get("found", 0),
        "claimed_items": item_counts.get("claimed", 0),
        "resolved_items": item_counts.get("resolved", 0),
        "pending_claims": pending_claims,
    }
