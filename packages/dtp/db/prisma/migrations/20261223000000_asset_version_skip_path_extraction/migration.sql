-- AssetVersion — CTS Image.skipPathExtraction parity (Path 제외)
ALTER TABLE "dtp_asset_version" ADD COLUMN "skip_path_extraction" BOOLEAN NOT NULL DEFAULT false;
