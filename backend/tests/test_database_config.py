from pathlib import Path

import pytest
from sqlalchemy.engine import make_url

from app.database import BACKEND_DIR, DATABASE_URL, PROJECT_ROOT, engine, resolve_database_url


def test_configured_database_url_targets_the_project_root_database():
    expected_path = (PROJECT_ROOT / "lost_and_found.db").resolve()
    resolved_url = make_url(DATABASE_URL)

    assert resolved_url.get_backend_name() == "sqlite"
    assert Path(resolved_url.database) == expected_path
    assert engine.url == resolved_url


@pytest.mark.parametrize(
    ("relative_url", "expected_path"),
    [
        ("sqlite:///../lost_and_found.db", PROJECT_ROOT / "lost_and_found.db"),
        ("sqlite:///./local-test.db", BACKEND_DIR / "local-test.db"),
    ],
)
def test_relative_sqlite_paths_are_independent_of_working_directory(
    relative_url, expected_path, monkeypatch
):
    # Use a different, existing directory without creating a temporary database.
    monkeypatch.chdir(PROJECT_ROOT)

    resolved_url = resolve_database_url(relative_url)

    assert Path(make_url(resolved_url).database) == expected_path.resolve()


@pytest.mark.parametrize(
    "memory_url",
    ["sqlite://", "sqlite:///:memory:", "sqlite+pysqlite:///:memory:"],
)
def test_in_memory_sqlite_urls_are_preserved(memory_url):
    assert resolve_database_url(memory_url) == memory_url


def test_absolute_sqlite_path_is_preserved():
    absolute_path = (PROJECT_ROOT / "absolute-test.db").resolve()
    absolute_url = f"sqlite:///{absolute_path.as_posix()}"

    resolved_url = resolve_database_url(absolute_url)

    assert Path(make_url(resolved_url).database) == absolute_path
