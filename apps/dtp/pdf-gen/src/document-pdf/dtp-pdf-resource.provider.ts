import { createLogger } from "@publix/core";
import { prisma, resolveEffectiveResources } from "@publix/dtp-db";
import { buildStoragePath } from "@publix/dtp-storage";
import type { ColorSet, FontEntry, PdfResourceProvider, RealImageInfo } from "@publix/pdf-renderer";
import { storage } from "../lib/storage.js";

const logger = createLogger("DtpPdfResourceProvider");

const ASSET_URL_PATTERN = /^dtp-asset\/([^/]+)\/(\d+)$/;

const parseAssetImageUrl = (url: string): { assetUid: string; versionNo: number } | null => {
  const match = ASSET_URL_PATTERN.exec(url);
  if (!match) return null;
  const assetUid = match[1];
  const versionText = match[2];
  if (assetUid === undefined || versionText === undefined) return null;
  const versionNo = Number.parseInt(versionText, 10);
  if (!Number.isFinite(versionNo)) return null;
  return { assetUid, versionNo };
};

export class DtpPdfResourceProvider implements PdfResourceProvider {
  constructor(
    private readonly _companyUid: string,
    private readonly _titleUid: string | null = null,
  ) {}

  loadFonts = async (): Promise<FontEntry[]> => {
    const { fonts } = await resolveEffectiveResources(this._companyUid, this._titleUid);
    const entries: FontEntry[] = [];
    for (const font of fonts) {
      const relativePath = buildStoragePath("dtp-font", this._companyUid, font.uid, font.extension);
      try {
        const buffer = await storage.read(relativePath);
        entries.push({ family: font.name, base64Data: buffer.toString("base64") });
      } catch (error) {
        logger.warn("Failed to load font, skipping", { name: font.name, error });
      }
    }
    return entries;
  };

  loadColors = async (): Promise<ColorSet> => {
    const { colors } = await resolveEffectiveResources(this._companyUid, this._titleUid);
    const colorSet: ColorSet = {};
    for (const color of colors) {
      colorSet[color.name] = { c: color.c, m: color.m, y: color.y, k: color.k };
    }
    return colorSet;
  };

  resolveWorkImage = async (imageUrl: string): Promise<string | null> => {
    const parsed = parseAssetImageUrl(imageUrl);
    if (parsed === null) {
      logger.debug("Unrecognized image URL, skipping", { imageUrl });
      return null;
    }
    const version = await prisma.assetVersion.findUnique({
      where: { assetUid_versionNo: { assetUid: parsed.assetUid, versionNo: parsed.versionNo } },
      include: { asset: { select: { companyUid: true } } },
    });
    if (!version || version.asset.companyUid !== this._companyUid) {
      logger.warn("Asset version not found for company", { imageUrl });
      return null;
    }
    try {
      const buffer = await storage.read(version.proxyStorageUid);
      return buffer.toString("base64");
    } catch (error) {
      logger.warn("Proxy image file missing", { proxyStorageUid: version.proxyStorageUid, error });
      return null;
    }
  };

  resolveOriginalImage = async (imageUrl: string): Promise<RealImageInfo | null> => {
    const parsed = parseAssetImageUrl(imageUrl);
    if (parsed === null) return null;
    const version = await prisma.assetVersion.findUnique({
      where: { assetUid_versionNo: { assetUid: parsed.assetUid, versionNo: parsed.versionNo } },
      include: { asset: { select: { companyUid: true } } },
    });
    if (!version || version.asset.companyUid !== this._companyUid) {
      return null;
    }
    return {
      absolutePath: storage.getPath(version.origStorageUid),
      skipPathExtraction: false,
    };
  };

  getTitleUid = (): string | null => this._titleUid;
}
