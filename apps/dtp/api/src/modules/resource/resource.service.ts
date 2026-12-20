import { resolveEffectiveResources, prisma } from "@publix/dtp-db";
import { ErrorCode, HttpError } from "@publix/core";
import type { ResourceBundleResponse } from "@publix/dtp-dto";
import { storage } from "@/lib/storage";
import { assertTitleRole } from "@/lib/edition-guard";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { buildStoragePath } from "@publix/dtp-storage";
import { formatUnit } from "@/modules/admin/resource/unit/unit.service";
import { formatOutputPreset } from "@/modules/admin/resource/output-preset/output-preset.service";

const FONT_CONTENT_TYPES: Record<string, string> = {
  ttf: "font/ttf",
  otf: "font/otf",
};

export class ResourceService {
  getBundle = async (companyUid: string, titleUid?: string): Promise<ResourceBundleResponse> => {
    const effective = await resolveEffectiveResources(companyUid, titleUid ?? null);
    const [unit, presets] = await Promise.all([
      prisma.unit.findUnique({ where: { companyUid } }),
      prisma.outputPreset.findMany({
        where: { companyUid },
        orderBy: { name: "asc" },
      }),
    ]);
    return {
      fonts: effective.fonts,
      colors: effective.colors,
      units: unit ? formatUnit(unit) : null,
      outputPresets: presets.map(formatOutputPreset),
    };
  };

  readFontFile = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<{ buffer: Buffer; contentType: string; fileName: string }> => {
    const font = await prisma.font.findUnique({ where: { uid } });
    if (!font || font.companyUid !== companyUid) {
      throw new HttpError(404, "Font not found", ErrorCode.NOT_FOUND);
    }
    if (font.titleUid !== null) {
      await assertTitleRole(user, font.titleUid, "VIEWER");
    }
    const relativePath = buildStoragePath("dtp-font", font.companyUid, font.uid, font.extension);
    const buffer = await storage.read(relativePath);
    return {
      buffer,
      contentType: FONT_CONTENT_TYPES[font.extension] ?? "application/octet-stream",
      fileName: font.fileName,
    };
  };
}
