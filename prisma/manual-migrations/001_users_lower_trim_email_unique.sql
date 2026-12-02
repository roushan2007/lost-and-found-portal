-- Manual PostgreSQL migration artifact; intentionally not part of Prisma's
-- automatically applied migrations and has NOT been executed.
-- Apply only after the users table exists and after checking the duplicate
-- report. This preserves the SQLite expression index semantics without
-- rewriting any existing email values.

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

CREATE UNIQUE INDEX uq_users_email_lower
  ON public.users (lower(trim(email)));
