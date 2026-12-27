-- PDF/X-1a:2001 flatten resolution and quality for CTS output settings.
-- Existing rows keep NULL, which is interpreted as "use the server default" (dpi 300 / quality 100).

ALTER TABLE "output_info" ADD COLUMN IF NOT EXISTS "pdfx1a_flatten_dpi" INTEGER;
ALTER TABLE "output_info" ADD COLUMN IF NOT EXISTS "pdfx1a_flatten_quality" INTEGER;
