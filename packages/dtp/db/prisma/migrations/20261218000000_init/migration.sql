-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "CompanyRole" AS ENUM ('ADMIN', 'OPERATOR', 'MEMBER');

-- CreateEnum
CREATE TYPE "LogAction" AS ENUM ('CREATE', 'UPDATE', 'DELETE', 'LOGIN', 'LOGOUT', 'STATUS_CHANGE', 'FORK', 'LOCK', 'UNLOCK', 'FORCE_UNLOCK', 'EXPORT', 'CANCEL', 'AGENT_DETACHED');

-- CreateEnum
CREATE TYPE "LogModule" AS ENUM ('AUTH', 'ADMIN', 'TITLE', 'EDITION', 'DOCUMENT', 'BOOK', 'ASSET', 'ARTICLE', 'OUTPUT', 'OAUTH');

-- CreateEnum
CREATE TYPE "PublicationType" AS ENUM ('BOOK', 'MAGAZINE');

-- CreateEnum
CREATE TYPE "EditionStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ForkReason" AS ENUM ('NEW', 'REPRINT', 'REVISION');

-- CreateEnum
CREATE TYPE "BindingType" AS ENUM ('PERFECT', 'SADDLE_STITCH', 'HARDCOVER');

-- CreateEnum
CREATE TYPE "DtpRole" AS ENUM ('VIEWER', 'EDITOR', 'REVIEWER', 'APPROVER', 'OUTPUT');

-- CreateEnum
CREATE TYPE "PermissionEffect" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "TitleFontPolicyMode" AS ENUM ('INHERIT_ALL', 'ALLOWLIST', 'EXTEND');

-- CreateEnum
CREATE TYPE "TitleColorOperation" AS ENUM ('OVERRIDE', 'EXTEND', 'HIDE');

-- CreateEnum
CREATE TYPE "OutputJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OutputJobTargetType" AS ENUM ('BOOK', 'DOCUMENT');

-- CreateTable
CREATE TABLE "dtp_company" (
    "uid" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_company_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_company_limit" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "max_titles" INTEGER NOT NULL DEFAULT 10,
    "max_users" INTEGER NOT NULL DEFAULT 10,
    "storage_bytes" BIGINT NOT NULL DEFAULT 10000000000,
    "max_concurrent_outputs" INTEGER NOT NULL DEFAULT 1,
    "mcp_limit" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_company_limit_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_dept" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_dept_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_user" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "dept_uid" TEXT,
    "login_id" VARCHAR(100) NOT NULL,
    "password" VARCHAR(255) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "email" VARCHAR(255),
    "company_role" "CompanyRole" NOT NULL DEFAULT 'MEMBER',
    "is_use" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_user_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_user_token" (
    "uid" TEXT NOT NULL,
    "user_uid" TEXT NOT NULL,
    "refresh_token" VARCHAR(512) NOT NULL,
    "session_id" VARCHAR(36) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dtp_user_token_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_oauth_client" (
    "uid" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "redirect_uris" TEXT[],
    "grant_types" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_oauth_client_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_agent_grant" (
    "uid" TEXT NOT NULL,
    "client_uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "user_uid" TEXT NOT NULL,
    "scopes" TEXT[],
    "is_use" BOOLEAN NOT NULL DEFAULT true,
    "expires_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "consented_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "revoked_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_agent_grant_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_oauth_authorization_code" (
    "code_hash" TEXT NOT NULL,
    "client_uid" TEXT NOT NULL,
    "grant_uid" TEXT NOT NULL,
    "redirect_uri" TEXT NOT NULL,
    "scopes" TEXT[],
    "code_challenge" TEXT NOT NULL,
    "code_challenge_method" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "dtp_oauth_token" (
    "uid" TEXT NOT NULL,
    "token_family_id" TEXT NOT NULL,
    "grant_uid" TEXT NOT NULL,
    "client_uid" TEXT NOT NULL,
    "access_token_hash" TEXT NOT NULL,
    "access_expires_at" TIMESTAMP(3) NOT NULL,
    "refresh_token_hash" TEXT,
    "refresh_expires_at" TIMESTAMP(3),
    "scopes" TEXT[],
    "resource" TEXT NOT NULL,
    "last_used_at" TIMESTAMP(3),
    "rotated_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dtp_oauth_token_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_log" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "user_uid" TEXT,
    "user_login_id" TEXT,
    "user_name" VARCHAR(100),
    "user_roles" JSONB,
    "module" "LogModule" NOT NULL,
    "action" "LogAction" NOT NULL,
    "entity_type" VARCHAR(64) NOT NULL,
    "entity_uid" TEXT,
    "method" TEXT,
    "route" TEXT,
    "client_source" VARCHAR(32),
    "request_id" VARCHAR(64),
    "ip_address" TEXT,
    "before" JSONB,
    "after" JSONB,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dtp_log_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_title" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "publication_type" "PublicationType" NOT NULL DEFAULT 'BOOK',
    "name" VARCHAR(200) NOT NULL,
    "subtitle" VARCHAR(255),
    "imprint" VARCHAR(100),
    "series" VARCHAR(100),
    "authors_json" JSONB,
    "issn" VARCHAR(9),
    "onix_metadata" JSONB,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "is_use" BOOLEAN NOT NULL DEFAULT true,
    "created_user_uid" TEXT,
    "updated_user_uid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_title_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_edition" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "title_uid" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "status" "EditionStatus" NOT NULL DEFAULT 'DRAFT',
    "due_date" TIMESTAMP(3),
    "print_run" INTEGER,
    "output_preset_uid" TEXT,
    "editionNo" INTEGER,
    "printingNo" INTEGER,
    "isbn13" VARCHAR(17),
    "volumeNo" INTEGER,
    "issueNo" INTEGER,
    "cover_date" TIMESTAMP(3),
    "parent_edition_uid" TEXT,
    "forkReason" "ForkReason",
    "trim_width_mm" DECIMAL(6,2),
    "trim_height_mm" DECIMAL(6,2),
    "bindingType" "BindingType",
    "paper_thickness_mm" DECIMAL(6,3),
    "board_thickness_mm" DECIMAL(6,3),
    "created_user_uid" TEXT,
    "updated_user_uid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_edition_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_role_assignment" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "user_uid" TEXT,
    "dept_uid" TEXT,
    "title_uid" TEXT,
    "edition_uid" TEXT,
    "role" "DtpRole" NOT NULL,
    "effect" "PermissionEffect" NOT NULL DEFAULT 'ALLOW',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dtp_role_assignment_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_font" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "name" VARCHAR(128) NOT NULL,
    "description" VARCHAR(4096),
    "file_name" VARCHAR(256) NOT NULL,
    "file_size" INTEGER NOT NULL,
    "extension" TEXT NOT NULL,
    "sort" INTEGER NOT NULL,
    "is_use" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_font_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_color" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "name" VARCHAR(128) NOT NULL,
    "description" VARCHAR(4096),
    "c" INTEGER NOT NULL,
    "m" INTEGER NOT NULL,
    "y" INTEGER NOT NULL,
    "k" INTEGER NOT NULL,
    "sort" INTEGER NOT NULL,
    "is_use" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_color_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_unit" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "font_size" VARCHAR(10) NOT NULL DEFAULT 'mm',
    "line_gap" VARCHAR(10) NOT NULL DEFAULT 'percent',
    "letter_spacing" VARCHAR(10) NOT NULL DEFAULT 'percent',

    CONSTRAINT "dtp_unit_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_output_preset" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "name" VARCHAR(128) NOT NULL,
    "enable_pdf" BOOLEAN NOT NULL DEFAULT false,
    "enable_press_pdf" BOOLEAN NOT NULL DEFAULT false,
    "enable_tiff" BOOLEAN NOT NULL DEFAULT false,
    "enable_crop_marks" BOOLEAN NOT NULL DEFAULT false,
    "enable_bleed_marks" BOOLEAN NOT NULL DEFAULT false,
    "pdf_target" JSONB,
    "press_pdf_target" JSONB,
    "tiff_target" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_output_preset_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_title_font_policy" (
    "uid" TEXT NOT NULL,
    "title_uid" TEXT NOT NULL,
    "policy_mode" "TitleFontPolicyMode" NOT NULL DEFAULT 'INHERIT_ALL',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_title_font_policy_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_title_font_item" (
    "uid" TEXT NOT NULL,
    "policy_uid" TEXT NOT NULL,
    "font_uid" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "dtp_title_font_item_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_title_color_override" (
    "uid" TEXT NOT NULL,
    "title_uid" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_title_color_override_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_title_color_item" (
    "uid" TEXT NOT NULL,
    "override_uid" TEXT NOT NULL,
    "swatch_key" VARCHAR(100) NOT NULL,
    "operation" "TitleColorOperation" NOT NULL,
    "c" INTEGER,
    "m" INTEGER,
    "y" INTEGER,
    "k" INTEGER,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "dtp_title_color_item_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_document" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "edition_uid" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "storage_uid" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_lock" BOOLEAN NOT NULL DEFAULT false,
    "lock_user_uid" TEXT,
    "lock_expires_at" TIMESTAMP(3),
    "created_user_uid" TEXT,
    "updated_user_uid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_document_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_book" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "edition_uid" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" VARCHAR(4096),
    "version" INTEGER NOT NULL DEFAULT 1,
    "style_source_doc_uid" TEXT,
    "numbering_options" JSONB,
    "sync_options" JSONB,
    "created_user_uid" TEXT,
    "updated_user_uid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_book_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_book_document" (
    "uid" TEXT NOT NULL,
    "book_uid" TEXT NOT NULL,
    "document_uid" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "numbering_override" JSONB,
    "cached_page_range" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_book_document_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_output_job" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "edition_uid" TEXT NOT NULL,
    "target_type" "OutputJobTargetType" NOT NULL,
    "book_uid" TEXT,
    "document_uid" TEXT,
    "output_preset_uid" TEXT,
    "options" JSONB,
    "status" "OutputJobStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "worker_id" VARCHAR(100),
    "heartbeat_at" TIMESTAMP(3),
    "pdf_storage_uid" TEXT,
    "total_pdf_pages" INTEGER,
    "bytes" BIGINT,
    "error_code" VARCHAR(64),
    "error_message" TEXT,
    "created_user_uid" TEXT,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_output_job_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_asset" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "title_uid" TEXT,
    "name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "current_version_no" INTEGER NOT NULL DEFAULT 1,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_user_uid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_asset_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_asset_version" (
    "uid" TEXT NOT NULL,
    "asset_uid" TEXT NOT NULL,
    "version_no" INTEGER NOT NULL,
    "orig_storage_uid" TEXT NOT NULL,
    "proxy_storage_uid" TEXT NOT NULL,
    "width_px" INTEGER NOT NULL,
    "height_px" INTEGER NOT NULL,
    "dpi_x" INTEGER,
    "dpi_y" INTEGER,
    "color_space" VARCHAR(32),
    "icc_profile_name" VARCHAR(128),
    "bytes" BIGINT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "created_user_uid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dtp_asset_version_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_asset_placement" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "document_uid" TEXT NOT NULL,
    "frame_id" VARCHAR(100) NOT NULL,
    "asset_uid" TEXT NOT NULL,
    "placed_version_no" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_asset_placement_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_article" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "title_uid" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "body" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_user_uid" TEXT,
    "updated_user_uid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_article_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_article_placement" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "edition_uid" TEXT NOT NULL,
    "document_uid" TEXT NOT NULL,
    "story_id" VARCHAR(100) NOT NULL,
    "article_uid" TEXT NOT NULL,
    "placed_version_no" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_article_placement_pkey" PRIMARY KEY ("uid")
);

-- CreateIndex
CREATE UNIQUE INDEX "dtp_company_limit_company_uid_key" ON "dtp_company_limit"("company_uid");

-- CreateIndex
CREATE INDEX "dtp_dept_company_uid_idx" ON "dtp_dept"("company_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_dept_company_uid_name_key" ON "dtp_dept"("company_uid", "name");

-- CreateIndex
CREATE INDEX "dtp_user_company_uid_idx" ON "dtp_user"("company_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_user_company_uid_login_id_key" ON "dtp_user"("company_uid", "login_id");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_user_token_refresh_token_key" ON "dtp_user_token"("refresh_token");

-- CreateIndex
CREATE INDEX "dtp_user_token_user_uid_session_id_idx" ON "dtp_user_token"("user_uid", "session_id");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_oauth_client_client_id_key" ON "dtp_oauth_client"("client_id");

-- CreateIndex
CREATE INDEX "dtp_agent_grant_company_uid_is_use_idx" ON "dtp_agent_grant"("company_uid", "is_use");

-- CreateIndex
CREATE INDEX "dtp_agent_grant_user_uid_idx" ON "dtp_agent_grant"("user_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_agent_grant_client_uid_user_uid_key" ON "dtp_agent_grant"("client_uid", "user_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_oauth_authorization_code_code_hash_key" ON "dtp_oauth_authorization_code"("code_hash");

-- CreateIndex
CREATE INDEX "dtp_oauth_authorization_code_expires_at_idx" ON "dtp_oauth_authorization_code"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_oauth_token_access_token_hash_key" ON "dtp_oauth_token"("access_token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_oauth_token_refresh_token_hash_key" ON "dtp_oauth_token"("refresh_token_hash");

-- CreateIndex
CREATE INDEX "dtp_oauth_token_grant_uid_revoked_at_idx" ON "dtp_oauth_token"("grant_uid", "revoked_at");

-- CreateIndex
CREATE INDEX "dtp_oauth_token_token_family_id_idx" ON "dtp_oauth_token"("token_family_id");

-- CreateIndex
CREATE INDEX "dtp_oauth_token_access_expires_at_idx" ON "dtp_oauth_token"("access_expires_at");

-- CreateIndex
CREATE INDEX "dtp_log_company_created_idx" ON "dtp_log"("company_uid", "created_at" DESC);

-- CreateIndex
CREATE INDEX "dtp_log_user_created_idx" ON "dtp_log"("user_uid", "created_at" DESC);

-- CreateIndex
CREATE INDEX "dtp_log_entity_type_uid_created_idx" ON "dtp_log"("entity_type", "entity_uid", "created_at" DESC);

-- CreateIndex
CREATE INDEX "dtp_log_entity_created_idx" ON "dtp_log"("entity_uid", "created_at" DESC);

-- CreateIndex
CREATE INDEX "dtp_log_action_created_idx" ON "dtp_log"("action", "created_at" DESC);

-- CreateIndex
CREATE INDEX "dtp_log_module_created_idx" ON "dtp_log"("module", "created_at" DESC);

-- CreateIndex
CREATE INDEX "dtp_log_request_idx" ON "dtp_log"("request_id");

-- CreateIndex
CREATE INDEX "dtp_log_company_action_created_idx" ON "dtp_log"("company_uid", "action", "created_at" DESC);

-- CreateIndex
CREATE INDEX "dtp_title_company_uid_idx" ON "dtp_title"("company_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_title_company_uid_name_key" ON "dtp_title"("company_uid", "name");

-- CreateIndex
CREATE INDEX "dtp_edition_company_uid_title_uid_idx" ON "dtp_edition"("company_uid", "title_uid");

-- CreateIndex
CREATE INDEX "dtp_edition_title_uid_status_idx" ON "dtp_edition"("title_uid", "status");

-- CreateIndex
CREATE INDEX "dtp_role_assignment_company_uid_user_uid_idx" ON "dtp_role_assignment"("company_uid", "user_uid");

-- CreateIndex
CREATE INDEX "dtp_role_assignment_company_uid_dept_uid_idx" ON "dtp_role_assignment"("company_uid", "dept_uid");

-- CreateIndex
CREATE INDEX "dtp_role_assignment_company_uid_title_uid_idx" ON "dtp_role_assignment"("company_uid", "title_uid");

-- CreateIndex
CREATE INDEX "dtp_role_assignment_company_uid_edition_uid_idx" ON "dtp_role_assignment"("company_uid", "edition_uid");

-- CreateIndex
CREATE INDEX "dtp_font_company_uid_updated_at_idx" ON "dtp_font"("company_uid", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_font_company_uid_name_key" ON "dtp_font"("company_uid", "name");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_font_company_uid_file_name_extension_key" ON "dtp_font"("company_uid", "file_name", "extension");

-- CreateIndex
CREATE INDEX "dtp_color_company_uid_updated_at_idx" ON "dtp_color"("company_uid", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_color_company_uid_name_key" ON "dtp_color"("company_uid", "name");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_unit_company_uid_key" ON "dtp_unit"("company_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_title_font_policy_title_uid_key" ON "dtp_title_font_policy"("title_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_title_font_item_policy_uid_font_uid_key" ON "dtp_title_font_item"("policy_uid", "font_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_title_color_override_title_uid_key" ON "dtp_title_color_override"("title_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_title_color_item_override_uid_swatch_key_key" ON "dtp_title_color_item"("override_uid", "swatch_key");

-- CreateIndex
CREATE INDEX "dtp_document_company_uid_edition_uid_idx" ON "dtp_document"("company_uid", "edition_uid");

-- CreateIndex
CREATE INDEX "dtp_document_is_lock_lock_expires_at_idx" ON "dtp_document"("is_lock", "lock_expires_at");

-- CreateIndex
CREATE INDEX "dtp_book_company_uid_edition_uid_idx" ON "dtp_book"("company_uid", "edition_uid");

-- CreateIndex
CREATE INDEX "dtp_book_document_book_uid_idx" ON "dtp_book_document"("book_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_book_document_book_uid_sort_order_key" ON "dtp_book_document"("book_uid", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_book_document_book_uid_document_uid_key" ON "dtp_book_document"("book_uid", "document_uid");

-- CreateIndex
CREATE INDEX "dtp_output_job_status_created_at_idx" ON "dtp_output_job"("status", "created_at");

-- CreateIndex
CREATE INDEX "dtp_output_job_company_uid_edition_uid_created_at_idx" ON "dtp_output_job"("company_uid", "edition_uid", "created_at");

-- CreateIndex
CREATE INDEX "dtp_output_job_status_target_type_created_at_idx" ON "dtp_output_job"("status", "target_type", "created_at");

-- CreateIndex
CREATE INDEX "dtp_output_job_status_heartbeat_at_idx" ON "dtp_output_job"("status", "heartbeat_at");

-- CreateIndex
CREATE INDEX "dtp_asset_company_uid_title_uid_idx" ON "dtp_asset"("company_uid", "title_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_asset_version_asset_uid_version_no_key" ON "dtp_asset_version"("asset_uid", "version_no");

-- CreateIndex
CREATE INDEX "dtp_asset_placement_company_uid_asset_uid_idx" ON "dtp_asset_placement"("company_uid", "asset_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_asset_placement_document_uid_frame_id_key" ON "dtp_asset_placement"("document_uid", "frame_id");

-- CreateIndex
CREATE INDEX "dtp_article_company_uid_title_uid_idx" ON "dtp_article"("company_uid", "title_uid");

-- CreateIndex
CREATE INDEX "dtp_article_placement_company_uid_article_uid_idx" ON "dtp_article_placement"("company_uid", "article_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_article_placement_document_uid_story_id_key" ON "dtp_article_placement"("document_uid", "story_id");

-- AddForeignKey
ALTER TABLE "dtp_company_limit" ADD CONSTRAINT "dtp_company_limit_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_dept" ADD CONSTRAINT "dtp_dept_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_user" ADD CONSTRAINT "dtp_user_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_user" ADD CONSTRAINT "dtp_user_dept_uid_fkey" FOREIGN KEY ("dept_uid") REFERENCES "dtp_dept"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_user_token" ADD CONSTRAINT "dtp_user_token_user_uid_fkey" FOREIGN KEY ("user_uid") REFERENCES "dtp_user"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_log" ADD CONSTRAINT "dtp_log_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_log" ADD CONSTRAINT "dtp_log_user_uid_fkey" FOREIGN KEY ("user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_title" ADD CONSTRAINT "dtp_title_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_title" ADD CONSTRAINT "dtp_title_created_user_uid_fkey" FOREIGN KEY ("created_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_title" ADD CONSTRAINT "dtp_title_updated_user_uid_fkey" FOREIGN KEY ("updated_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition" ADD CONSTRAINT "dtp_edition_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition" ADD CONSTRAINT "dtp_edition_title_uid_fkey" FOREIGN KEY ("title_uid") REFERENCES "dtp_title"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition" ADD CONSTRAINT "dtp_edition_parent_edition_uid_fkey" FOREIGN KEY ("parent_edition_uid") REFERENCES "dtp_edition"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition" ADD CONSTRAINT "dtp_edition_created_user_uid_fkey" FOREIGN KEY ("created_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition" ADD CONSTRAINT "dtp_edition_updated_user_uid_fkey" FOREIGN KEY ("updated_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "dtp_role_assignment_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "dtp_role_assignment_user_uid_fkey" FOREIGN KEY ("user_uid") REFERENCES "dtp_user"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "dtp_role_assignment_dept_uid_fkey" FOREIGN KEY ("dept_uid") REFERENCES "dtp_dept"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "dtp_role_assignment_title_uid_fkey" FOREIGN KEY ("title_uid") REFERENCES "dtp_title"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "dtp_role_assignment_edition_uid_fkey" FOREIGN KEY ("edition_uid") REFERENCES "dtp_edition"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_font" ADD CONSTRAINT "dtp_font_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_color" ADD CONSTRAINT "dtp_color_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_unit" ADD CONSTRAINT "dtp_unit_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_output_preset" ADD CONSTRAINT "dtp_output_preset_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_title_font_policy" ADD CONSTRAINT "dtp_title_font_policy_title_uid_fkey" FOREIGN KEY ("title_uid") REFERENCES "dtp_title"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_title_font_item" ADD CONSTRAINT "dtp_title_font_item_policy_uid_fkey" FOREIGN KEY ("policy_uid") REFERENCES "dtp_title_font_policy"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_title_font_item" ADD CONSTRAINT "dtp_title_font_item_font_uid_fkey" FOREIGN KEY ("font_uid") REFERENCES "dtp_font"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_title_color_override" ADD CONSTRAINT "dtp_title_color_override_title_uid_fkey" FOREIGN KEY ("title_uid") REFERENCES "dtp_title"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_title_color_item" ADD CONSTRAINT "dtp_title_color_item_override_uid_fkey" FOREIGN KEY ("override_uid") REFERENCES "dtp_title_color_override"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_document" ADD CONSTRAINT "dtp_document_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_document" ADD CONSTRAINT "dtp_document_edition_uid_fkey" FOREIGN KEY ("edition_uid") REFERENCES "dtp_edition"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_document" ADD CONSTRAINT "dtp_document_lock_user_uid_fkey" FOREIGN KEY ("lock_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_document" ADD CONSTRAINT "dtp_document_created_user_uid_fkey" FOREIGN KEY ("created_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_document" ADD CONSTRAINT "dtp_document_updated_user_uid_fkey" FOREIGN KEY ("updated_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_book" ADD CONSTRAINT "dtp_book_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_book" ADD CONSTRAINT "dtp_book_edition_uid_fkey" FOREIGN KEY ("edition_uid") REFERENCES "dtp_edition"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_book" ADD CONSTRAINT "dtp_book_style_source_doc_uid_fkey" FOREIGN KEY ("style_source_doc_uid") REFERENCES "dtp_document"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_book_document" ADD CONSTRAINT "dtp_book_document_book_uid_fkey" FOREIGN KEY ("book_uid") REFERENCES "dtp_book"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_book_document" ADD CONSTRAINT "dtp_book_document_document_uid_fkey" FOREIGN KEY ("document_uid") REFERENCES "dtp_document"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_output_job" ADD CONSTRAINT "dtp_output_job_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_output_job" ADD CONSTRAINT "dtp_output_job_edition_uid_fkey" FOREIGN KEY ("edition_uid") REFERENCES "dtp_edition"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_output_job" ADD CONSTRAINT "dtp_output_job_book_uid_fkey" FOREIGN KEY ("book_uid") REFERENCES "dtp_book"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_output_job" ADD CONSTRAINT "dtp_output_job_document_uid_fkey" FOREIGN KEY ("document_uid") REFERENCES "dtp_document"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_output_job" ADD CONSTRAINT "dtp_output_job_created_user_uid_fkey" FOREIGN KEY ("created_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_asset" ADD CONSTRAINT "dtp_asset_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_asset" ADD CONSTRAINT "dtp_asset_title_uid_fkey" FOREIGN KEY ("title_uid") REFERENCES "dtp_title"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_asset" ADD CONSTRAINT "dtp_asset_created_user_uid_fkey" FOREIGN KEY ("created_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_asset_version" ADD CONSTRAINT "dtp_asset_version_asset_uid_fkey" FOREIGN KEY ("asset_uid") REFERENCES "dtp_asset"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_asset_version" ADD CONSTRAINT "dtp_asset_version_created_user_uid_fkey" FOREIGN KEY ("created_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_asset_placement" ADD CONSTRAINT "dtp_asset_placement_document_uid_fkey" FOREIGN KEY ("document_uid") REFERENCES "dtp_document"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_asset_placement" ADD CONSTRAINT "dtp_asset_placement_asset_uid_fkey" FOREIGN KEY ("asset_uid") REFERENCES "dtp_asset"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_article" ADD CONSTRAINT "dtp_article_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_article" ADD CONSTRAINT "dtp_article_title_uid_fkey" FOREIGN KEY ("title_uid") REFERENCES "dtp_title"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_article" ADD CONSTRAINT "dtp_article_created_user_uid_fkey" FOREIGN KEY ("created_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_article" ADD CONSTRAINT "dtp_article_updated_user_uid_fkey" FOREIGN KEY ("updated_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_article_placement" ADD CONSTRAINT "dtp_article_placement_edition_uid_fkey" FOREIGN KEY ("edition_uid") REFERENCES "dtp_edition"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_article_placement" ADD CONSTRAINT "dtp_article_placement_document_uid_fkey" FOREIGN KEY ("document_uid") REFERENCES "dtp_document"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_article_placement" ADD CONSTRAINT "dtp_article_placement_article_uid_fkey" FOREIGN KEY ("article_uid") REFERENCES "dtp_article"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- RoleAssignment XOR 무결성 (설계 §6.3)
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "chk_subject_xor"
  CHECK ((user_uid IS NOT NULL) <> (dept_uid IS NOT NULL));
ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "chk_scope_xor"
  CHECK ((title_uid IS NOT NULL) <> (edition_uid IS NOT NULL));
