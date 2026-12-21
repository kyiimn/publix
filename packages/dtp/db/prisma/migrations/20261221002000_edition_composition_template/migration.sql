-- CreateTable
CREATE TABLE "dtp_edition_composition_template" (
    "uid" TEXT NOT NULL,
    "company_uid" TEXT NOT NULL,
    "title_uid" TEXT,
    "name" VARCHAR(200) NOT NULL,
    "description" VARCHAR(4096),
    "sort" INTEGER NOT NULL DEFAULT 0,
    "is_use" BOOLEAN NOT NULL DEFAULT true,
    "created_user_uid" TEXT,
    "updated_user_uid" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dtp_edition_composition_template_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "dtp_edition_composition_template_item" (
    "uid" TEXT NOT NULL,
    "composition_uid" TEXT NOT NULL,
    "document_template_uid" TEXT NOT NULL,
    "document_name" VARCHAR(200) NOT NULL,
    "assignee_user_uid" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "dtp_edition_composition_template_item_pkey" PRIMARY KEY ("uid")
);

-- CreateIndex
CREATE UNIQUE INDEX "dtp_edition_composition_template_company_uid_name_key" ON "dtp_edition_composition_template"("company_uid", "name");

-- CreateIndex
CREATE INDEX "dtp_edition_composition_template_company_uid_title_uid_idx" ON "dtp_edition_composition_template"("company_uid", "title_uid");

-- CreateIndex
CREATE UNIQUE INDEX "dtp_edition_composition_template_item_composition_uid_sort_order_key" ON "dtp_edition_composition_template_item"("composition_uid", "sort_order");

-- CreateIndex
CREATE INDEX "dtp_edition_composition_template_item_document_template_uid_idx" ON "dtp_edition_composition_template_item"("document_template_uid");

-- AddForeignKey
ALTER TABLE "dtp_edition_composition_template" ADD CONSTRAINT "dtp_edition_composition_template_company_uid_fkey" FOREIGN KEY ("company_uid") REFERENCES "dtp_company"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition_composition_template" ADD CONSTRAINT "dtp_edition_composition_template_title_uid_fkey" FOREIGN KEY ("title_uid") REFERENCES "dtp_title"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition_composition_template" ADD CONSTRAINT "dtp_edition_composition_template_created_user_uid_fkey" FOREIGN KEY ("created_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition_composition_template" ADD CONSTRAINT "dtp_edition_composition_template_updated_user_uid_fkey" FOREIGN KEY ("updated_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition_composition_template_item" ADD CONSTRAINT "dtp_edition_composition_template_item_composition_uid_fkey" FOREIGN KEY ("composition_uid") REFERENCES "dtp_edition_composition_template"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition_composition_template_item" ADD CONSTRAINT "dtp_edition_composition_template_item_document_template_uid_fkey" FOREIGN KEY ("document_template_uid") REFERENCES "dtp_document_template"("uid") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtp_edition_composition_template_item" ADD CONSTRAINT "dtp_edition_composition_template_item_assignee_user_uid_fkey" FOREIGN KEY ("assignee_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;
