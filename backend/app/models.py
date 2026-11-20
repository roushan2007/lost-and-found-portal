from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey, Boolean, Index, text
from sqlalchemy.orm import relationship
from .database import Base


def utc_now():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (Index("uq_users_email_lower", text("lower(trim(email))"), unique=True),)

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), unique=True, index=True, nullable=False)
    full_name = Column(String(100), nullable=False)
    hashed_password = Column(String(255), nullable=False)
    role = Column(String(20), nullable=False, default="user")  # 'user' or 'admin'
    created_at = Column(DateTime, default=utc_now)

    items = relationship("Item", back_populates="reporter")
    claims = relationship("Claim", back_populates="claimant")
    sessions = relationship("UserSession", back_populates="user", cascade="all, delete-orphan")


class UserSession(Base):
    __tablename__ = "user_sessions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    created_at = Column(DateTime, nullable=False, default=utc_now)
    expires_at = Column(DateTime, nullable=False, index=True)
    revoked_at = Column(DateTime, nullable=True)

    user = relationship("User", back_populates="sessions")


class Item(Base):
    __tablename__ = "items"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(150), index=True, nullable=False)
    description = Column(Text, nullable=False)
    category = Column(String(50), index=True, nullable=False)  # Electronics, ID Card, Books, Accessories, Clothing, Keys, Other
    status = Column(String(20), index=True, default="lost")  # 'lost', 'found', 'claimed', 'resolved'
    location = Column(String(150), nullable=False)  # e.g., Library 2nd Floor, Canteen, Block B Lab
    date_event = Column(String(50), nullable=True)  # Date item was lost or found
    image_url = Column(String(255), nullable=True)
    contact_info = Column(String(150), nullable=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    is_approved = Column(Boolean, default=True)
    created_at = Column(DateTime, default=utc_now)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)

    reporter = relationship("User", back_populates="items")
    claims = relationship("Claim", back_populates="item", cascade="all, delete-orphan")


class Claim(Base):
    __tablename__ = "claims"

    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(Integer, ForeignKey("items.id"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    claimant_name = Column(String(100), nullable=False)
    claimant_contact = Column(String(150), nullable=False)
    proof_description = Column(Text, nullable=False)  # Identification proofs, distinct marks, serial numbers
    status = Column(String(20), default="pending")  # 'pending', 'approved', 'rejected'
    previous_item_status = Column(String(20), nullable=True)
    created_at = Column(DateTime, default=utc_now)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)

    item = relationship("Item", back_populates="claims")
    claimant = relationship("User", back_populates="claims")
