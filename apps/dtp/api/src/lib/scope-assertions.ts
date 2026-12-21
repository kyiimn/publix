import { acquireAdvisoryLock, prisma, type Prisma } from "@publix/dtp-db";
import { ErrorCode, HttpError } from "@publix/core";
import {
  assertPresetFieldConflicts,
  findUnsupportedPresetFields,
  resolveOutputPresetOptions,
  type ExportPdfOptionsDto,
  type OutputPresetResponse,
} from "@publix/dtp-dto";
import { formatOutputPreset } from "@/modules/admin/resource/output-preset/output-preset.service";

type QuotaDb = Pick<typeof prisma, "companyLimit">;

const DEFAULT_MAX_TITLES = 10;
const DEFAULT_MAX_USERS = 0;
const DEFAULT_STORAGE_BYTES = 10_000_000_000n;
const DEFAULT_MAX_CONCURRENT_OUTPUTS = 1;
const DEFAULT_MCP_LIMIT = 0;

export type CompanyLimits = {
  maxTitles: number;
  maxUsers: number;
  storageBytes: bigint;
  maxConcurrentOutputs: number;
  mcpLimit: number;
};

export const getCompanyLimits = async (
  companyUid: string,
  db: QuotaDb = prisma,
): Promise<CompanyLimits> => {
  const limit = await db.companyLimit.findUnique({ where: { companyUid } });
  if (limit === null) {
    return {
      maxTitles: DEFAULT_MAX_TITLES,
      maxUsers: DEFAULT_MAX_USERS,
      storageBytes: DEFAULT_STORAGE_BYTES,
      maxConcurrentOutputs: DEFAULT_MAX_CONCURRENT_OUTPUTS,
      mcpLimit: DEFAULT_MCP_LIMIT,
    };
  }
  return {
    maxTitles: limit.maxTitles,
    maxUsers: limit.maxUsers,
    storageBytes: limit.storageBytes,
    maxConcurrentOutputs: limit.maxConcurrentOutputs,
    mcpLimit: limit.mcpLimit,
  };
};

export const acquireCompanyQuotaLock = async (
  tx: Prisma.TransactionClient,
  companyUid: string,
): Promise<void> => {
  await acquireAdvisoryLock(tx, `dtp-company-quota:${companyUid}`);
};

export const withCompanyQuotaLock = async <T>(
  companyUid: string,
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await acquireCompanyQuotaLock(tx, companyUid);
    return run(tx);
  });

type OwnershipDelegate = {
  findUnique: (args: {
    where: { uid: string };
    select: { companyUid: true };
  }) => Promise<{ companyUid: string } | null>;
};

const assertEntityOwnership = async (
  delegate: OwnershipDelegate,
  companyUid: string,
  entityUid: string,
  entityLabel: string,
): Promise<void> => {
  const entity = await delegate.findUnique({
    where: { uid: entityUid },
    select: { companyUid: true },
  });
  if (!entity) {
    throw new HttpError(404, `${entityLabel} not found`, ErrorCode.NOT_FOUND);
  }
  if (entity.companyUid !== companyUid) {
    throw new HttpError(403, `${entityLabel} does not belong to your company`, ErrorCode.SCOPE_MISMATCH);
  }
};

export const assertTitleOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.title, companyUid, uid, "Title");

export const assertEditionOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.edition, companyUid, uid, "Edition");

export const assertDocumentOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.document, companyUid, uid, "Document");

export const assertDocumentTemplateOwnership = (
  companyUid: string,
  uid: string,
): Promise<void> =>
  assertEntityOwnership(prisma.documentTemplate, companyUid, uid, "DocumentTemplate");

export const assertAssetOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.asset, companyUid, uid, "Asset");

export const assertArticleOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.article, companyUid, uid, "Article");

export const assertDeptOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.dept, companyUid, uid, "Dept");

export const assertUserOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.user, companyUid, uid, "User");

export const assertOutputPresetOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.outputPreset, companyUid, uid, "OutputPreset");

/**
 * Verify a preset belongs to the company and load its response shape.
 *
 * @param companyUid - Caller company UID.
 * @param uid - Output preset UID.
 * @returns The formatted output preset response.
 * @throws {HttpError} 404 when missing, 403 `SCOPE_MISMATCH` when owned by another company.
 */
export const loadOwnedOutputPreset = async (
  companyUid: string,
  uid: string,
): Promise<OutputPresetResponse> => {
  const row = await prisma.outputPreset.findUnique({ where: { uid } });
  if (row === null) {
    throw new HttpError(404, "OutputPreset not found", ErrorCode.NOT_FOUND);
  }
  if (row.companyUid !== companyUid) {
    throw new HttpError(403, "OutputPreset belongs to another company", ErrorCode.SCOPE_MISMATCH);
  }
  return formatOutputPreset(row);
};

/**
 * Load an owned output preset (when specified), validate conflicts/unsupported options,
 * and merge its supported flags with the request export options.
 *
 * @param companyUid - Caller company UID.
 * @param effectivePresetUid - Resolved preset UID (request override or edition default), or `null`.
 * @param requestOptions - Optional request-level export options.
 * @returns Resolved preset UID and merged export options.
 * @throws {HttpError} 404/403 for preset ownership, 422 for preset conflicts or unsupported options.
 */
export const resolveEffectivePresetOptions = async (
  companyUid: string,
  effectivePresetUid: string | null,
  requestOptions: ExportPdfOptionsDto | undefined,
): Promise<{
  resolvedPresetUid: string | null;
  resolvedOptions: ExportPdfOptionsDto | undefined;
}> => {
  if (effectivePresetUid === null) {
    return { resolvedPresetUid: null, resolvedOptions: requestOptions };
  }
  const preset = await loadOwnedOutputPreset(companyUid, effectivePresetUid);
  assertPresetFieldConflicts(preset);
  const unsupported = findUnsupportedPresetFields(preset);
  if (unsupported.length > 0) {
    throw new HttpError(
      422,
      `Output preset contains unsupported options: ${unsupported.join(", ")}`,
      ErrorCode.PRESET_OPTION_UNSUPPORTED,
    );
  }
  return {
    resolvedPresetUid: preset.uid,
    resolvedOptions: resolveOutputPresetOptions(preset, requestOptions),
  };
};

export const assertFontOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.font, companyUid, uid, "Font");

export const assertColorOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.color, companyUid, uid, "Color");

export const assertUnitOwnership = (companyUid: string, uid: string): Promise<void> =>
  assertEntityOwnership(prisma.unit, companyUid, uid, "Unit");
