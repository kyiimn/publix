import { describe, expect, it } from "vitest";
import { loadCtsAgentGuide } from "./cts-agent-guide";

describe("loadCtsAgentGuide", () => {
  it("serves overview from skills/publix-cts/SKILL.md with WebMCP protocol note and stripped frontmatter", async () => {
    const overview = await loadCtsAgentGuide("overview");
    expect(overview).toContain("WebMCP 실행 환경 안내");
    expect(overview).toContain("layout.guide.get");
    expect(overview).toContain("# Publix 지면 편집 에이전트 스킬");
    expect(overview.startsWith("---")).toBe(false);
  });

  it("serves all four reference sections from skills/publix-cts/references/", async () => {
    const dataModel = await loadCtsAgentGuide("data-model");
    const editingGuide = await loadCtsAgentGuide("editing-guide");
    const designGuide = await loadCtsAgentGuide("design-guide");
    const fieldReference = await loadCtsAgentGuide("field-reference");

    expect(dataModel).toContain("DocumentData");
    expect(editingGuide.length).toBeGreaterThan(100);
    expect(designGuide.length).toBeGreaterThan(100);
    expect(fieldReference.length).toBeGreaterThan(100);
  });
});

