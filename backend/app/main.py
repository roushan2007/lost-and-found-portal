import os
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from fastapi import FastAPI, Depends, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session
from sqlalchemy import text

from .config import allowed_origins
from .database import get_db
from .routers import auth_router, items_router, claims_router, matches_router, admin_router
from .schemas import HealthCheckResponse, SeedResponse
from .seed import seed_database
from .services.matching import get_sentence_transformer
from .security import require_admin

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("app.main")

# Static files for uploaded images
UPLOAD_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "uploads"))
os.makedirs(UPLOAD_DIR, exist_ok=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    FastAPI lifespan context manager:
    Preload all-MiniLM-L6-v2 model once when application starts so inference is fast.
    """
    logger.info("Pre-warming Sentence Transformers model (all-MiniLM-L6-v2)...")
    get_sentence_transformer()
    logger.info("AI model loaded and ready for inference.")
    yield


app = FastAPI(
    title="Campus Lost & Found Portal API",
    description="Backend API with AI-powered Semantic Item Matching using Sentence Transformers",
    version="1.0.0",
    lifespan=lifespan
)

# Credentialed browser requests are restricted to explicitly configured frontend origins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount static uploads
app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")

# Register API Routers
app.include_router(items_router, prefix="/api")
app.include_router(claims_router, prefix="/api")
app.include_router(matches_router, prefix="/api")
app.include_router(auth_router, prefix="/api")
app.include_router(admin_router, prefix="/api")


@app.get("/", tags=["General"])
def root():
    """Root entry point providing API metadata."""
    return {
        "name": "Campus Lost & Found Portal API",
        "version": "1.0.0",
        "docs_url": "/docs",
        "health_check": "/api/health",
        "status": "online"
    }


@app.get(
    "/api/health",
    response_model=HealthCheckResponse,
    status_code=status.HTTP_200_OK,
    tags=["General"]
)
def health_check(db: Session = Depends(get_db)):
    """Health check endpoint that tests SQLite database connectivity."""
    db_status = "connected"
    try:
        db.execute(text("SELECT 1"))
    except Exception as e:
        db_status = f"disconnected: {str(e)}"

    return {
        "status": "healthy" if db_status == "connected" else "degraded",
        "database": db_status,
        "timestamp": datetime.now(timezone.utc)
    }


@app.post(
    "/api/seed",
    response_model=SeedResponse,
    status_code=status.HTTP_200_OK,
    tags=["Administration"]
)
def trigger_seed(db: Session = Depends(get_db), current_user=Depends(require_admin)):
    """Idempotently seed the SQLite database with realistic campus lost/found data."""
    return seed_database(db)
