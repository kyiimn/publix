import { resolveEffectiveResources, prisma } from "@publix/dtp-db";
import type { ResourceBundleResponse } from "@publix/dtp-dto";
import { formatUnit } from "@/modules/admin/resource/unit/unit.service";
import { formatOutputPreset } from "@/modules/admin/resource/output-preset/output-preset.service";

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
}
