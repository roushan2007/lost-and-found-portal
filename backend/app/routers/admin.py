from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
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


@router.delete("/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_resolved_case(item_id: int, db: Session = Depends(get_db)):
    """Delete one resolved item only when doing so will preserve all claims."""
    item = db.query(Item).filter(Item.id == item_id).first()
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Case not found")
    if item.status != "resolved":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only resolved cases can be deleted",
        )

    has_claims = db.query(Claim.id).filter(Claim.item_id == item_id).first()
    if has_claims:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This case has associated claims and cannot be deleted without removing claim records",
        )

    db.delete(item)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This case cannot be deleted while related records exist",
        ) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)
