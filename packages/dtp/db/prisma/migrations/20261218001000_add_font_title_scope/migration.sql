-- AlterTable
ALTER TABLE "dtp_font" ADD COLUMN     "title_uid" TEXT;

-- CreateIndex
CREATE INDEX "dtp_font_company_uid_title_uid_idx" ON "dtp_font"("company_uid", "title_uid");

-- AddForeignKey
ALTER TABLE "dtp_font" ADD CONSTRAINT "dtp_font_title_uid_fkey" FOREIGN KEY ("title_uid") REFERENCES "dtp_title"("uid") ON DELETE SET NULL ON UPDATE CASCADE;
