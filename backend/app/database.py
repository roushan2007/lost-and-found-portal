import os
from pathlib import Path

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import declarative_base, sessionmaker
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent

# Always load the backend's configuration file, regardless of the shell's
# working directory.
load_dotenv(BACKEND_DIR / ".env")


def resolve_database_url(database_url: str) -> str:
    """Resolve relative SQLite file paths from backend/, never from cwd."""
    url = make_url(database_url)
    database = url.database

    # Keep SQLite memory databases and URI filenames intact.
    if (
        url.get_backend_name() != "sqlite"
        or database in (None, "", ":memory:")
        or database.startswith("file:")
    ):
        return database_url

    database_path = Path(database)
    if not database_path.is_absolute():
        database_path = BACKEND_DIR / database_path

    return url.set(database=database_path.resolve().as_posix()).render_as_string(
        hide_password=False
    )

DEFAULT_DATABASE_URL = f"sqlite:///{(PROJECT_ROOT / 'lost_and_found.db').as_posix()}"
DATABASE_URL = resolve_database_url(os.getenv("DATABASE_URL", DEFAULT_DATABASE_URL))

# For SQLite, check_same_thread needs to be False for FastAPI multi-threaded requests
connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(DATABASE_URL, connect_args=connect_args)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def initialize_database(target_engine=engine):
    """Compatibility helper for isolated tests and local scratch databases."""
    Base.metadata.create_all(bind=target_engine)

    inspector = inspect(target_engine)
    if "claims" in inspector.get_table_names() and "previous_item_status" not in {
        column["name"] for column in inspector.get_columns("claims")
    }:
        with target_engine.begin() as connection:
            connection.execute(text(
                "ALTER TABLE claims ADD COLUMN previous_item_status VARCHAR(20)"
            ))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
