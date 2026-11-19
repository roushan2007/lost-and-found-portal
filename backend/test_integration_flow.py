"""HTTP integration flow against an isolated, locally started FastAPI server."""
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

import pytest


def _free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture(scope="module")
def live_api(tmp_path_factory):
    temp_dir = tmp_path_factory.mktemp("stage4-integration")
    port = _free_port()
    db_path = (temp_dir / "integration.db").as_posix()
    log_path = temp_dir / "uvicorn.log"
    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{db_path}"
    env["PYTHONPATH"] = os.pathsep.join(filter(None, [os.getcwd(), env.get("PYTHONPATH", "")]))
    base_url = f"http://127.0.0.1:{port}"

    with log_path.open("w", encoding="utf-8") as log:
        process = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
            cwd=os.path.dirname(__file__),
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        try:
            deadline = time.monotonic() + 120
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    break
                try:
                    with urllib.request.urlopen(f"{base_url}/api/health", timeout=2) as response:
                        if response.status == 200:
                            yield base_url
                            return
                except (urllib.error.URLError, TimeoutError, ConnectionError):
                    time.sleep(0.5)
            log.flush()
            raise RuntimeError(
                f"FastAPI did not become ready (exit={process.poll()}). Server log:\n"
                + log_path.read_text(encoding="utf-8", errors="replace")
            )
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=10)


def _request(base_url, path, data=None, method="GET"):
    body = json.dumps(data).encode("utf-8") if data is not None else None
    request = urllib.request.Request(
        f"{base_url}/api{path}",
        data=body,
        headers={"Content-Type": "application/json"},
        method=method,
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.status, json.loads(response.read().decode("utf-8"))


def test_stage4_full_http_flow(live_api):
    """Exercise report, browse, matching, claim persistence and combined status filter."""
    base_url = live_api
    _, lost = _request(base_url, "/items/", {
        "title": "Red Nike Gym Duffle Bag",
        "description": "Medium red duffle bag with white swoosh and lifting straps.",
        "category": "Other",
        "status": "lost",
        "location": "Campus Recreation Center Locker Room",
        "date_event": "2026-11-19",
        "contact_info": "athlete@campus.edu",
    }, "POST")

    _, browse = _request(base_url, "/items/?search=Nike%20Gym%20Duffle")
    assert any(item["id"] == lost["id"] for item in browse)

    _, found = _request(base_url, "/items/", {
        "title": "Nike Red Duffle Bag",
        "description": "Found red duffle bag with gym straps in the locker area.",
        "category": "Other",
        "status": "found",
        "location": "Campus Recreation Center Benches",
        "date_event": "2026-11-19",
        "contact_info": "gym-staff@campus.edu",
    }, "POST")

    _, matches = _request(base_url, f"/matches/{lost['id']}?min_score=0")
    assert matches["matches_count"] >= 1
    assert matches["matches"][0]["found_item_id"] == found["id"]

    _, claim = _request(base_url, "/claims/", {
        "item_id": found["id"],
        "claimant_name": "Jordan Athlete",
        "claimant_contact": "jordan.athlete@campus.edu",
        "proof_description": "My name is written in black marker on the care tag inside the side zipper.",
    }, "POST")
    _, item_claims = _request(base_url, f"/items/{found['id']}/claims")
    assert len(item_claims) == 1
    assert item_claims[0]["id"] == claim["id"]
    assert item_claims[0]["status"] == "pending"
    assert item_claims[0]["proof_description"] is None
    _, still_found = _request(base_url, f"/items/{found['id']}")
    assert still_found["status"] == "found"

    # Verify the existing admin claim review endpoint updates status without
    # automatically transitioning the item to claimed on submission.
    _, reviewed = _request(base_url, f"/claims/{claim['id']}/status", {"status": "rejected"}, "PATCH")
    assert reviewed["status"] == "rejected"

    # Both statuses are returned by the combined status query used by the tab.
    _request(base_url, "/items/", {
        "title": "Resolved Test Item",
        "description": "An item used to verify the combined status filter.",
        "category": "Other",
        "status": "resolved",
        "location": "Test Hall",
    }, "POST")
    _request(base_url, f"/items/{found['id']}", {"status": "claimed"}, "PATCH")
    _, filtered = _request(base_url, "/items/?status=claimed%2Cresolved")
    assert any(item["status"] == "resolved" for item in filtered)
    assert any(item["status"] == "claimed" for item in filtered)
    assert all(item["status"] in {"claimed", "resolved"} for item in filtered)
