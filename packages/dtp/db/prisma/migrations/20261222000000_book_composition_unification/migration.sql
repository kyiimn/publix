-- WU-B01 — book_composition_unification (데이터 보존 RENAME 마이그레이션)
-- Prisma migrate dev --create-only 가 기존 init 마이그레이션 체크섬 불일치로
-- reset 을 요구하여 데이터 보존을 위해 참조 SQL(부록 B)로 작성 후 deploy 적용.

-- §1 테이블 재명명 (데이터 전건 보존 — DROP 금지)
ALTER TABLE "dtp_edition_composition_template"      RENAME TO "dtp_book_composition_template";
ALTER TABLE "dtp_edition_composition_template_item" RENAME TO "dtp_book_composition_template_item";

-- §2 신규 컬럼
ALTER TABLE "dtp_book_composition_template"      ADD COLUMN "numbering_options" JSONB;
ALTER TABLE "dtp_book_composition_template_item" ADD COLUMN "is_style_source" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "dtp_book_composition_template_item" ADD COLUMN "expected_pages" INTEGER;
ALTER TABLE "dtp_document"                       ADD COLUMN "assigned_user_uid" TEXT;
ALTER TABLE "dtp_book"                           ADD COLUMN "source_composition_uid" TEXT;
ALTER TABLE "dtp_book_document"                  ADD COLUMN "source_slot_uid" TEXT;

-- §3 신규 FK (감사성 사용자 컬럼 관례: SetNull)
ALTER TABLE "dtp_document" ADD CONSTRAINT "dtp_document_assigned_user_uid_fkey"
  FOREIGN KEY ("assigned_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "dtp_book" ADD CONSTRAINT "dtp_book_source_composition_uid_fkey"
  FOREIGN KEY ("source_composition_uid") REFERENCES "dtp_book_composition_template"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- §4 신규 인덱스
CREATE INDEX "dtp_document_company_uid_assigned_user_uid_idx"
  ON "dtp_document"("company_uid", "assigned_user_uid");

-- §5 부분 유니크 인덱스 — 스타일 소스 최대 1 (Prisma DSL 미지원 → 원시 SQL; shadow 재생산 대상)
CREATE UNIQUE INDEX "dtp_book_composition_template_item_one_style_source"
  ON "dtp_book_composition_template_item" ("composition_uid") WHERE "is_style_source";

-- §6 재명명 테이블의 기존 제약·인덱스 이름 정리 (실측 \d 기준)
ALTER TABLE "dtp_book_composition_template" RENAME CONSTRAINT "dtp_edition_composition_template_pkey" TO "dtp_book_composition_template_pkey";
ALTER TABLE "dtp_book_composition_template" RENAME CONSTRAINT "dtp_edition_composition_template_company_uid_fkey" TO "dtp_book_composition_template_company_uid_fkey";
ALTER TABLE "dtp_book_composition_template" RENAME CONSTRAINT "dtp_edition_composition_template_title_uid_fkey" TO "dtp_book_composition_template_title_uid_fkey";
ALTER TABLE "dtp_book_composition_template" RENAME CONSTRAINT "dtp_edition_composition_template_created_user_uid_fkey" TO "dtp_book_composition_template_created_user_uid_fkey";
ALTER TABLE "dtp_book_composition_template" RENAME CONSTRAINT "dtp_edition_composition_template_updated_user_uid_fkey" TO "dtp_book_composition_template_updated_user_uid_fkey";
ALTER INDEX "dtp_edition_composition_template_company_uid_name_key" RENAME TO "dtp_book_composition_template_company_uid_name_key";
ALTER INDEX "dtp_edition_composition_template_company_uid_title_uid_idx" RENAME TO "dtp_book_composition_template_company_uid_title_uid_idx";

ALTER TABLE "dtp_book_composition_template_item" RENAME CONSTRAINT "dtp_edition_composition_template_item_pkey" TO "dtp_book_composition_template_item_pkey";
ALTER TABLE "dtp_book_composition_template_item" RENAME CONSTRAINT "dtp_edition_composition_template_item_composition_uid_fkey" TO "dtp_book_composition_template_item_composition_uid_fkey";
ALTER TABLE "dtp_book_composition_template_item" RENAME CONSTRAINT "dtp_edition_composition_template_item_document_template_uid_fke" TO "dtp_book_composition_template_item_document_template_uid_fkey";
ALTER TABLE "dtp_book_composition_template_item" RENAME CONSTRAINT "dtp_edition_composition_template_item_assignee_user_uid_fkey" TO "dtp_book_composition_template_item_assignee_user_uid_fkey";
ALTER INDEX "dtp_edition_composition_template_item_composition_uid_sort_orde" RENAME TO "dtp_book_composition_template_item_composition_uid_sort_ord_key";
ALTER INDEX "dtp_edition_composition_template_item_document_template_uid_idx" RENAME TO "dtp_book_composition_template_item_document_template_uid_idx";
