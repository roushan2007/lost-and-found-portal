import os
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker
from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./lost_and_found.db")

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
