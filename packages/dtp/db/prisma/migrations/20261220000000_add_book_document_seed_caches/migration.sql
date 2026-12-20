-- Add cached seed caches to book document entries (named-list and footnote/endnote continuation).
ALTER TABLE "dtp_book_document"
  ADD COLUMN "cached_list_seeds" JSONB,
  ADD COLUMN "cached_note_seeds" JSONB;
