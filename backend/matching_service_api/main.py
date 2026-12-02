import hmac
import os
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Literal

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

SERVICE_DIR = Path(__file__).resolve().parent
load_dotenv(SERVICE_DIR / ".env")

from app.services import matching  # noqa: E402
from app.schemas import MatchDetail  # noqa: E402


class MatchItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int = Field(gt=0)
    title: str
    description: str
    category: str | None
    status: Literal["lost", "found"]
    location: str | None
    is_approved: bool


class ItemMatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_item: MatchItem
    candidate_items: list[MatchItem] = Field(max_length=10000)
    min_score: float | None = Field(default=None, ge=0, le=100)
    limit: int = Field(default=10, ge=1, le=50)


class GlobalMatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lost_items: list[MatchItem] = Field(max_length=10000)
    found_items: list[MatchItem] = Field(max_length=10000)
    min_score: float | None = Field(default=None, ge=0, le=100)
    limit: int = Field(default=20, ge=1, le=100)


class MatchResponse(BaseModel):
    matches_count: int
    matches: list[MatchDetail]


def require_service_token(authorization: str | None = Header(default=None)) -> None:
    expected_token = os.getenv("MATCHING_SERVICE_TOKEN", "").strip()
    if len(expected_token) < 32:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Matching service is not configured")
    expected = f"Bearer {expected_token}"
    if not authorization or not hmac.compare_digest(authorization, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Service authorization required")


def _to_match_item(item: MatchItem) -> SimpleNamespace:
    return SimpleNamespace(
        id=item.id,
        title=item.title,
        description=item.description,
        category=item.category,
        status=item.status,
        location=item.location,
        is_approved=item.is_approved,
    )


def _minimum_score(requested: float | None) -> float:
    return matching.MATCH_MIN_SCORE if requested is None else requested


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # matching.py caches this model singleton; both API routes reuse it.
    matching.get_sentence_transformer()
    yield


app = FastAPI(
    title="Private Campus Lost & Found Matching Service",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)


@app.get("/internal/health", dependencies=[Depends(require_service_token)])
def health():
    return {"status": "ok", "model": "all-MiniLM-L6-v2"}


@app.post("/internal/matches/item", response_model=MatchResponse, dependencies=[Depends(require_service_token)])
def match_item(request: ItemMatchRequest):
    target = _to_match_item(request.target_item)
    candidates = [_to_match_item(item) for item in request.candidate_items if item.is_approved]
    try:
        matches = matching.find_matches_for_item(
            target_item=target,
            candidate_items=candidates,
            min_score=_minimum_score(request.min_score),
            limit=request.limit,
        )
    except Exception:
        # Do not include request contents or exception details in the service response.
        raise HTTPException(status_code=503, detail="Matching calculation is unavailable") from None
    return {"matches_count": len(matches), "matches": matches}


@app.post("/internal/matches/global", response_model=MatchResponse, dependencies=[Depends(require_service_token)])
def match_global(request: GlobalMatchRequest):
    lost_items = [_to_match_item(item) for item in request.lost_items if item.is_approved and item.status == "lost"]
    found_items = [_to_match_item(item) for item in request.found_items if item.is_approved and item.status == "found"]
    try:
        matches = matching.find_all_matches(
            lost_items=lost_items,
            found_items=found_items,
            min_score=_minimum_score(request.min_score),
            limit=request.limit,
        )
    except Exception:
        raise HTTPException(status_code=503, detail="Matching calculation is unavailable") from None
    return {"matches_count": len(matches), "matches": matches}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=os.getenv("MATCHING_BIND_HOST", "127.0.0.1"), port=int(os.getenv("MATCHING_PORT", "8100")))
