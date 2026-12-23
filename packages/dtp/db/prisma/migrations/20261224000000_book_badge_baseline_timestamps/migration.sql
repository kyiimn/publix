-- AlterTable
ALTER TABLE "dtp_document" ADD COLUMN "content_saved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "dtp_book_document" ADD COLUMN "numbering_refreshed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- 기존 행 백필을 UTC로 교정한다(Prisma는 TIMESTAMP(3) 값을 UTC로 읽는다).
UPDATE "dtp_document" SET "content_saved_at" = timezone('UTC', now());
UPDATE "dtp_book_document" SET "numbering_refreshed_at" = timezone('UTC', now());
