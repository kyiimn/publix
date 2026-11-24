import type { LayoutGuideSection } from "@publix/dto";

const WEBMCP_PROTOCOL_NOTE = [
  "> **WebMCP 실행 환경 안내 (원격 MCP와 다른 점)**",
  "> 1. 이미 사용자가 열어둔 편집기 탭에서 실행되므로 `layout.layouts.list` / `layout.session.attach` 없이 바로 `layout.document.summary`로 시작한다.",
  "> 2. `layoutUid`, `sessionKey`, `idempotencyKey`는 불필요하다. 쓰기 도구에는 `intent`만 필수이며 `baseRevision`은 선택(지정 시 낙관적 동시성 검증)이다.",
  "> 3. 상세 레퍼런스는 로컬 파일 대신 `layout.guide.get({ section: \"data-model\" | \"editing-guide\" | \"design-guide\" | \"field-reference\" })`로 읽는다.",
  "",
].join("\n");

const stripFrontmatter = (markdown: string): string => {
  if (!markdown.startsWith("---\n")) return markdown;
  const end = markdown.indexOf("\n---\n", 4);
  if (end < 0) return markdown;
  return markdown.slice(end + 5).trimStart();
};

const LOADERS: Record<LayoutGuideSection, () => Promise<string>> = {
  overview: async () => {
    const mod = await import("../../../../../skills/publix-cts/SKILL.md?raw");
    return `${WEBMCP_PROTOCOL_NOTE}${stripFrontmatter(mod.default)}`;
  },
  "data-model": async () => {
    const mod = await import("../../../../../skills/publix-cts/references/data-model.md?raw");
    return mod.default;
  },
  "editing-guide": async () => {
    const mod = await import("../../../../../skills/publix-cts/references/editing-guide.md?raw");
    return mod.default;
  },
  "design-guide": async () => {
    const mod = await import("../../../../../skills/publix-cts/references/design-guide.md?raw");
    return mod.default;
  },
  "field-reference": async () => {
    const mod = await import("../../../../../skills/publix-cts/references/field-reference.md?raw");
    return mod.default;
  },
};

const cache = new Map<LayoutGuideSection, string>();

/**
 * Loads the CTS WebMCP agent skill / reference guide directly from the
 * single-source `skills/publix-cts/` markdown files (lazy-loaded per section).
 */
export const loadCtsAgentGuide = async (section: LayoutGuideSection): Promise<string> => {
  const hit = cache.get(section);
  if (hit !== undefined) return hit;
  const content = await LOADERS[section]();
  cache.set(section, content);
  return content;
};

