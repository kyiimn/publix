import { prisma } from "@publix/dtp-db";
import { ErrorCode, HttpError } from "@publix/core";
import { storage } from "@/lib/storage";

/**
 * Reads a document template's opaque `DocumentData` bytes without parsing them.
 *
 * @param companyUid - Caller company UID (template must belong to this company).
 * @param templateUid - Document template UID.
 * @param titleUid - Optional target title UID; when provided, title-scoped templates must match.
 * @returns The raw stored JSON bytes (byte-preserving).
 * @throws {HttpError} 404 when missing; 403 on cross-company template; 422 when inactive or title-scope mismatched.
 */
export const readDocumentTemplateContent = async (
  companyUid: string,
  templateUid: string,
  titleUid?: string,
): Promise<Buffer> => {
  const template = await prisma.documentTemplate.findUnique({
    where: { uid: templateUid },
  });
  if (template === null) {
    throw new HttpError(404, "문서 템플릿을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
  }
  if (template.companyUid !== companyUid) {
    throw new HttpError(
      403,
      "문서 템플릿이 소속 업체에 속하지 않습니다.",
      ErrorCode.SCOPE_MISMATCH,
    );
  }
  if (!template.isUse) {
    throw new HttpError(422, "문서 템플릿이 비활성화되어 있습니다.", ErrorCode.VALIDATION_ERROR);
  }
  if (titleUid !== undefined && template.titleUid !== null && template.titleUid !== titleUid) {
    throw new HttpError(
      422,
      "문서 템플릿이 다른 출판물에 속해 있습니다.",
      ErrorCode.VALIDATION_ERROR,
    );
  }
  return storage.read(template.storageUid);
};
