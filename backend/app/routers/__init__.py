"""Routers package for API endpoints"""
from .auth import router as auth_router
from .items import router as items_router
from .claims import router as claims_router
from .matches import router as matches_router
from .admin import router as admin_router

__all__ = ["auth_router", "items_router", "claims_router", "matches_router", "admin_router"]
