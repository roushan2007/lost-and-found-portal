from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text


def test_versioned_migration_preserves_legacy_records_and_adds_auth_schema():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE users (id INTEGER PRIMARY KEY, email VARCHAR(255) NOT NULL, "
            "full_name VARCHAR(100) NOT NULL, hashed_password VARCHAR(255) NOT NULL, "
            "role VARCHAR(20), created_at DATETIME)"
        )
        connection.exec_driver_sql("CREATE UNIQUE INDEX ix_users_email ON users (email)")
        connection.exec_driver_sql("CREATE INDEX ix_users_id ON users (id)")
        connection.exec_driver_sql(
            "CREATE TABLE items (id INTEGER PRIMARY KEY, title VARCHAR(150) NOT NULL, "
            "description TEXT NOT NULL, category VARCHAR(50) NOT NULL, status VARCHAR(20), "
            "location VARCHAR(150) NOT NULL, date_event VARCHAR(50), image_url VARCHAR(255), "
            "contact_info VARCHAR(150), user_id INTEGER, is_approved BOOLEAN, created_at DATETIME, "
            "updated_at DATETIME, FOREIGN KEY(user_id) REFERENCES users(id))"
        )
        connection.exec_driver_sql(
            "CREATE TABLE claims (id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, user_id INTEGER, "
            "claimant_name VARCHAR(100) NOT NULL, claimant_contact VARCHAR(150) NOT NULL, "
            "proof_description TEXT NOT NULL, status VARCHAR(20), created_at DATETIME, updated_at DATETIME, "
            "FOREIGN KEY(item_id) REFERENCES items(id), FOREIGN KEY(user_id) REFERENCES users(id))"
        )
        connection.exec_driver_sql(
            "INSERT INTO users (id, email, full_name, hashed_password, role) "
            "VALUES (7, 'legacy@example.edu', 'Legacy Admin', 'existing-hash', 'admin')"
        )
        connection.exec_driver_sql(
            "INSERT INTO items (id, title, description, category, status, location, contact_info) "
            "VALUES (12, 'Legacy item', 'Existing description', 'Other', 'claimed', 'Hall', 'private@campus.edu')"
        )
        connection.exec_driver_sql(
            "INSERT INTO claims (id, item_id, claimant_name, claimant_contact, proof_description, status) "
            "VALUES (5, 12, 'Legacy claimant', 'claimant@campus.edu', 'existing proof details', 'approved')"
        )

    config = Config("alembic.ini")
    config.attributes["connection"] = engine.connect()
    try:
        command.upgrade(config, "head")
        with engine.connect() as connection:
            assert connection.execute(text("SELECT id, role FROM users")).one() == (7, "admin")
            assert connection.execute(text("SELECT id, status FROM items")).one() == (12, "claimed")
            assert connection.execute(text("SELECT id, status, previous_item_status FROM claims")).one() == (5, "approved", None)
            assert "user_sessions" in inspect(connection).get_table_names()
            assert "previous_item_status" in {
                column["name"] for column in inspect(connection).get_columns("claims")
            }
    finally:
        config.attributes["connection"].close()
        engine.dispose()
