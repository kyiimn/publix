import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * DTP layout skill sections mirrored as `layout://docs/*` MCP resources.
 *
 * Follows the CTS `layout-skill.content.ts` loader pattern (D1 — pattern
 * inheritance, product-specific text): reference files under
 * `skills/publix-dtp/references/` win when present, otherwise the built-in
 * DTP summaries are used so packaged deployments never fail.
 */

export type LayoutSkillSection =
  | "data-model"
  | "editing-guide"
  | "design-guide"
  | "field-reference";

const ORDER: readonly LayoutSkillSection[] = [
  "data-model",
  "editing-guide",
  "design-guide",
  "field-reference",
];

const SECTION_FILES: Record<LayoutSkillSection, string> = {
  "data-model": "data-model.md",
  "editing-guide": "editing-guide.md",
  "design-guide": "design-guide.md",
  "field-reference": "field-reference.md",
};

const FALLBACK: Record<LayoutSkillSection, string> = {
  "data-model":
    "DocumentData = { pages: PageData[], stories?, width, height, columns, gap, outputMode?: 'pages'|'spreads' }. PageData.children: FrameData[]. FrameData.children: FrameData[] | TextFrameData | ImageData | TableData. Every element has an id. DTP document hierarchy: Title → Edition (발행 단위, one per 판/쇄/호) → Document (a single layout file) → Book (ordered document set for a volume). Image frames reference assets with imageUrl 'dtp-asset/{assetUid}/{versionNo}'.",
  "editing-guide":
    "Use id-addressed ops only: frame.move, frame.resize, frame.setProps, text.replace, text.style, text.setProps. Send baseRevision + idempotencyKey for writes. STALE_REVISION means re-read and retry. Destructive ops require human approval. layout.undo only succeeds when your own edit is on top of history. Value sourcing: never invent style, color, or numeric values — textStyle/characterStyleName presets come from styles.list (styleType: PARAGRAPH | CHARACTER) or values read via text.get, backgroundColor and border colors only from colors.list registered CMYK names (unregistered names fall back to a default color), fonts only from fonts.list, and display-unit values (Q/H/pt) must be converted to engine units via units.get before injection.",
  "field-reference":
    "role: group-article|body|image|title|caption|group-image|header|ad|none (DTP pages typically use body|title|caption; ad/header are newspaper roles). position: static|absolute. frame.setProps supports borderColor/borderStyle(solid|dotted|dashed). text.setProps sets column/gap. text.style content runs support characterStyleName (CHARACTER style) and textInlineStyle. zIndex: 0..90000 (ad=91000, header=91001 reserved). textWrapMode: contour|bounding-box|none. Colors are always colors.list registered names; fonts are always fonts.list active names.",
  "design-guide":
    "Book/magazine page composition conventions. Compose chapter openers on recto pages (odd page numbers; left/right derives from page-number parity): title frame at the top of the grid, body frames threaded below, images placed with objectFit 'cover' inside their frames. DTP documents use outputMode 'spreads' — keep facing-page symmetry: mirror margins/도련 via document spread settings and never let body frames cross the spine. Resolve insufficient body text in order: measure with layout.space.scan → insert a subhead/standfirst text frame into the free rect (frame.create) → enlarge the placed image (image.setProps/frame.resize) → reflow via thread.link; abbreviating the article string is forbidden. New copy (headlines, subheads, captions) may be composed by the agent but requires human approval before applying; existing article strings remain protected. After any design change verify: no overset (thread.get), no unintended overlap (summary), value sourcing per fonts.list/colors.list/units.get, and saddle-stitch totals must stay a multiple of 4 pages.",
};

type LoadSkillOptions = {
  skillDir?: string;
};

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

const resolveSkillRefDirs = (overrideDir?: string): string[] => {
  if (overrideDir !== undefined && overrideDir !== "") {
    return [resolve(overrideDir, "references"), resolve(overrideDir)];
  }
  const cwd = process.cwd();
  return [
    resolve(cwd, "skills/publix-dtp/references"),
    resolve(cwd, "../../../skills/publix-dtp/references"),
    resolve(cwd, "../skills/publix-dtp/references"),
    resolve(cwd, "../../skills/publix-dtp/references"),
    resolve(MODULE_DIR, "../../../../../../../skills/publix-dtp/references"),
  ];
};

const tryLoadFromReferenceDir = (dir: string): Record<LayoutSkillSection, string> | null => {
  try {
    return {
      "data-model": readFileSync(resolve(dir, SECTION_FILES["data-model"]), "utf8").trim(),
      "editing-guide": readFileSync(resolve(dir, SECTION_FILES["editing-guide"]), "utf8").trim(),
      "design-guide": readFileSync(resolve(dir, SECTION_FILES["design-guide"]), "utf8").trim(),
      "field-reference": readFileSync(resolve(dir, SECTION_FILES["field-reference"]), "utf8").trim(),
    };
  } catch {
    return null;
  }
};

export const loadLayoutSkillSections = (
  options?: LoadSkillOptions,
): Record<LayoutSkillSection, string> => {
  const skillDir = options?.skillDir ?? process.env.LAYOUT_SKILL_DIR;
  for (const dir of resolveSkillRefDirs(skillDir)) {
    const loaded = tryLoadFromReferenceDir(dir);
    if (loaded !== null) return loaded;
  }
  return { ...FALLBACK };
};

let cached: Record<LayoutSkillSection, string> | null = null;

/**
 * Returns the cached DTP MCP skill resource bodies.
 *
 * @returns Markdown bodies for `layout://docs/{data-model,editing-guide,design-guide,field-reference}`.
 */
export const getLayoutSkillSections = (): Record<LayoutSkillSection, string> => {
  if (cached !== null) return cached;
  cached = loadLayoutSkillSections();
  return cached;
};
