import logging
import os
import re
from typing import List, Dict, Any, Optional
import numpy as np
from sentence_transformers import SentenceTransformer
from sklearn.metrics.pairwise import cosine_similarity

logger = logging.getLogger(__name__)

# Global singleton model cache
_model_instance: Optional[SentenceTransformer] = None
MATCH_MIN_SCORE = float(os.getenv("MATCH_MIN_SCORE", "50"))
MATCH_MIN_SEMANTIC_SIMILARITY = float(os.getenv("MATCH_MIN_SEMANTIC_SIMILARITY", "0.40"))

if not 0 <= MATCH_MIN_SCORE <= 100:
    raise RuntimeError("MATCH_MIN_SCORE must be between 0 and 100")
if not 0 <= MATCH_MIN_SEMANTIC_SIMILARITY <= 1:
    raise RuntimeError("MATCH_MIN_SEMANTIC_SIMILARITY must be between 0 and 1")


def get_sentence_transformer(model_name: str = "all-MiniLM-L6-v2") -> SentenceTransformer:
    """
    Load all-MiniLM-L6-v2 once on CPU.
    Subsequent requests reuse the cached singleton in memory.
    Prefers local cached weights for fast, offline operation.
    """
    global _model_instance
    if _model_instance is None:
        logger.info(f"Loading SentenceTransformer '{model_name}' on CPU...")
        try:
            # First attempt loading from local cache for instant offline execution
            _model_instance = SentenceTransformer(model_name, device="cpu", local_files_only=True)
            logger.info(f"Loaded '{model_name}' directly from local cache.")
        except Exception:
            # Fallback to online fetch if not present in local cache
            logger.info(f"Local cache not found for '{model_name}'. Fetching from HuggingFace...")
            _model_instance = SentenceTransformer(model_name, device="cpu")
            logger.info(f"SentenceTransformer '{model_name}' fetched and initialized.")
    return _model_instance


def compute_location_similarity(loc1: Optional[str], loc2: Optional[str]) -> float:
    """
    Calculate Jaccard similarity across normalized campus location tokens.
    e.g. 'Library 2nd Floor Study Room' vs 'Library 2nd Floor Desk 14' -> high overlap.
    """
    if not loc1 or not loc2:
        return 0.0

    tokens1 = {w for w in re.sub(r"[^\w\s]", " ", loc1.lower()).split() if len(w) > 1}
    tokens2 = {w for w in re.sub(r"[^\w\s]", " ", loc2.lower()).split() if len(w) > 1}

    if not tokens1 or not tokens2:
        return 0.0

    intersection = tokens1.intersection(tokens2)
    union = tokens1.union(tokens2)
    return round(len(intersection) / len(union), 4)


def format_item_text(title: Optional[str], description: Optional[str]) -> str:
    """
    Combine title and description for semantic text embedding.
    Handles missing titles or descriptions safely without crashing.
    """
    t = (title or "").strip()
    d = (description or "").strip()

    if t and d:
        return f"{t}. {d}"
    elif t:
        return t
    elif d:
        return d
    return "unspecified campus item"


def calculate_match_signals(lost_item, found_item, semantic_sim: float) -> Dict[str, Any]:
    """
    Calculate composite matching score combining:
    - Semantic Text Similarity (70% weight)
    - Category Exact Match (20% weight)
    - Campus Location Token Overlap (10% weight)
    """
    # 1. Semantic Similarity
    sem_score = max(0.0, min(1.0, float(semantic_sim)))

    # 2. Category Match
    cat_lost = (lost_item.category or "").strip().lower()
    cat_found = (found_item.category or "").strip().lower()
    category_matched = bool(cat_lost and cat_found and cat_lost == cat_found)
    category_score = 1.0 if category_matched else 0.0

    # 3. Location Similarity
    loc_score = compute_location_similarity(lost_item.location, found_item.location)

    # 4. Composite Formula
    # This weighted signal is a ranking aid, not a probability of ownership.
    composite = (0.70 * sem_score) + (0.20 * category_score) + (0.10 * loc_score)
    final_score = round(composite * 100, 2)  # 0.0 to 100.0

    return {
        "lost_item_id": lost_item.id,
        "found_item_id": found_item.id,
        "lost_item_title": lost_item.title,
        "found_item_title": found_item.title,
        "lost_item_category": lost_item.category,
        "found_item_category": found_item.category,
        "lost_item_location": lost_item.location,
        "found_item_location": found_item.location,
        "semantic_similarity": round(sem_score, 4),
        "category_match": category_matched,
        "location_similarity": round(loc_score, 4),
        "final_score": final_score
    }


def are_opposite_statuses(first, second) -> bool:
    statuses = {(getattr(first, "status", None) or "").strip().lower(),
                (getattr(second, "status", None) or "").strip().lower()}
    return statuses == {"lost", "found"}


def are_categories_compatible(first_category: Optional[str], second_category: Optional[str]) -> bool:
    """Different specific categories are incompatible; Other/missing is unspecified."""
    first_value = (first_category or "").strip().casefold()
    second_value = (second_category or "").strip().casefold()
    if not first_value or not second_value or "other" in {first_value, second_value}:
        return True
    return first_value == second_value


def find_matches_for_item(
    target_item,
    candidate_items: list,
    min_score: float = MATCH_MIN_SCORE,
    limit: int = 10
) -> List[Dict[str, Any]]:
    """
    Given a target item (lost or found) and a list of candidates of the opposite status,
    compute AI embeddings and return top ranked matches.
    """
    if not target_item or not candidate_items or (target_item.status or "").lower() not in {"lost", "found"}:
        return []

    candidates = [candidate for candidate in candidate_items
                  if are_opposite_statuses(target_item, candidate)
                  and are_categories_compatible(target_item.category, candidate.category)]
    if not candidates:
        return []

    model = get_sentence_transformer()

    target_text = format_item_text(target_item.title, target_item.description)
    candidate_texts = [format_item_text(c.title, c.description) for c in candidates]

    # Batch embedding generation with L2 normalization
    target_emb = model.encode([target_text], convert_to_numpy=True, normalize_embeddings=True)
    candidate_embs = model.encode(candidate_texts, convert_to_numpy=True, normalize_embeddings=True)

    # Cosine similarities
    sim_matrix = cosine_similarity(target_emb, candidate_embs)[0]

    matches = []
    is_target_lost = (target_item.status or "").lower() == "lost"

    for idx, candidate in enumerate(candidates):
        sem_sim = sim_matrix[idx]
        if float(sem_sim) < MATCH_MIN_SEMANTIC_SIMILARITY:
            continue
        lost_item = target_item if is_target_lost else candidate
        found_item = candidate if is_target_lost else target_item

        details = calculate_match_signals(lost_item, found_item, sem_sim)
        if details["final_score"] >= min_score:
            matches.append(details)

    # Rank by final matching score descending
    matches.sort(key=lambda x: x["final_score"], reverse=True)
    return matches[:limit]


def find_all_matches(
    lost_items: list,
    found_items: list,
    min_score: float = MATCH_MIN_SCORE,
    limit: int = 20
) -> List[Dict[str, Any]]:
    """
    Compare all lost items against all found items using vectorized batch embeddings.
    Returns ranked pairs above the min_score threshold.
    """
    lost_items = [item for item in lost_items if (item.status or "").lower() == "lost"]
    found_items = [item for item in found_items if (item.status or "").lower() == "found"]
    if not lost_items or not found_items:
        return []

    model = get_sentence_transformer()

    lost_texts = [format_item_text(item.title, item.description) for item in lost_items]
    found_texts = [format_item_text(item.title, item.description) for item in found_items]

    # Generate normalized embeddings
    lost_embs = model.encode(lost_texts, convert_to_numpy=True, normalize_embeddings=True)
    found_embs = model.encode(found_texts, convert_to_numpy=True, normalize_embeddings=True)

    # Compute full pairwise cosine similarity matrix: Shape (len(lost), len(found))
    sim_matrix = cosine_similarity(lost_embs, found_embs)

    matches = []
    for i, lost_item in enumerate(lost_items):
        for j, found_item in enumerate(found_items):
            sem_sim = sim_matrix[i, j]
            if float(sem_sim) < MATCH_MIN_SEMANTIC_SIMILARITY:
                continue
            if not are_categories_compatible(lost_item.category, found_item.category):
                continue
            details = calculate_match_signals(lost_item, found_item, sem_sim)
            if details["final_score"] >= min_score:
                matches.append(details)

    # Rank globally by final score descending
    matches.sort(key=lambda x: x["final_score"], reverse=True)
    return matches[:limit]
