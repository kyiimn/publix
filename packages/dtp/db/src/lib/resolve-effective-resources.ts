import { prisma } from "./client.js";
import type { TitleFontPolicyMode } from "../generated/client.js";

/**
 * A font that is effective for a company/title after policy resolution.
 *
 * `name` must match `FontEntry.family` used by `@publix/pdf-renderer`, because
 * document styles reference fonts by family name.
 */
export type EffectiveFont = {
  uid: string;
  name: string;
  fileName: string;
  extension: string;
  fileSize: number;
  sort: number;
};

/** A CMYK color swatch that is effective for a company/title. */
export type EffectiveColor = {
  name: string;
  c: number;
  m: number;
  y: number;
  k: number;
};

/** Effective resources returned by {@link resolveEffectiveResources}. */
export type EffectiveResources = {
  fonts: EffectiveFont[];
  colors: EffectiveColor[];
};

/**
 * Merge company-default fonts and title-specific fonts according to a
 * {@link TitleFontPolicyMode}.
 *
 * - `INHERIT_ALL`: company defaults only (title-specific fonts are hidden).
 * - `ALLOWLIST`: only fonts referenced by `policyItems`, ordered by policy sort.
 * - `EXTEND`: company defaults followed by title-specific fonts.
 *
 * @param companyFonts - Company-default fonts (`Font.titleUid === null`), already ordered by `sort`.
 * @param titleFonts - Title-specific fonts (`Font.titleUid === titleUid`).
 * @param policyMode - Title font policy mode.
 * @param policyItems - Map of `fontUid -> sort` from `TitleFontItem`.
 * @returns The effective font list for the title.
 * @throws This function does not throw; it is a pure merge over the supplied lists.
 *
 * @example
 * ```ts
 * const fonts = applyFontPolicy(
 *   companyFonts,
 *   titleFonts,
 *   'ALLOWLIST',
 *   new Map([['f1', 20], ['f2', 10]]),
 * );
 * ```
 */
export const applyFontPolicy = (
  companyFonts: readonly EffectiveFont[],
  titleFonts: readonly EffectiveFont[],
  policyMode: TitleFontPolicyMode,
  policyItems: ReadonlyMap<string, number>,
): EffectiveFont[] => {
  if (policyMode === "INHERIT_ALL") {
    return [...companyFonts];
  }

  if (policyMode === "EXTEND") {
    return [...companyFonts, ...titleFonts];
  }

  // ALLOWLIST — both company-default and title-specific fonts can be listed.
  const candidates = new Map<string, EffectiveFont>();
  for (const font of companyFonts) {
    candidates.set(font.uid, font);
  }
  for (const font of titleFonts) {
    if (!candidates.has(font.uid)) {
      candidates.set(font.uid, font);
    }
  }

  const orderedEntries = [...policyItems.entries()].sort((left, right) => {
    const sortDiff = left[1] - right[1];
    return sortDiff !== 0 ? sortDiff : left[0].localeCompare(right[0]);
  });

  const result: EffectiveFont[] = [];
  for (const [fontUid] of orderedEntries) {
    const font = candidates.get(fontUid);
    if (font !== undefined) {
      result.push(font);
    }
  }
  return result;
};

/**
 * Apply title-level color override operations to company color swatches.
 *
 * `swatchKey` matches `Color.name`. `OVERRIDE` replaces CMYK values for an
 * existing swatch, `EXTEND` adds a new title-specific swatch, and `HIDE` removes
 * a swatch. An `EXTEND` item whose key already exists is ignored because it is
 * not a new swatch. `HIDE` wins over other operations for the same key
 * regardless of the item order, so the result is deterministic.
 *
 * @param companyColors - Company color swatches in company `sort` order.
 * @param items - `TitleColorItem` rows of the title override.
 * @returns The effective color list (company sort order preserved, `EXTEND` items appended).
 * @throws This function does not throw; invalid incomplete CMYK items are ignored.
 *
 * @example
 * ```ts
 * const colors = applyColorOverride(companyColors, [
 *   { swatchKey: 'Brand Red', operation: 'OVERRIDE', c: 0, m: 92, y: 85, k: 0, sort: 0 },
 *   { swatchKey: 'Old Blue', operation: 'HIDE', c: null, m: null, y: null, k: null, sort: 1 },
 * ]);
 * ```
 */
export const applyColorOverride = (
  companyColors: readonly EffectiveColor[],
  items: ReadonlyArray<{
    swatchKey: string;
    operation: "OVERRIDE" | "EXTEND" | "HIDE";
    c: number | null;
    m: number | null;
    y: number | null;
    k: number | null;
    sort: number;
  }>,
): EffectiveColor[] => {
  const hiddenKeys = new Set<string>();
  const overrides = new Map<string, EffectiveColor>();
  const extendEntries: Array<EffectiveColor & { sort: number }> = [];

  for (const item of items) {
    if (item.operation === "HIDE") {
      hiddenKeys.add(item.swatchKey);
      continue;
    }

    if (
      item.c === null ||
      item.m === null ||
      item.y === null ||
      item.k === null
    ) {
      // Service-level validation rejects incomplete CMYK values; skip defensively.
      continue;
    }

    const color: EffectiveColor = {
      name: item.swatchKey,
      c: item.c,
      m: item.m,
      y: item.y,
      k: item.k,
    };

    if (item.operation === "OVERRIDE") {
      overrides.set(item.swatchKey, color);
    } else {
      extendEntries.push({ ...color, sort: item.sort });
    }
  }

  const result: EffectiveColor[] = [];
  for (const color of companyColors) {
    if (hiddenKeys.has(color.name)) {
      continue;
    }
    const override = overrides.get(color.name);
    result.push(override !== undefined ? { ...override } : { ...color });
  }

  const sortedExtends = [...extendEntries].sort((left, right) => {
    const sortDiff = left.sort - right.sort;
    return sortDiff !== 0 ? sortDiff : left.name.localeCompare(right.name);
  });

  for (const entry of sortedExtends) {
    if (hiddenKeys.has(entry.name)) {
      continue;
    }
    const normalized: EffectiveColor = {
      name: entry.name,
      c: entry.c,
      m: entry.m,
      y: entry.y,
      k: entry.k,
    };
    const existingIndex = result.findIndex(
      (color) => color.name === normalized.name,
    );
    if (existingIndex < 0) {
      result.push(normalized);
    }
  }

  return result;
};

/**
 * Single resolution entry point for effective fonts and colors, shared by the
 * editor (`EditorResourceRegistry`) and the PDF daemon (`DtpPdfResourceProvider`).
 *
 * Priority (highest first): document-local snapshot (caller responsibility) >
 * Title override (`TitleFontPolicy` / `TitleColorOverride`) > Company defaults.
 *
 * @param companyUid - Owning company UID.
 * @param titleUid - Optional title UID; when absent only company defaults are returned.
 * @returns Effective fonts and colors for the company/title.
 * @throws Propagates any Prisma query error.
 *
 * @example
 * ```ts
 * const { fonts, colors } = await resolveEffectiveResources(companyUid, titleUid);
 * ```
 */
export const resolveEffectiveResources = async (
  companyUid: string,
  titleUid?: string | null,
): Promise<EffectiveResources> => {
  const scopedTitleUid = titleUid ?? null;
  let validatedTitleUid: string | null = null;
  if (scopedTitleUid !== null) {
    const title = await prisma.title.findFirst({
      where: { uid: scopedTitleUid, companyUid },
      select: { uid: true },
    });
    if (title !== null) {
      validatedTitleUid = title.uid;
    }
  }

  const fontRows = await prisma.font.findMany({
    where:
      validatedTitleUid === null
        ? { companyUid, isUse: true, titleUid: null }
        : {
            companyUid,
            isUse: true,
            OR: [{ titleUid: null }, { titleUid: validatedTitleUid }],
          },
    orderBy: { sort: "asc" },
  });

  const companyFonts: EffectiveFont[] = [];
  const titleFonts: EffectiveFont[] = [];

  for (const row of fontRows) {
    const font: EffectiveFont = {
      uid: row.uid,
      name: row.name,
      fileName: row.fileName,
      extension: row.extension,
      fileSize: row.fileSize,
      sort: row.sort,
    };
    if (row.titleUid === null) {
      companyFonts.push(font);
    } else if (row.titleUid === validatedTitleUid) {
      titleFonts.push(font);
    }
  }

  let fonts: EffectiveFont[] = companyFonts;
  if (validatedTitleUid !== null) {
    const policy = await prisma.titleFontPolicy.findUnique({
      where: { titleUid: validatedTitleUid },
      include: { items: true },
    });
    if (policy !== null) {
      const policyItems = new Map<string, number>(
        policy.items.map((item) => [item.fontUid, item.sort]),
      );
      fonts = applyFontPolicy(
        companyFonts,
        titleFonts,
        policy.policyMode,
        policyItems,
      );
    }
  }

  const colorRows = await prisma.color.findMany({
    where: { companyUid, isUse: true },
    orderBy: { sort: "asc" },
  });
  const companyColors: EffectiveColor[] = colorRows.map((row) => ({
    name: row.name,
    c: row.c,
    m: row.m,
    y: row.y,
    k: row.k,
  }));

  let colors: EffectiveColor[] = companyColors;
  if (validatedTitleUid !== null) {
    const colorOverride = await prisma.titleColorOverride.findUnique({
      where: { titleUid: validatedTitleUid },
      include: { items: true },
    });
    if (colorOverride !== null) {
      colors = applyColorOverride(companyColors, colorOverride.items);
    }
  }

  return { fonts, colors };
};
