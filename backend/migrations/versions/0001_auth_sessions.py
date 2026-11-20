"""Add authentication sessions and normalize account roles.

Revision ID: 0001_auth_sessions
Revises:
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect, text

revision = "0001_auth_sessions"
down_revision = None
branch_labels = None
depends_on = None


def _tables():
    return set(inspect(op.get_bind()).get_table_names())


def _indexes(table_name):
    return {index["name"] for index in inspect(op.get_bind()).get_indexes(table_name)}


def upgrade():
    tables = _tables()
    if "users" not in tables:
        op.create_table(
            "users",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("email", sa.String(length=255), nullable=False),
            sa.Column("full_name", sa.String(length=100), nullable=False),
            sa.Column("hashed_password", sa.String(length=255), nullable=False),
            sa.Column("role", sa.String(length=20), nullable=False, server_default="user"),
            sa.Column("created_at", sa.DateTime(), nullable=True),
        )
        tables.add("users")

    if "items" not in tables:
        op.create_table(
            "items",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("title", sa.String(length=150), nullable=False),
            sa.Column("description", sa.Text(), nullable=False),
            sa.Column("category", sa.String(length=50), nullable=False),
            sa.Column("status", sa.String(length=20), nullable=True),
            sa.Column("location", sa.String(length=150), nullable=False),
            sa.Column("date_event", sa.String(length=50), nullable=True),
            sa.Column("image_url", sa.String(length=255), nullable=True),
            sa.Column("contact_info", sa.String(length=150), nullable=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("is_approved", sa.Boolean(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=True),
            sa.Column("updated_at", sa.DateTime(), nullable=True),
        )
        tables.add("items")

    if "claims" not in tables:
        op.create_table(
            "claims",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("item_id", sa.Integer(), sa.ForeignKey("items.id"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("claimant_name", sa.String(length=100), nullable=False),
            sa.Column("claimant_contact", sa.String(length=150), nullable=False),
            sa.Column("proof_description", sa.Text(), nullable=False),
            sa.Column("status", sa.String(length=20), nullable=True),
            sa.Column("previous_item_status", sa.String(length=20), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=True),
            sa.Column("updated_at", sa.DateTime(), nullable=True),
        )
        tables.add("claims")
    elif "previous_item_status" not in {column["name"] for column in inspect(op.get_bind()).get_columns("claims")}:
        op.add_column("claims", sa.Column("previous_item_status", sa.String(length=20), nullable=True))

    if "ix_users_email" not in _indexes("users"):
        op.create_index("ix_users_email", "users", ["email"], unique=True)
    if "ix_users_id" not in _indexes("users"):
        op.create_index("ix_users_id", "users", ["id"], unique=False)

    # Normalize old role names in place; retain every user row and default unknown
    # roles to the least-privileged role. Existing admin accounts remain admins.
    op.get_bind().execute(text(
        "UPDATE users SET role = 'user' "
        "WHERE role IS NULL OR role NOT IN ('user', 'admin')"
    ))

    # Preserve original email values, but enforce case-insensitive uniqueness.
    email_rows = op.get_bind().execute(text("SELECT id, email FROM users")).all()
    seen_emails = {}
    for user_id, email in email_rows:
        normalized = (email or "").strip().casefold()
        previous_id = seen_emails.get(normalized)
        if previous_id is not None and previous_id != user_id:
            raise RuntimeError(
                "Authentication migration stopped: duplicate emails differ only by case/whitespace. "
                "Resolve the duplicates without deleting user records, then rerun the migration."
            )
        seen_emails[normalized] = user_id

    if "uq_users_email_lower" not in _indexes("users"):
        op.create_index(
            "uq_users_email_lower",
            "users",
            [sa.text("lower(trim(email))")],
            unique=True,
        )

    tables = _tables()
    if "user_sessions" not in tables:
        op.create_table(
            "user_sessions",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("token_hash", sa.String(length=64), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("expires_at", sa.DateTime(), nullable=False),
            sa.Column("revoked_at", sa.DateTime(), nullable=True),
            sa.UniqueConstraint("token_hash", name="uq_user_sessions_token_hash"),
        )
        op.create_index("ix_user_sessions_user_id", "user_sessions", ["user_id"], unique=False)
        op.create_index("ix_user_sessions_expires_at", "user_sessions", ["expires_at"], unique=False)


def downgrade():
    # Preserve user records and normalized role values when rolling back.
    if "user_sessions" in _tables():
        op.drop_table("user_sessions")
    if "uq_users_email_lower" in _indexes("users"):
        op.drop_index("uq_users_email_lower", table_name="users")
