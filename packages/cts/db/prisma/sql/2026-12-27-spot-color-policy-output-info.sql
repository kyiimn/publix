-- Spot color policy ('convert-to-process' | 'preserve') for CTS PDF/X-4 and PDF/X-1a output settings.
-- Existing rows keep NULL, which is interpreted as 'convert-to-process' by the API/DTO.

ALTER TABLE "output_info" ADD COLUMN IF NOT EXISTS "spot_color_policy" TEXT;
