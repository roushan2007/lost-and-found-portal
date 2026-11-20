from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session
from sqlalchemy import desc

from ..database import get_db
from ..models import Claim, Item, User
from ..schemas import ClaimCreate, ClaimStatusUpdate, ClaimResponse
from ..security import get_current_user, require_admin

router = APIRouter(prefix="/claims", tags=["Claims"])


def _claim_to_response(claim: Claim, include_sensitive: bool = False) -> dict:
    response = {
        "id": claim.id,
        "item_id": claim.item_id,
        "item_title": claim.item.title if claim.item else None,
        "user_id": claim.user_id if include_sensitive else None,
        "claimant_name": claim.claimant_name,
        "claimant_contact": claim.claimant_contact,
        "status": claim.status,
        "created_at": claim.created_at,
        "updated_at": claim.updated_at
    }
    response["proof_description"] = claim.proof_description if include_sensitive else None
    return response


@router.get("/", response_model=List[ClaimResponse], dependencies=[Depends(require_admin)])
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
    return [_claim_to_response(c, include_sensitive=True) for c in claims]


@router.get("/mine", response_model=List[ClaimResponse])
def list_my_claims(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    claims = db.query(Claim).filter(Claim.user_id == current_user.id).order_by(desc(Claim.created_at)).all()
    return [_claim_to_response(claim, include_sensitive=True) for claim in claims]


@router.get("/{claim_id}", response_model=ClaimResponse)
def get_claim(
    claim_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get a specific claim by ID."""
    claim = db.query(Claim).filter(Claim.id == claim_id).first()
    if not claim:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Claim with ID {claim_id} not found"
        )
    if current_user.role != "admin" and claim.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You may only access your own claims")
    return _claim_to_response(claim, include_sensitive=True)


@router.post("/", response_model=ClaimResponse, status_code=status.HTTP_201_CREATED)
def submit_claim(
    claim_in: ClaimCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Submit an ownership claim for a lost/found item."""
    item = db.query(Item).filter(Item.id == claim_in.item_id).first()
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Target item with ID {claim_in.item_id} does not exist"
        )

    claim = Claim(
        item_id=claim_in.item_id,
        user_id=current_user.id,
        claimant_name=claim_in.claimant_name.strip(),
        claimant_contact=claim_in.claimant_contact.strip(),
        proof_description=claim_in.proof_description.strip(),
        status="pending"
    )
    db.add(claim)
    db.commit()
    db.refresh(claim)
    return _claim_to_response(claim, include_sensitive=True)


@router.patch("/{claim_id}/status", response_model=ClaimResponse)
def update_claim_status(
    claim_id: int,
    status_update: ClaimStatusUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """Review and update the status of a claim (Approve / Reject / Pending)."""
    claim = db.query(Claim).filter(Claim.id == claim_id).first()
    if not claim:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Claim with ID {claim_id} not found"
        )

    current_status = claim.status
    requested_status = status_update.status

    # Repeating the current status is safe and must not overwrite the saved
    # pre-approval item status.
    if requested_status == current_status:
        return _claim_to_response(claim, include_sensitive=True)

    allowed_transitions = {
        ("pending", "approved"),
        ("pending", "rejected"),
        ("approved", "rejected"),
        ("rejected", "approved"),
    }
    if (current_status, requested_status) not in allowed_transitions:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot change claim status from '{current_status}' to '{requested_status}'"
        )

    item = claim.item
    if requested_status == "approved":
        if item is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="The item associated with this claim no longer exists"
            )

        other_approved_claim = db.query(Claim.id).filter(
            Claim.item_id == claim.item_id,
            Claim.status == "approved",
            Claim.id != claim.id
        ).first()
        if other_approved_claim:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Another claim for this item is already approved"
            )

        # Capture the exact status for this approval cycle. On reapproval,
        # this records the item's current restored/managed status anew.
        claim.previous_item_status = item.status
        item.status = "claimed"
    elif current_status == "approved" and requested_status == "rejected":
        if item is None or claim.previous_item_status is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot safely reject this approved claim because its previous item status is unknown"
            )
        other_approved_claim = db.query(Claim.id).filter(
            Claim.item_id == claim.item_id,
            Claim.status == "approved",
            Claim.id != claim.id
        ).first()
        if not other_approved_claim:
            item.status = claim.previous_item_status

    claim.status = requested_status

    db.commit()
    db.refresh(claim)
    return _claim_to_response(claim, include_sensitive=True)
