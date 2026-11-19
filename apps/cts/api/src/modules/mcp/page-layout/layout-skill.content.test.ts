import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getLayoutSkillSections, loadLayoutSkillSections } from "./layout-skill.content";

describe("layout-skill.content", () => {
  it("loads the three sections from skills/publix-cts/references as the single source of truth", () => {
    const sections = getLayoutSkillSections();

    expect(sections["data-model"]).toContain("DocumentData");
    expect(sections["data-model"]).toContain("PageData.columns");
    expect(sections["editing-guide"]).toContain("text.setProps");
    expect(sections["editing-guide"]).toContain("colors.list");
    expect(sections["field-reference"]).toContain("convertPosition");
    expect(sections["field-reference"]).toContain("text.setProps");
  });

  it("supports loading via skillDir pointing either to the skill root or directly to references/", () => {
    const skillRoot = fileURLToPath(new URL("../../../../../../../skills/publix-cts", import.meta.url));
    const refsDir = resolve(skillRoot, "references");

    const fromRoot = loadLayoutSkillSections({ skillDir: skillRoot });
    const fromRefs = loadLayoutSkillSections({ skillDir: refsDir });

    expect(fromRoot).toEqual(fromRefs);
    expect(fromRoot["data-model"]).toContain("DocumentData");
  });

  it("falls back cleanly to built-in summaries when no skill files exist at the override path", () => {
    const missingDir = mkdtempSync(resolve(tmpdir(), "publix-missing-skill-"));
    try {
      const sections = loadLayoutSkillSections({
        skillDir: missingDir,
        legacyDocPath: resolve(missingDir, "missing.md"),
      });
      expect(sections["data-model"]).toContain("DocumentData");
      expect(sections["editing-guide"]).toContain("D-29");
      expect(sections["field-reference"]).toContain("text.setProps");
    } finally {
      rmSync(missingDir, { recursive: true, force: true });
    }
  });

  it("still reads an explicit legacy single-file marker doc when configured", () => {
    const tempDir = mkdtempSync(resolve(tmpdir(), "publix-legacy-skill-"));
    const legacyPath = resolve(tempDir, "legacy.md");
    try {
      writeFileSync(
        legacyPath,
        [
          "<!-- resource:data-model -->",
          "LEGACY DATA MODEL",
          "<!-- resource:editing-guide -->",
          "LEGACY EDITING GUIDE",
          "<!-- resource:field-reference -->",
          "LEGACY FIELD REFERENCE",
        ].join("\n"),
        "utf8",
      );

      const sections = loadLayoutSkillSections({
        skillDir: tempDir,
        legacyDocPath: legacyPath,
      });

      expect(sections["data-model"]).toBe("LEGACY DATA MODEL");
      expect(sections["editing-guide"]).toBe("LEGACY EDITING GUIDE");
      expect(sections["field-reference"]).toBe("LEGACY FIELD REFERENCE");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
