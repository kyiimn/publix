-- Match CTS name/login identifier limits and identity uniqueness semantics.
-- Existing duplicate login IDs across companies must be resolved before applying
-- this migration; the new global unique index intentionally rejects them.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "dtp_company" WHERE char_length("name") > 128) THEN
    RAISE EXCEPTION 'DTP company names exceed the CTS limit of 128 characters; shorten them before migration';
  END IF;
  IF EXISTS (SELECT 1 FROM "dtp_dept" WHERE char_length("name") > 128) THEN
    RAISE EXCEPTION 'DTP department names exceed the CTS limit of 128 characters; shorten them before migration';
  END IF;
  IF EXISTS (SELECT 1 FROM "dtp_user" WHERE char_length("login_id") > 128 OR char_length("name") > 128) THEN
    RAISE EXCEPTION 'DTP user login IDs or names exceed the CTS limit of 128 characters; shorten them before migration';
  END IF;
  IF EXISTS (
    SELECT "login_id" FROM "dtp_user"
    GROUP BY "login_id" HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'DTP login IDs are duplicated across companies; make them globally unique before migration';
  END IF;
END $$;

ALTER TABLE "dtp_company"
  ALTER COLUMN "name" TYPE VARCHAR(128);

ALTER TABLE "dtp_dept"
  ALTER COLUMN "name" TYPE VARCHAR(128);

DROP INDEX "dtp_dept_company_uid_name_key";

ALTER TABLE "dtp_user"
  ALTER COLUMN "login_id" TYPE VARCHAR(128),
  ALTER COLUMN "name" TYPE VARCHAR(128);

DROP INDEX "dtp_user_company_uid_login_id_key";
CREATE UNIQUE INDEX "dtp_user_login_id_key" ON "dtp_user"("login_id");

ALTER TABLE "dtp_company_limit"
  ALTER COLUMN "max_users" SET DEFAULT 0;
