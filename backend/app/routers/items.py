import os
import uuid
import shutil
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, status
from sqlalchemy.orm import Session
from sqlalchemy import or_, desc

from ..database import get_db
from ..models import Claim, Item, User
from ..schemas import ItemCreate, ItemUpdate, ItemResponse, ClaimResponse
from ..security import get_current_user, require_admin

router = APIRouter(prefix="/items", tags=["Items"])

UPLOAD_FOLDER = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "uploads"))
os.makedirs(UPLOAD_FOLDER, exist_ok=True)


def _item_to_response(item: Item, include_private: bool = False) -> dict:
    return {
        "id": item.id,
        "title": item.title,
        "description": item.description,
        "category": item.category,
        "status": item.status,
        "location": item.location,
        "date_event": item.date_event,
        "contact_info": item.contact_info if include_private else None,
        "image_url": item.image_url,
        "user_id": item.user_id if include_private else None,
        "is_approved": item.is_approved,
        "claims_count": len(item.claims) if item.claims else 0,
        "created_at": item.created_at,
        "updated_at": item.updated_at
    }


@router.get("/", response_model=List[ItemResponse])
def list_items(
    status: Optional[str] = Query(None, description="Filter by item status: lost, found, claimed, resolved"),
    category: Optional[str] = Query(None, description="Filter by category"),
    location: Optional[str] = Query(None, description="Filter by location keyword"),
    search: Optional[str] = Query(None, description="Search keyword in title, description, or location"),
    limit: int = 50,
    offset: int = 0,
    db: Session = Depends(get_db)
):
    """Retrieve list of reported items with filtering and search."""
    query = db.query(Item).filter(Item.is_approved == True)

    # Normalize values for both FastAPI and direct Python calls
    status_val = status if isinstance(status, str) else None
    category_val = category if isinstance(category, str) else None
    location_val = location if isinstance(location, str) else None
    search_val = search if isinstance(search, str) else None
    limit_val = limit if isinstance(limit, int) else 50
    offset_val = offset if isinstance(offset, int) else 0

    if status_val and status_val.lower() != "all":
        statuses = [value.strip().lower() for value in status_val.split(",") if value.strip()]
        query = query.filter(Item.status.in_(statuses))
    if category_val and category_val.lower() != "all":
        query = query.filter(Item.category == category_val)
    if location_val and location_val.lower() != "all":
        query = query.filter(Item.location.ilike(f"%{location_val}%"))
    if search_val:
        pattern = f"%{search_val}%"
        query = query.filter(
            or_(
                Item.title.ilike(pattern),
                Item.description.ilike(pattern),
                Item.location.ilike(pattern)
            )
        )

    items = query.order_by(desc(Item.created_at)).offset(offset_val).limit(limit_val).all()
    return [_item_to_response(item) for item in items]


@router.get("/mine", response_model=List[ItemResponse])
def list_my_items(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    items = db.query(Item).filter(Item.user_id == current_user.id).order_by(desc(Item.created_at)).all()
    return [_item_to_response(item, include_private=True) for item in items]


@router.get("/{item_id}", response_model=ItemResponse)
def get_item(item_id: int, db: Session = Depends(get_db)):
    """Retrieve details of a specific item by ID."""
    item = db.query(Item).filter(Item.id == item_id).first()
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Item with ID {item_id} not found"
        )
    return _item_to_response(item)


@router.post("/", response_model=ItemResponse, status_code=status.HTTP_201_CREATED)
def create_item(
    item_in: ItemCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create a new lost or found item report."""
    item = Item(
        title=item_in.title.strip(),
        description=item_in.description.strip(),
        category=item_in.category.strip(),
        status=item_in.status.lower(),
        location=item_in.location.strip(),
        date_event=item_in.date_event,
        contact_info=item_in.contact_info,
        image_url=item_in.image_url,
        user_id=current_user.id,
        is_approved=True
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return _item_to_response(item, include_private=True)


@router.post("/upload")
def upload_item_image(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    """Upload photo of lost/found item."""
    allowed_extensions = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in allowed_extensions:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"File extension '{ext}' not allowed. Allowed: {allowed_extensions}"
        )

    filename = f"{uuid.uuid4().hex}{ext}"
    dest_path = os.path.join(UPLOAD_FOLDER, filename)

    with open(dest_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    return {
        "filename": filename,
        "url": f"/uploads/{filename}"
    }


@router.patch("/{item_id}", response_model=ItemResponse)
def update_item(
    item_id: int,
    item_update: ItemUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Update fields of an existing item."""
    item = db.query(Item).filter(Item.id == item_id).first()
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Item with ID {item_id} not found"
        )

    is_admin = current_user.role == "admin"
    if not is_admin and item.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You may only update your own items")

    update_data = item_update.model_dump(exclude_unset=True)
    if not is_admin and {"status", "is_approved"}.intersection(update_data):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only administrators may change item status or approval")
    for field, value in update_data.items():
        setattr(item, field, value)

    db.commit()
    db.refresh(item)
    return _item_to_response(item, include_private=True)


@router.get("/{item_id}/claims", response_model=List[ClaimResponse], dependencies=[Depends(require_admin)])
def get_item_claims(item_id: int, db: Session = Depends(get_db)):
    """Retrieve all claims submitted for a specific item (Relationship traversal)."""
    item = db.query(Item).filter(Item.id == item_id).first()
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Item with ID {item_id} not found"
        )

    return [
        {
            "id": claim.id,
            "item_id": claim.item_id,
            "item_title": item.title,
            "user_id": claim.user_id,
            "claimant_name": claim.claimant_name,
            "claimant_contact": claim.claimant_contact,
            "proof_description": claim.proof_description,
            "status": claim.status,
            "created_at": claim.created_at,
            "updated_at": claim.updated_at
        }
        for claim in item.claims
    ]
