-- Remove the server-side credential (machine / client_credentials) feature.
-- Data cleanup runs BEFORE column drops. No foreign keys are declared on these
-- tables, but rows are removed child-first (tokens → grants → clients).

DELETE FROM "oauth_token" WHERE "client_uid" IN (SELECT "uid" FROM "oauth_client" WHERE "is_machine" = true);
DELETE FROM "agent_grant" WHERE "client_uid" IN (SELECT "uid" FROM "oauth_client" WHERE "is_machine" = true);
DELETE FROM "oauth_client" WHERE "is_machine" = true;

ALTER TABLE "oauth_client" DROP COLUMN IF EXISTS "client_secret_hash";
ALTER TABLE "oauth_client" DROP COLUMN IF EXISTS "token_auth_method";
ALTER TABLE "oauth_client" DROP COLUMN IF EXISTS "registration_source";
ALTER TABLE "oauth_client" DROP COLUMN IF EXISTS "is_machine";
ALTER TABLE "oauth_client" DROP COLUMN IF EXISTS "created_by_user_uid";
-- `is_use` has no writer after machine-client disable/delete removal; grant revocation is the control.
ALTER TABLE "oauth_client" DROP COLUMN IF EXISTS "is_use";
