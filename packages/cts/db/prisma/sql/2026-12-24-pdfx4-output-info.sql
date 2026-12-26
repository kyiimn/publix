-- PDF/X-4 output standard and OutputIntent preset for CTS output settings.
-- Existing rows keep NULL, which is interpreted as NONE by the API/DTO.

ALTER TABLE "output_info" ADD COLUMN IF NOT EXISTS "pdf_standard" TEXT;
ALTER TABLE "output_info" ADD COLUMN IF NOT EXISTS "pdfx4_output_intent" TEXT;
