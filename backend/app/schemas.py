from datetime import datetime, timezone
from typing import Optional, List, Literal
from pydantic import BaseModel, EmailStr, Field, ConfigDict


# Health Check Schema
class HealthCheckResponse(BaseModel):
    status: str
    database: str
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class UserPublic(BaseModel):
    id: int
    email: str
    full_name: str
    role: Literal["user", "admin"]


class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: EmailStr
    full_name: str = Field(..., min_length=2, max_length=100)
    password: str = Field(..., min_length=12, max_length=128)


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: EmailStr
    password: str = Field(..., min_length=1, max_length=128)


class AuthResponse(BaseModel):
    user: UserPublic
    csrf_token: str


class CurrentUserResponse(AuthResponse):
    pass


# Item Schemas
class ItemBase(BaseModel):
    title: str = Field(..., min_length=2, max_length=150, description="Title of the lost or found item")
    description: str = Field(..., min_length=5, description="Detailed item description")
    category: str = Field(..., description="Category like Electronics, Keys, Books, etc.")
    status: str = Field(..., pattern="^(lost|found|claimed|resolved)$", description="Item status")
    location: str = Field(..., description="Campus location where lost or found")
    date_event: Optional[str] = Field(None, description="Date of occurrence (YYYY-MM-DD)")
    contact_info: Optional[str] = Field(None, description="Reporter contact information")
    image_url: Optional[str] = Field(None, description="Image URL or relative path")


class ItemCreate(ItemBase):
    status: str = Field(..., pattern="^(lost|found)$", description="New reports must be lost or found")


class ItemUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=2, max_length=150)
    description: Optional[str] = Field(None, min_length=5)
    category: Optional[str] = None
    status: Optional[str] = Field(None, pattern="^(lost|found|claimed|resolved)$")
    location: Optional[str] = None
    date_event: Optional[str] = None
    contact_info: Optional[str] = None
    image_url: Optional[str] = None
    is_approved: Optional[bool] = None


class ItemResponse(ItemBase):
    id: int
    user_id: Optional[int] = None
    is_approved: bool = True
    claims_count: Optional[int] = 0
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# Claim Schemas
class ClaimBase(BaseModel):
    claimant_name: str = Field(..., min_length=2, max_length=100)
    claimant_contact: str = Field(..., min_length=3, max_length=150)
    proof_description: Optional[str] = Field(None, min_length=10, description="Proof details; withheld from public read responses")


class ClaimCreate(ClaimBase):
    item_id: int
    proof_description: str = Field(..., min_length=10, description="Proof details such as serial number or unique marks")


class ClaimStatusUpdate(BaseModel):
    status: str = Field(..., pattern="^(pending|approved|rejected)$", description="Updated claim status")


class ClaimResponse(ClaimBase):
    id: int
    item_id: int
    item_title: Optional[str] = None
    user_id: Optional[int] = None
    status: str = "pending"
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# AI Matching Schemas
class MatchDetail(BaseModel):
    lost_item_id: int
    found_item_id: int
    lost_item_title: str
    found_item_title: str
    lost_item_category: Optional[str] = None
    found_item_category: Optional[str] = None
    lost_item_location: Optional[str] = None
    found_item_location: Optional[str] = None
    semantic_similarity: float = Field(..., description="Cosine similarity of title and description embeddings (0-1)")
    category_match: bool = Field(..., description="Exact match on category")
    location_similarity: float = Field(..., description="Token overlap on campus location (0-1)")
    final_score: float = Field(..., description="Weighted composite match score (0-100%)")


class ItemMatchesResponse(BaseModel):
    target_item_id: int
    target_item_title: str
    target_item_status: str
    matches_count: int
    matches: List[MatchDetail]


class GlobalMatchesResponse(BaseModel):
    total_pairs_evaluated: int
    matches_count: int
    matches: List[MatchDetail]


# Seed Operation Schema
class SeedResponse(BaseModel):
    status: str
    items_seeded: int
    items_skipped: int
    claims_seeded: int
    claims_skipped: int
    message: str


class AdminStatisticsResponse(BaseModel):
    total_items: int
    lost_items: int
    found_items: int
    claimed_items: int
    resolved_items: int
    pending_claims: int
