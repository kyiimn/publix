import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

const MARKERS: Record<LayoutSkillSection, string> = {
  "data-model": "<!-- resource:data-model -->",
  "editing-guide": "<!-- resource:editing-guide -->",
  "design-guide": "<!-- resource:design-guide -->",
  "field-reference": "<!-- resource:field-reference -->",
};

const FALLBACK: Record<LayoutSkillSection, string> = {
  "data-model":
    "DocumentData = { pages: PageData[], stories?, width, height, columns, gap }. PageData.children: FrameData[]. FrameData.children: FrameData[] | TextFrameData | TextData | ImageData | TableData. Every element has an id.",
  "editing-guide":
    "Use id-addressed ops only: frame.move, frame.resize, frame.setProps, text.replace, text.style, text.setProps. Send baseRevision + idempotencyKey for writes. STALE_REVISION means re-read and retry. Destructive ops require human approval. layout.undo only succeeds when your own edit is on top of history. Value sourcing (D-29): never invent style, color, or numeric values — textStyle/characterStyleName presets come from styles.list (styleType: PARAGRAPH | CHARACTER) or values read via text.get, backgroundColor and border colors only from colors.list registered CMYK names (unregistered names fall back to a default color), fonts only from fonts.list, and display-unit values (Q/H/pt) must be converted to engine units via units.get before injection.",
  "field-reference":
    "role: group-article|body|image|title|caption|group-image|header|ad|none. position: static|absolute (convertPosition supported on rendered non-lockup frames). frame.setProps supports borderColor/borderStyle(solid|dotted|dashed). text.setProps sets column/gap. text.style content runs support characterStyleName (CHARACTER style) and textInlineStyle; TextFrameData.paragraphs[] holds per-\\n-block styleName/paragraphStyle (spaceBefore, spaceAfter, leftIndent, rightIndent, firstLineIndent in mm). zIndex: 0..90000 (ad=91000, header=91001 reserved). textWrapMode: contour|bounding-box|none. lock excludes z-reorder; visible=false excludes from data/print. Colors are always colors.list registered names; fonts are always fonts.list active names.",
  "design-guide":
    "Design conventions for short-body whitespace and empty-frame composition. Resolve insufficient body text in order: measure with layout.space.scan → insert a subhead/standfirst text frame into the free rect (frame.create) → enlarge the photo (image.setProps/frame.resize) → reflow via thread.link; abbreviating the article string is forbidden. Empty-frame composition recipe: space.scan → compute rects from the page grid → batch.apply of frame.create (title/image) + thread.link (body) as one undo unit → re-verify with space.scan/thread.get. New copy (headlines, subheads, captions) may be composed by the agent but requires human approval before applying; existing article strings remain protected. After any design change verify: no overset (thread.get), no overlap or header/ad encroachment (summary), value sourcing per fonts.list/colors.list/units.get.",
};

type LoadSkillOptions = {
  skillDir?: string;
  legacyDocPath?: string;
};

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

const resolveSkillRefDirs = (overrideDir?: string): string[] => {
  if (overrideDir !== undefined && overrideDir !== "") {
    return [resolve(overrideDir, "references"), resolve(overrideDir)];
  }
  const cwd = process.cwd();
  return [
    resolve(cwd, "skills/publix-cts/references"),
    resolve(cwd, "../../../skills/publix-cts/references"),
    resolve(cwd, "../skills/publix-cts/references"),
    resolve(cwd, "../../skills/publix-cts/references"),
    resolve(MODULE_DIR, "../../../../../../../skills/publix-cts/references"),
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

const extractSectionsFromSingleDoc = (text: string): Record<LayoutSkillSection, string> => {
  const result: Record<LayoutSkillSection, string> = { ...FALLBACK };
  ORDER.forEach((key, index) => {
    const marker = MARKERS[key];
    const start = text.indexOf(marker);
    if (start < 0) return;
    const afterMarker = start + marker.length;
    const nextMarker = ORDER.slice(index + 1)
      .map((next) => MARKERS[next])
      .map((candidate) => text.indexOf(candidate, afterMarker))
      .filter((position) => position >= 0)
      .sort((a, b) => a - b)[0];
    const end = nextMarker ?? text.length;
    result[key] = text.slice(afterMarker, end).trim();
  });
  return result;
};

/**
 * Loads the compatibility MCP resource bodies from the installable
 * `publix-cts` skill package (`skills/publix-cts/references/*.md`).
 *
 * Primarily resolves `skills/publix-cts/references/{data-model,editing-guide,field-reference}.md`
 * (overridable via `LAYOUT_SKILL_DIR` or `options.skillDir`), falls back to an
 * explicit legacy single-file `LAYOUT_SKILL_DOC_PATH` if provided, and finally
 * to concise built-in summaries so packaged API deployments never fail.
 *
 * @param options - Optional directory or legacy file overrides (mainly for tests).
 * @returns Markdown bodies for `layout://docs/{data-model,editing-guide,design-guide,field-reference}`.
 */
export const loadLayoutSkillSections = (
  options?: LoadSkillOptions,
): Record<LayoutSkillSection, string> => {
  const skillDir = options?.skillDir ?? process.env.LAYOUT_SKILL_DIR;
  for (const dir of resolveSkillRefDirs(skillDir)) {
    const loaded = tryLoadFromReferenceDir(dir);
    if (loaded !== null) return loaded;
  }

  const legacyDocPath = options?.legacyDocPath ?? process.env.LAYOUT_SKILL_DOC_PATH;
  if (legacyDocPath !== undefined && legacyDocPath !== "") {
    try {
      return extractSectionsFromSingleDoc(readFileSync(legacyDocPath, "utf8"));
    } catch {
      // Fall through to built-in summaries when override path is missing.
    }
  }

  return { ...FALLBACK };
};

let cached: Record<LayoutSkillSection, string> | null = null;

/**
 * Returns the cached compatibility MCP resource bodies sourced from
 * `skills/publix-cts/references/`.
 *
 * @returns Markdown bodies for `layout://docs/{data-model,editing-guide,design-guide,field-reference}`.
 */
export const getLayoutSkillSections = (): Record<LayoutSkillSection, string> => {
  if (cached !== null) return cached;
  cached = loadLayoutSkillSections();
  return cached;
};
