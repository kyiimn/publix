-- Add style_type discriminator to text_style_preset_info for Paragraph vs Character styles.
-- Existing rows default to 'PARAGRAPH', and unique constraints are scoped by (media_uid, style_type, name/sort).

DO $$ BEGIN
  CREATE TYPE "TextStyleType" AS ENUM ('PARAGRAPH', 'CHARACTER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "text_style_preset_info"
  ADD COLUMN IF NOT EXISTS "style_type" "TextStyleType" NOT NULL DEFAULT 'PARAGRAPH';

DROP INDEX IF EXISTS "text_style_preset_info_media_uid_name_key";
DROP INDEX IF EXISTS "text_style_preset_info_media_uid_sort_key";

CREATE UNIQUE INDEX IF NOT EXISTS "text_style_preset_info_media_uid_style_type_name_key"
  ON "text_style_preset_info"("media_uid", "style_type", "name");

CREATE UNIQUE INDEX IF NOT EXISTS "text_style_preset_info_media_uid_style_type_sort_key"
  ON "text_style_preset_info"("media_uid", "style_type", "sort");
