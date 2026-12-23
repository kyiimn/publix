import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { acquireAdvisoryLock, prisma, type Asset, type AssetVersion } from "@publix/dtp-db";
import { createLogger, ErrorCode, getTempDir, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertTitleAnyRole, assertTitleRole } from "@/lib/edition-guard";
import { isAdmin } from "@/lib/request-guards";
import { getCompanyLimits, withCompanyQuotaLock } from "@/lib/scope-assertions";
import { storage } from "@/lib/storage";
import { getExtension } from "@publix/dtp-storage";
import { getImageMetaExtended, renderMaskedPng } from "@publix/imaging";
import type {
  AssetListQuery,
  AssetMetadataRequest,
  AssetPlacementResponse,
  AssetResponse,
  AssetVersionResponse,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";

const logger = createLogger("AssetService");

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  tif: "image/tiff",
  tiff: "image/tiff",
  bmp: "image/bmp",
  pdf: "application/pdf",
};

export const formatAsset = (asset: Asset): AssetResponse => ({
  uid: asset.uid,
  companyUid: asset.companyUid,
  titleUid: asset.titleUid,
  name: asset.name,
  mimeType: asset.mimeType,
  currentVersionNo: asset.currentVersionNo,
  tags: asset.tags,
  createdUserUid: asset.createdUserUid,
  createdAt: asset.createdAt.toISOString(),
  updatedAt: asset.updatedAt.toISOString(),
});

export const formatAssetVersion = (version: AssetVersion): AssetVersionResponse => ({
  uid: version.uid,
  assetUid: version.assetUid,
  versionNo: version.versionNo,
  origStorageUid: version.origStorageUid,
  proxyStorageUid: version.proxyStorageUid,
  skipPathExtraction: version.skipPathExtraction,
  widthPx: version.widthPx,
  heightPx: version.heightPx,
  dpiX: version.dpiX,
  dpiY: version.dpiY,
  colorSpace: version.colorSpace,
  iccProfileName: version.iccProfileName,
  bytes: version.bytes,
  sha256: version.sha256,
  createdUserUid: version.createdUserUid,
  createdAt: version.createdAt.toISOString(),
});

type ProcessedUpload = {
  extension: string;
  origStorageUid: string;
  proxyStorageUid: string;
  widthPx: number;
  heightPx: number;
  dpi: number;
  colorSpace: string;
  sha256: string;
  bytes: bigint;
};

export class AssetService {
  private loadAssetOwned = async (companyUid: string, uid: string): Promise<Asset> => {
    const asset = await prisma.asset.findUnique({ where: { uid } });
    if (!asset || asset.companyUid !== companyUid) {
      throw new HttpError(404, "Asset not found", ErrorCode.NOT_FOUND);
    }
    return asset;
  };

  private assertCanView = async (user: AuthUserEntity, asset: Asset): Promise<void> => {
    if (asset.titleUid !== null) {
      await assertTitleAnyRole(user, asset.titleUid);
    }
  };

  private assertCanEdit = async (user: AuthUserEntity, asset: Asset): Promise<void> => {
    if (asset.titleUid !== null) {
      await assertTitleRole(user, asset.titleUid, "EDITOR");
      return;
    }
    if (!isAdmin(user)) {
      throw new HttpError(403, "Role denied for company asset", ErrorCode.ROLE_DENIED);
    }
  };

  private assertQuota = async (
    companyUid: string,
    incomingBytes: bigint,
    db: Pick<typeof prisma, "assetVersion" | "companyLimit"> = prisma,
  ): Promise<void> => {
    const limits = await getCompanyLimits(companyUid, db);
    if (limits.storageBytes <= 0n) return;
    const aggregate = await db.assetVersion.aggregate({
      _sum: { bytes: true },
      where: { asset: { companyUid } },
    });
    const used = aggregate._sum.bytes ?? 0n;
    if (used + incomingBytes > limits.storageBytes) {
      throw new HttpError(422, "Storage quota exceeded", ErrorCode.STORAGE_QUOTA_EXCEEDED);
    }
  };

  private processAndSave = async (
    companyUid: string,
    versionUid: string,
    file: { buffer: Buffer; originalName: string },
    createdAt: Date,
    skipPathExtraction: boolean,
  ): Promise<ProcessedUpload> => {
    const extension = getExtension(file.originalName);
    try {
      storage.validateExtension("dtp-asset-orig", extension);
    } catch {
      throw new HttpError(400, `Invalid asset extension: ${extension}`, ErrorCode.VALIDATION_ERROR);
    }

    const tempDir = await getTempDir();
    await mkdir(tempDir, { recursive: true });
    const tmpOriginal = join(tempDir, `${versionUid}.${extension}`);
    const tmpProxy = join(tempDir, `${versionUid}.proxy.png`);
    let proxyBuffer: Buffer;
    try {
      await writeFile(tmpOriginal, file.buffer);
      const meta = await getImageMetaExtended(tmpOriginal);
      await renderMaskedPng(tmpOriginal, tmpProxy, { skipPathExtraction });
      proxyBuffer = await readFile(tmpProxy);
      const origStorageUid = await storage.save(
        "dtp-asset-orig",
        companyUid,
        versionUid,
        file.buffer,
        extension,
        { createdAt },
      );
      let proxyStorageUid: string;
      try {
        proxyStorageUid = await storage.save(
          "dtp-asset-proxy",
          companyUid,
          versionUid,
          proxyBuffer,
          "png",
          { createdAt },
        );
      } catch (proxyError) {
        await storage.delete(origStorageUid).catch((err: unknown) => {
          logger.warn("Failed to clean up original asset file after proxy save error", {
            err,
            origStorageUid,
          });
        });
        throw proxyError;
      }
      return {
        extension,
        origStorageUid,
        proxyStorageUid,
        widthPx: meta.width,
        heightPx: meta.height,
        dpi: meta.dpi,
        colorSpace: meta.colorType,
        sha256: createHash("sha256").update(file.buffer).digest("hex"),
        bytes: BigInt(file.buffer.length),
      };
    } finally {
      await Promise.allSettled([unlink(tmpOriginal), unlink(tmpProxy)]);
    }
  };

  upload = async (
    companyUid: string,
    user: AuthUserEntity,
    dto: AssetMetadataRequest,
    file: { buffer: Buffer; originalName: string } | undefined,
  ): Promise<AssetResponse> => {
    if (!file) {
      throw new HttpError(400, "Asset file is required", ErrorCode.VALIDATION_ERROR);
    }
    if (dto.titleUid !== undefined) {
      await assertTitleRole(user, dto.titleUid, "EDITOR");
    } else if (!isAdmin(user)) {
      throw new HttpError(403, "Role denied for company asset", ErrorCode.ROLE_DENIED);
    }

    await this.assertQuota(companyUid, BigInt(file.buffer.length));

    const now = new Date();
    const assetUid = randomUUID();
    const versionUid = randomUUID();
    const processed = await this.processAndSave(
      companyUid,
      versionUid,
      file,
      now,
      dto.skipPathExtraction,
    );
    const extension = processed.extension;
    try {
      const asset = await withCompanyQuotaLock(companyUid, async (tx) => {
        await this.assertQuota(companyUid, processed.bytes, tx);
        return tx.asset.create({
          data: {
            uid: assetUid,
            companyUid,
            titleUid: dto.titleUid ?? null,
            name: dto.name,
            mimeType: MIME_BY_EXTENSION[extension] ?? "application/octet-stream",
            currentVersionNo: 1,
            tags: dto.tags,
            createdUserUid: user.uid,
            createdAt: now,
            updatedAt: now,
            versions: {
              create: {
                uid: versionUid,
                versionNo: 1,
                origStorageUid: processed.origStorageUid,
                proxyStorageUid: processed.proxyStorageUid,
                skipPathExtraction: dto.skipPathExtraction,
                widthPx: processed.widthPx,
                heightPx: processed.heightPx,
                dpiX: processed.dpi,
                dpiY: processed.dpi,
                colorSpace: processed.colorSpace,
                bytes: processed.bytes,
                sha256: processed.sha256,
                createdUserUid: user.uid,
                createdAt: now,
              },
            },
          },
        });
      });
      logger.log("Asset uploaded", { uid: asset.uid });
      return formatAsset(asset);
    } catch (error) {
      await Promise.all([
        storage.delete(processed.origStorageUid).catch((err: unknown) => {
          logger.warn("Failed to cleanup asset orig file", { err, path: processed.origStorageUid });
        }),
        storage.delete(processed.proxyStorageUid).catch((err: unknown) => {
          logger.warn("Failed to cleanup asset proxy file", { err, path: processed.proxyStorageUid });
        }),
      ]);
      return throwPrismaAsHttpError(error);
    }
  };

  addVersion = async (
    companyUid: string,
    user: AuthUserEntity,
    assetUid: string,
    file: { buffer: Buffer; originalName: string } | undefined,
    skipPathExtraction: boolean,
  ): Promise<AssetVersionResponse> => {
    if (!file) {
      throw new HttpError(400, "Asset file is required", ErrorCode.VALIDATION_ERROR);
    }
    const asset = await this.loadAssetOwned(companyUid, assetUid);
    await this.assertCanEdit(user, asset);
    await this.assertQuota(companyUid, BigInt(file.buffer.length));

    const versionUid = randomUUID();
    const now = new Date();
    const processed = await this.processAndSave(companyUid, versionUid, file, now, skipPathExtraction);
    try {
      const version = await withCompanyQuotaLock(companyUid, async (tx) => {
        await acquireAdvisoryLock(tx, `dtp-asset:${assetUid}`);
        const latest = await tx.asset.findUnique({
          where: { uid: assetUid },
          select: { companyUid: true, currentVersionNo: true },
        });
        if (!latest || latest.companyUid !== companyUid) {
          throw new HttpError(404, "Asset not found", ErrorCode.NOT_FOUND);
        }
        const versionNo = latest.currentVersionNo + 1;
        await this.assertQuota(companyUid, processed.bytes, tx);
        const created = await tx.assetVersion.create({
          data: {
            uid: versionUid,
            assetUid,
            versionNo,
            origStorageUid: processed.origStorageUid,
            proxyStorageUid: processed.proxyStorageUid,
            skipPathExtraction,
            widthPx: processed.widthPx,
            heightPx: processed.heightPx,
            dpiX: processed.dpi,
            dpiY: processed.dpi,
            colorSpace: processed.colorSpace,
            bytes: processed.bytes,
            sha256: processed.sha256,
            createdUserUid: user.uid,
            createdAt: now,
          },
        });
        await tx.asset.update({
          where: { uid: assetUid },
          data: { currentVersionNo: versionNo, updatedAt: now },
        });
        return created;
      });
      logger.log("Asset version added", { assetUid, versionNo: version.versionNo });
      return formatAssetVersion(version);
    } catch (error) {
      await Promise.all([
        storage.delete(processed.origStorageUid).catch((err: unknown) => {
          logger.warn("Failed to cleanup asset orig file", { err, path: processed.origStorageUid });
        }),
        storage.delete(processed.proxyStorageUid).catch((err: unknown) => {
          logger.warn("Failed to cleanup asset proxy file", { err, path: processed.proxyStorageUid });
        }),
      ]);
      return throwPrismaAsHttpError(error);
    }
  };

  list = async (
    companyUid: string,
    user: AuthUserEntity,
    query: AssetListQuery,
  ): Promise<{ items: AssetResponse[]; total: number }> => {
    let where: { companyUid: string; titleUid?: string | null; OR?: Array<{ titleUid: string | null }> } = {
      companyUid,
    };
    if (query.scope === "TITLE") {
      if (query.titleUid === undefined) {
        throw new HttpError(422, "titleUid is required for TITLE scope", ErrorCode.VALIDATION_ERROR);
      }
      await assertTitleAnyRole(user, query.titleUid);
      where = {
        companyUid,
        OR: [{ titleUid: query.titleUid }, { titleUid: null }],
      };
    } else if (query.scope === "COMPANY") {
      where = { companyUid, titleUid: null };
    } else if (query.titleUid !== undefined) {
      await assertTitleAnyRole(user, query.titleUid);
      where = { companyUid, OR: [{ titleUid: query.titleUid }, { titleUid: null }] };
    } else {
      where = { companyUid, titleUid: null };
    }

    const rows = await prisma.asset.findMany({ where, orderBy: { createdAt: "desc" } });
    return { items: rows.map(formatAsset), total: rows.length };
  };

  getByUid = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<AssetResponse> => {
    const asset = await this.loadAssetOwned(companyUid, uid);
    await this.assertCanView(user, asset);
    return formatAsset(asset);
  };

  listVersions = async (
    companyUid: string,
    user: AuthUserEntity,
    assetUid: string,
  ): Promise<{ items: AssetVersionResponse[]; total: number }> => {
    const asset = await this.loadAssetOwned(companyUid, assetUid);
    await this.assertCanView(user, asset);
    const versions = await prisma.assetVersion.findMany({
      where: { assetUid },
      orderBy: { versionNo: "desc" },
    });
    return { items: versions.map(formatAssetVersion), total: versions.length };
  };

  readVersionFile = async (
    companyUid: string,
    user: AuthUserEntity,
    assetUid: string,
    versionNo: number,
    kind: "proxy" | "original",
  ): Promise<{ filePath: string; contentType: string }> => {
    const asset = await this.loadAssetOwned(companyUid, assetUid);
    if (kind === "proxy") {
      await this.assertCanView(user, asset);
    } else {
      await this.assertCanEdit(user, asset);
    }
    const version = await prisma.assetVersion.findUnique({
      where: { assetUid_versionNo: { assetUid, versionNo } },
    });
    if (!version) {
      throw new HttpError(404, "AssetVersion not found", ErrorCode.NOT_FOUND);
    }
    if (kind === "proxy") {
      return { filePath: storage.getPath(version.proxyStorageUid), contentType: "image/png" };
    }
    const extension = getExtension(version.origStorageUid);
    return {
      filePath: storage.getPath(version.origStorageUid),
      contentType: MIME_BY_EXTENSION[extension] ?? "application/octet-stream",
    };
  };

  listPlacements = async (
    companyUid: string,
    user: AuthUserEntity,
    assetUid: string,
  ): Promise<{ items: AssetPlacementResponse[]; total: number }> => {
    const asset = await this.loadAssetOwned(companyUid, assetUid);
    await this.assertCanView(user, asset);
    const placements = await prisma.assetPlacement.findMany({ where: { companyUid, assetUid } });
    const items: AssetPlacementResponse[] = placements.map((placement) => ({
      uid: placement.uid,
      companyUid: placement.companyUid,
      documentUid: placement.documentUid,
      frameId: placement.frameId,
      assetUid: placement.assetUid,
      placedVersionNo: placement.placedVersionNo,
      currentVersionNo: asset.currentVersionNo,
      isOutdated: placement.placedVersionNo < asset.currentVersionNo,
      createdAt: placement.createdAt.toISOString(),
      updatedAt: placement.updatedAt.toISOString(),
    }));
    return { items, total: items.length };
  };

  delete = async (companyUid: string, user: AuthUserEntity, assetUid: string): Promise<void> => {
    const asset = await this.loadAssetOwned(companyUid, assetUid);
    await this.assertCanEdit(user, asset);
    const versions = await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx, `dtp-asset:${assetUid}`);
      const placementCount = await tx.assetPlacement.count({ where: { assetUid } });
      if (placementCount > 0) {
        throw new HttpError(409, "Asset is placed in documents", ErrorCode.ASSET_IN_USE);
      }
      const rows = await tx.assetVersion.findMany({ where: { assetUid } });
      await tx.asset.delete({ where: { uid: assetUid } });
      return rows;
    });
    for (const version of versions) {
      await Promise.all([
        storage.delete(version.origStorageUid).catch((err: unknown) => {
          logger.warn("Failed to delete asset orig file", { err, path: version.origStorageUid });
        }),
        storage.delete(version.proxyStorageUid).catch((err: unknown) => {
          logger.warn("Failed to delete asset proxy file", { err, path: version.proxyStorageUid });
        }),
      ]);
    }
    logger.log("Asset deleted", { assetUid });
  };
}
