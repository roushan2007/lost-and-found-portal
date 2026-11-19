import re
from difflib import SequenceMatcher
from typing import List, Dict, Any


def tokenize(text: str) -> set:
    if not text:
        return set()
    cleaned = re.sub(r"[^\w\s]", " ", text.lower())
    return {w for w in cleaned.split() if len(w) > 2}


def calculate_match_score(lost_item: Dict[str, Any], found_item: Dict[str, Any]) -> float:
    """
    Calculate confidence match score (0.0 to 100.0) between a lost item and a found item.
    Considers category, title similarity, description keywords, and location match.
    """
    score = 0.0

    # 1. Category Match (Weight: 35%)
    lost_cat = (lost_item.get("category") or "").strip().lower()
    found_cat = (found_item.get("category") or "").strip().lower()
    if lost_cat and found_cat and lost_cat == found_cat:
        score += 35.0

    # 2. Title Similarity (Weight: 30%)
    title_seq = SequenceMatcher(
        None,
        (lost_item.get("title") or "").lower(),
        (found_item.get("title") or "").lower()
    ).ratio()
    score += title_seq * 30.0

    # 3. Location Overlap (Weight: 15%)
    loc_lost = tokenize(lost_item.get("location", ""))
    loc_found = tokenize(found_item.get("location", ""))
    if loc_lost and loc_found:
        loc_overlap = len(loc_lost.intersection(loc_found)) / max(len(loc_lost.union(loc_found)), 1)
        score += loc_overlap * 15.0

    # 4. Description Keyword Overlap (Weight: 20%)
    desc_lost = tokenize(lost_item.get("description", ""))
    desc_found = tokenize(found_item.get("description", ""))
    if desc_lost and desc_found:
        desc_overlap = len(desc_lost.intersection(desc_found)) / max(len(desc_lost.union(desc_found)), 1)
        score += desc_overlap * 20.0

    return round(min(score, 100.0), 1)


def find_potential_matches(target_item: Dict[str, Any], candidate_items: List[Dict[str, Any]], threshold: float = 40.0) -> List[Dict[str, Any]]:
    """
    Find items that match closely with the target item above the given threshold.
    """
    matches = []
    for candidate in candidate_items:
        score = calculate_match_score(target_item, candidate)
        if score >= threshold:
            matches.append({
                "item": candidate,
                "confidence_score": score
            })
    
    matches.sort(key=lambda x: x["confidence_score"], reverse=True)
    return matches
