-- Single-tab editing sessions: document lock session identity + document template locks.
ALTER TABLE "dtp_document" ADD COLUMN "lock_session_id" TEXT;

ALTER TABLE "dtp_document_template"
    ADD COLUMN "is_lock" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "lock_user_uid" TEXT,
    ADD COLUMN "lock_expires_at" TIMESTAMP(3),
    ADD COLUMN "lock_session_id" TEXT;

-- CreateIndex
CREATE INDEX "dtp_document_template_is_lock_lock_expires_at_idx" ON "dtp_document_template"("is_lock", "lock_expires_at");

-- AddForeignKey
ALTER TABLE "dtp_document_template" ADD CONSTRAINT "dtp_document_template_lock_user_uid_fkey" FOREIGN KEY ("lock_user_uid") REFERENCES "dtp_user"("uid") ON DELETE SET NULL ON UPDATE CASCADE;
