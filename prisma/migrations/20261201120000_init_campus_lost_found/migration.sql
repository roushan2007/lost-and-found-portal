-- Initial Campus Lost & Found Portal schema.
-- The normalized-email preflight is read-only and runs before its expression index.

CREATE SCHEMA IF NOT EXISTS "public";

CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "full_name" VARCHAR(100) NOT NULL,
    "hashed_password" VARCHAR(255) NOT NULL,
    "role" VARCHAR(20) DEFAULT 'user',
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "user_sessions" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(6) NOT NULL,
    "revoked_at" TIMESTAMP(6),
    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "items" (
    "id" SERIAL NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "description" TEXT NOT NULL,
    "category" VARCHAR(50) NOT NULL,
    "status" VARCHAR(20) DEFAULT 'lost',
    "location" VARCHAR(150) NOT NULL,
    "date_event" VARCHAR(50),
    "image_url" VARCHAR(255),
    "contact_info" VARCHAR(150),
    "user_id" INTEGER,
    "is_approved" BOOLEAN DEFAULT true,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "claims" (
    "id" SERIAL NOT NULL,
    "item_id" INTEGER NOT NULL,
    "user_id" INTEGER,
    "claimant_name" VARCHAR(100) NOT NULL,
    "claimant_contact" VARCHAR(150) NOT NULL,
    "proof_description" TEXT NOT NULL,
    "status" VARCHAR(20) DEFAULT 'pending',
    "previous_item_status" VARCHAR(20),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "claims_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ix_users_email" ON "users"("email");

-- Same semantics as the separately reviewed manual SQL. This preflight reads
-- normalized values only; it does not disclose or rewrite email addresses.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.users
    GROUP BY lower(trim(email))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot create uq_users_email_lower: duplicate values exist after lower(trim(email))';
  END IF;
END
$$;

CREATE UNIQUE INDEX "uq_users_email_lower"
  ON public.users (lower(trim(email)));

CREATE UNIQUE INDEX "uq_user_sessions_token_hash" ON "user_sessions"("token_hash");
CREATE INDEX "ix_user_sessions_user_id" ON "user_sessions"("user_id");
CREATE INDEX "ix_user_sessions_expires_at" ON "user_sessions"("expires_at");

CREATE INDEX "ix_items_title" ON "items"("title");
CREATE INDEX "ix_items_category" ON "items"("category");
CREATE INDEX "ix_items_status" ON "items"("status");

CREATE INDEX "ix_claims_item_id_status" ON "claims"("item_id", "status");
CREATE INDEX "ix_claims_user_id_created_at" ON "claims"("user_id", "created_at");
CREATE INDEX "ix_claims_status_created_at" ON "claims"("status", "created_at");
CREATE INDEX "ix_claims_created_at" ON "claims"("created_at");

ALTER TABLE "user_sessions"
  ADD CONSTRAINT "user_sessions_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "items"
  ADD CONSTRAINT "items_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "claims"
  ADD CONSTRAINT "claims_item_id_fkey"
  FOREIGN KEY ("item_id") REFERENCES "items"("id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "claims"
  ADD CONSTRAINT "claims_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;
