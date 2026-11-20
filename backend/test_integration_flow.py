"""HTTP integration flow against an isolated, locally started FastAPI server."""
import json
import http.cookiejar
import socket
from threading import Thread
import time
import urllib.error
import urllib.request

import pytest
import uvicorn
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import User
from app.security import hash_password


def _free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture(scope="module")
def live_api():
    port = _free_port()
    base_url = f"http://127.0.0.1:{port}"
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    test_sessions = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_get_db():
        session = test_sessions()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    server_thread = Thread(target=server.run, daemon=True)
    server_thread.start()
    try:
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            if not server_thread.is_alive():
                raise RuntimeError("FastAPI integration server stopped before becoming ready")
            try:
                with urllib.request.urlopen(f"{base_url}/api/health", timeout=2) as response:
                    if response.status == 200:
                        yield base_url, test_sessions
                        return
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                time.sleep(0.5)
        raise RuntimeError("FastAPI integration server did not become ready")
    finally:
        server.should_exit = True
        server_thread.join(timeout=15)
        app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def _request(base_url, path, data=None, method="GET", opener=None, csrf_token=None):
    body = json.dumps(data).encode("utf-8") if data is not None else None
    headers = {"Content-Type": "application/json", "Origin": "http://127.0.0.1:3000"}
    if csrf_token:
        headers["X-CSRF-Token"] = csrf_token
    request = urllib.request.Request(
        f"{base_url}/api{path}",
        data=body,
        headers=headers,
        method=method,
    )
    response_opener = opener or urllib.request.build_opener()
    with response_opener.open(request, timeout=20) as response:
        return response.status, json.loads(response.read().decode("utf-8"))


def test_stage4_full_http_flow(live_api):
    """Exercise report, browse, matching, claim persistence and combined status filter."""
    base_url, test_sessions = live_api
    cookie_jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookie_jar))
    _, registration = _request(base_url, "/auth/register", {
        "email": "integration-user@example.edu",
        "full_name": "Integration User",
        "password": "integration password 123",
    }, "POST", opener)
    csrf = registration["csrf_token"]
    _, lost = _request(base_url, "/items/", {
        "title": "Red Nike Gym Duffle Bag",
        "description": "Medium red duffle bag with white swoosh and lifting straps.",
        "category": "Other",
        "status": "lost",
        "location": "Campus Recreation Center Locker Room",
        "date_event": "2026-11-19",
        "contact_info": "athlete@campus.edu",
    }, "POST", opener, csrf)

    _, browse = _request(base_url, "/items/?search=Nike%20Gym%20Duffle", opener=opener)
    assert any(item["id"] == lost["id"] for item in browse)

    _, found = _request(base_url, "/items/", {
        "title": "Nike Red Duffle Bag",
        "description": "Found red duffle bag with gym straps in the locker area.",
        "category": "Other",
        "status": "found",
        "location": "Campus Recreation Center Benches",
        "date_event": "2026-11-19",
        "contact_info": "gym-staff@campus.edu",
    }, "POST", opener, csrf)

    _, matches = _request(base_url, f"/matches/{lost['id']}?min_score=0", opener=opener)
    assert matches["matches_count"] >= 1
    assert matches["matches"][0]["found_item_id"] == found["id"]

    _, claim = _request(base_url, "/claims/", {
        "item_id": found["id"],
        "claimant_name": "Jordan Athlete",
        "claimant_contact": "jordan.athlete@campus.edu",
        "proof_description": "My name is written in black marker on the care tag inside the side zipper.",
    }, "POST", opener, csrf)
    _, item_claims = _request(base_url, "/claims/mine", opener=opener)
    assert len(item_claims) == 1
    assert item_claims[0]["id"] == claim["id"]
    assert item_claims[0]["status"] == "pending"
    assert item_claims[0]["proof_description"] == claim["proof_description"]
    _, still_found = _request(base_url, f"/items/{found['id']}", opener=opener)
    assert still_found["status"] == "found"

    try:
        _request(base_url, "/admin/stats", opener=opener)
        assert False, "regular user unexpectedly accessed administration statistics"
    except urllib.error.HTTPError as error:
        assert error.code == 403

    # A normal user cannot review claims. Create a controlled admin fixture and
    # authenticate before using the existing review endpoint.
    try:
        _request(base_url, f"/claims/{claim['id']}/status", {"status": "rejected"}, "PATCH", opener, csrf)
        assert False, "user unexpectedly reviewed claim"
    except urllib.error.HTTPError as error:
        assert error.code == 403
    with test_sessions() as db:
        db.add(User(email="integration-admin@example.edu", full_name="Integration Admin", role="admin", hashed_password=hash_password("integration admin password 123")))
        db.commit()
    _, admin_auth = _request(base_url, "/auth/login", {"email": "integration-admin@example.edu", "password": "integration admin password 123"}, "POST", opener)
    admin_csrf = admin_auth["csrf_token"]
    _, reviewed = _request(base_url, f"/claims/{claim['id']}/status", {"status": "rejected"}, "PATCH", opener, admin_csrf)
    assert reviewed["status"] == "rejected"

    # Both statuses are returned by the combined status query used by the tab.
    _, resolved = _request(base_url, "/items/", {
        "title": "Resolved Test Item",
        "description": "An item used to verify the combined status filter.",
        "category": "Other",
        "status": "found",
        "location": "Test Hall",
    }, "POST", opener, admin_csrf)
    _request(base_url, f"/items/{found['id']}", {"status": "claimed"}, "PATCH", opener, admin_csrf)
    _request(base_url, f"/items/{resolved['id']}", {"status": "resolved"}, "PATCH", opener, admin_csrf)
    _, filtered = _request(base_url, "/items/?status=claimed%2Cresolved", opener=opener)
    assert any(item["status"] == "resolved" for item in filtered)
    assert any(item["status"] == "claimed" for item in filtered)
    _, stats = _request(base_url, "/admin/stats", opener=opener)
    assert stats == {
        "total_items": 3,
        "lost_items": 1,
        "found_items": 0,
        "claimed_items": 1,
        "resolved_items": 1,
        "pending_claims": 0,
    }
