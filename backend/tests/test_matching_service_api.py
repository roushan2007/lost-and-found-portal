from fastapi.testclient import TestClient

from matching_service_api import main as matching_api


SERVICE_TOKEN = "temporary-private-service-token-for-tests-123"


def test_private_health_endpoint_requires_service_token(monkeypatch):
    monkeypatch.setenv("MATCHING_SERVICE_TOKEN", SERVICE_TOKEN)
    monkeypatch.setattr(matching_api.matching, "get_sentence_transformer", lambda: object())

    with TestClient(matching_api.app) as client:
        assert client.get("/internal/health").status_code == 401
        assert client.get("/internal/health", headers={"Authorization": "Bearer wrong"}).status_code == 401
        response = client.get("/internal/health", headers={"Authorization": f"Bearer {SERVICE_TOKEN}"})
        assert response.status_code == 200
        assert response.json() == {"status": "ok", "model": "all-MiniLM-L6-v2"}
        assert client.get("/docs").status_code == 404


def test_item_service_filters_unapproved_candidates_and_delegates_to_active_matcher(monkeypatch):
    monkeypatch.setenv("MATCHING_SERVICE_TOKEN", SERVICE_TOKEN)
    monkeypatch.setattr(matching_api.matching, "get_sentence_transformer", lambda: object())
    calls = []

    def fake_find(target_item, candidate_items, min_score, limit):
        calls.append((target_item, candidate_items, min_score, limit))
        return []

    monkeypatch.setattr(matching_api.matching, "find_matches_for_item", fake_find)
    payload = {
        "target_item": {
            "id": 1, "title": "Lost notebook", "description": "Blue ruled notebook", "category": "Books",
            "status": "lost", "location": "Library", "is_approved": False,
        },
        "candidate_items": [
            {"id": 2, "title": "Found notebook", "description": "Blue notebook", "category": "Books", "status": "found", "location": "Library", "is_approved": True},
            {"id": 3, "title": "Hidden report", "description": "Blue notebook", "category": "Books", "status": "found", "location": "Library", "is_approved": False},
        ],
        "min_score": 57.5,
        "limit": 4,
    }

    with TestClient(matching_api.app) as client:
        response = client.post("/internal/matches/item", json=payload, headers={"Authorization": f"Bearer {SERVICE_TOKEN}"})

    assert response.status_code == 200
    assert response.json() == {"matches_count": 0, "matches": []}
    assert len(calls) == 1
    target, candidates, min_score, limit = calls[0]
    assert target.id == 1 and target.status == "lost"
    assert [candidate.id for candidate in candidates] == [2]
    assert min_score == 57.5
    assert limit == 4


def test_global_service_filters_status_and_approval_before_calling_existing_matcher(monkeypatch):
    monkeypatch.setenv("MATCHING_SERVICE_TOKEN", SERVICE_TOKEN)
    monkeypatch.setattr(matching_api.matching, "get_sentence_transformer", lambda: object())
    calls = []

    def fake_find(lost_items, found_items, min_score, limit):
        calls.append((lost_items, found_items, min_score, limit))
        return []

    monkeypatch.setattr(matching_api.matching, "find_all_matches", fake_find)
    payload = {
        "lost_items": [
            {"id": 1, "title": "Lost", "description": "Description", "category": "Books", "status": "lost", "location": "Library", "is_approved": True},
            {"id": 2, "title": "Hidden", "description": "Description", "category": "Books", "status": "lost", "location": "Library", "is_approved": False},
            {"id": 3, "title": "Wrong status", "description": "Description", "category": "Books", "status": "found", "location": "Library", "is_approved": True},
        ],
        "found_items": [
            {"id": 4, "title": "Found", "description": "Description", "category": "Books", "status": "found", "location": "Library", "is_approved": True},
            {"id": 5, "title": "Hidden", "description": "Description", "category": "Books", "status": "found", "location": "Library", "is_approved": False},
        ],
        "min_score": None,
        "limit": 10,
    }
    with TestClient(matching_api.app) as client:
        response = client.post("/internal/matches/global", json=payload, headers={"Authorization": f"Bearer {SERVICE_TOKEN}"})

    assert response.status_code == 200
    assert len(calls) == 1
    lost, found, min_score, limit = calls[0]
    assert [item.id for item in lost] == [1]
    assert [item.id for item in found] == [4]
    assert min_score == matching_api.matching.MATCH_MIN_SCORE
    assert limit == 10


def test_service_rejects_extra_and_invalid_fields(monkeypatch):
    monkeypatch.setenv("MATCHING_SERVICE_TOKEN", SERVICE_TOKEN)
    monkeypatch.setattr(matching_api.matching, "get_sentence_transformer", lambda: object())
    payload = {
        "target_item": {
            "id": 1, "title": "Lost", "description": "Description", "category": "Books",
            "status": "lost", "location": "Library", "is_approved": True, "contact_info": "private",
        },
        "candidate_items": [],
        "min_score": 50,
        "limit": 10,
    }
    with TestClient(matching_api.app) as client:
        response = client.post("/internal/matches/item", json=payload, headers={"Authorization": f"Bearer {SERVICE_TOKEN}"})
    assert response.status_code == 422

