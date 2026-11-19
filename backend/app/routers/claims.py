from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session
from sqlalchemy import desc

from ..database import get_db
from ..models import Claim, Item
from ..schemas import ClaimCreate, ClaimStatusUpdate, ClaimResponse

router = APIRouter(prefix="/claims", tags=["Claims"])


def _claim_to_response(claim: Claim) -> dict:
    return {
        "id": claim.id,
        "item_id": claim.item_id,
        "item_title": claim.item.title if claim.item else None,
        "user_id": claim.user_id,
        "claimant_name": claim.claimant_name,
        "claimant_contact": claim.claimant_contact,
        "status": claim.status,
        "created_at": claim.created_at,
        "updated_at": claim.updated_at
    }


@router.get("/", response_model=List[ClaimResponse])
def list_claims(
    item_id: Optional[int] = Query(None, description="Filter claims by item ID"),
    status: Optional[str] = Query(None, description="Filter by claim status: pending, approved, rejected"),
    db: Session = Depends(get_db)
):
    """List submitted claims with optional filtering."""
    query = db.query(Claim)

    # Normalize values for both FastAPI and direct Python calls
    item_id_val = item_id if isinstance(item_id, int) else None
    status_val = status if isinstance(status, str) else None

    if item_id_val is not None:
        query = query.filter(Claim.item_id == item_id_val)
    if status_val and status_val.lower() != "all":
        query = query.filter(Claim.status == status_val.lower())

    claims = query.order_by(desc(Claim.created_at)).all()
    return [_claim_to_response(c) for c in claims]


@router.get("/{claim_id}", response_model=ClaimResponse)
def get_claim(claim_id: int, db: Session = Depends(get_db)):
    """Get a specific claim by ID."""
    claim = db.query(Claim).filter(Claim.id == claim_id).first()
    if not claim:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Claim with ID {claim_id} not found"
        )
    return _claim_to_response(claim)


@router.post("/", response_model=ClaimResponse, status_code=status.HTTP_201_CREATED)
def submit_claim(claim_in: ClaimCreate, db: Session = Depends(get_db)):
    """Submit an ownership claim for a lost/found item."""
    item = db.query(Item).filter(Item.id == claim_in.item_id).first()
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Target item with ID {claim_in.item_id} does not exist"
        )

    claim = Claim(
        item_id=claim_in.item_id,
        claimant_name=claim_in.claimant_name.strip(),
        claimant_contact=claim_in.claimant_contact.strip(),
        proof_description=claim_in.proof_description.strip(),
        status="pending"
    )
    db.add(claim)
    db.commit()
    db.refresh(claim)
    return _claim_to_response(claim)


@router.patch("/{claim_id}/status", response_model=ClaimResponse)
def update_claim_status(
    claim_id: int,
    status_update: ClaimStatusUpdate,
    db: Session = Depends(get_db)
):
    """Review and update the status of a claim (Approve / Reject / Pending)."""
    claim = db.query(Claim).filter(Claim.id == claim_id).first()
    if not claim:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Claim with ID {claim_id} not found"
        )

    claim.status = status_update.status

    # If claim is approved, mark the associated item as claimed
    if status_update.status == "approved" and claim.item:
        claim.item.status = "claimed"

    db.commit()
    db.refresh(claim)
    return _claim_to_response(claim)
