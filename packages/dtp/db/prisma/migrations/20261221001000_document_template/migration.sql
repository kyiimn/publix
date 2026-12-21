-- CreateTable
CREATE TABLE "dtp_document_template" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "title_uid" TEXT,
    "name" VARCHAR(200) NOT NULL,
    "description" VARCHAR(4096),
    "storage_uid" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "is_use" BOOLEAN NOT NULL DEFAULT true,
    "created_user_uid" TEXT,
    "updated_user_uid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_document_template_pkey" PRIMARY KEY ("uid")
);

-- CreateIndex
CREATE UNIQUE INDEX "dtp_document_template_company_uid_name_key" ON "dtp_document_template"("company_uid", "name");

-- CreateIndex
CREATE INDEX "dtp_document_template_company_uid_title_uid_idx" ON "dtp_document_template"("company_uid", "title_uid");

-- AddForeignKey
ALTER TABLE "dtp_document_template" ADD CONSTRAINT "dtp_document_template_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_document_template" ADD CONSTRAINT "dtp_document_template_title_uid_fkey" FOREIGN KEY ("title_uid") REFERENCES "dtp_title"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_document_template" ADD CONSTRAINT "dtp_document_template_created_user_uid_fkey" FOREIGN KEY ("created_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_document_template" ADD CONSTRAINT "dtp_document_template_updated_user_uid_fkey" FOREIGN KEY ("updated_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;
