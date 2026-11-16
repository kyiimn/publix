import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type LayoutSkillSection = "data-model" | "editing-guide" | "field-reference";

const ORDER: readonly LayoutSkillSection[] = [
  "data-model",
  "editing-guide",
  "field-reference",
];

const MARKERS: Record<LayoutSkillSection, string> = {
  "data-model": "<!-- resource:data-model -->",
  "editing-guide": "<!-- resource:editing-guide -->",
  "field-reference": "<!-- resource:field-reference -->",
};

const FALLBACK: Record<LayoutSkillSection, string> = {
  "data-model":
    "DocumentData = { pages: PageData[], stories?, width, height, columns, gap }. PageData.children: FrameData[]. FrameData.children: FrameData[] | TextFrameData | TextData | ImageData | TableData. Every element has an id.",
  "editing-guide":
    "Use id-addressed ops only: frame.move, frame.resize, frame.setProps, text.replace. Send baseRevision + idempotencyKey for writes. STALE_REVISION means re-read and retry. Destructive ops require human approval. layout.undo only succeeds when your own edit is on top of history.",
  "field-reference":
    "role: group-article|body|image|title|caption|group-image|header|ad|none. position: static|absolute. zIndex: 0..90000 (ad=91000, header=91001 reserved). textWrapMode: contour|bounding-box|none. lock excludes z-reorder; visible=false excludes from data/print.",
};

const resolveCandidates = (): string[] => {
  const env = process.env.LAYOUT_SKILL_DOC_PATH;
  const cwd = process.cwd();
  const relative = resolve(cwd, "docs/layout-agent-skill.md");
  return [
    ...(env !== undefined && env !== "" ? [env] : []),
    relative,
    resolve(cwd, "../docs/layout-agent-skill.md"),
    resolve(cwd, "../../docs/layout-agent-skill.md"),
  ];
};

const extractSections = (text: string): Record<LayoutSkillSection, string> => {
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

let cached: Record<LayoutSkillSection, string> | null = null;

/**
 * Loads the agent SKILL document (`docs/layout-agent-skill.md`) and splits it
 * into the three resource sections.
 *
 * The doc is the single source of truth; when it cannot be located (for example
 * a packaged deployment), short built-in summaries are used so the MCP resources
 * never fail. `LAYOUT_SKILL_DOC_PATH` overrides the lookup.
 *
 * @returns Markdown bodies for `layout://docs/data-model`, `editing-guide`, `field-reference`.
 *
 * @example
 * ```typescript
 * const sections = getLayoutSkillSections();
 * sections["editing-guide"]; // full editing guide markdown
 * ```
 */
export const getLayoutSkillSections = (): Record<LayoutSkillSection, string> => {
  if (cached !== null) return cached;
  for (const candidate of resolveCandidates()) {
    try {
      cached = extractSections(readFileSync(candidate, "utf8"));
      return cached;
    } catch {
      continue;
    }
  }
  cached = { ...FALLBACK };
  return cached;
};
