import { describe, expect, it } from "vitest";
import {
  EDITOR_RESOURCE_TOOL_SPECS,
  EDITOR_TOOL_SPECS,
  buildOpFromCatalogInput,
  exportToolCatalogManifest,
  toWebMcpJsonSchema,
  validateCatalogToolInput,
} from "./tool-catalog.js";

describe("@publix/dto tool-catalog", () => {
  it("exposes 63 unique product-neutral editor tools and 4 resource tools", () => {
    expect(EDITOR_TOOL_SPECS).toHaveLength(63);
    expect(EDITOR_RESOURCE_TOOL_SPECS).toHaveLength(4);
    const names = [...EDITOR_TOOL_SPECS, ...EDITOR_RESOURCE_TOOL_SPECS].map((s) => s.name);
    expect(new Set(names).size).toBe(67);
  });

  it("exposes layout.page.add gated by pages", () => {
    const spec = EDITOR_TOOL_SPECS.find((s) => s.name === "layout.page.add");
    expect(spec?.kind).toBe("op");
    if (spec?.kind !== "op") throw new Error("page.add op spec missing");
    expect(spec.op).toBe("page.add");
    expect(spec.featureGate).toBe("pages");
    expect(spec.annotations?.destructiveHint).toBeUndefined();
    expect(spec.paramsSchema.parse({ count: 3, position: "end" })).toMatchObject({
      count: 3,
      position: "end",
    });
  });

  it("exposes hangingIndent on layout.footnote.setOptions through the schema", () => {
    const spec = EDITOR_TOOL_SPECS.find((s) => s.name === "layout.footnote.setOptions");
    expect(spec?.kind).toBe("op");
    if (spec?.kind !== "op") throw new Error("footnote.setOptions op spec missing");
    expect(JSON.stringify(toWebMcpJsonSchema(spec))).toContain('"hangingIndent"');
    expect(spec.paramsSchema.parse({ hangingIndent: true })).toMatchObject({ hangingIndent: true });
  });

  it("feature-gates the long-document compensation tools", () => {
    const expectedGates: Readonly<Record<string, string>> = {
      "layout.anchor.remove": "crossReferences",
      "layout.xref.remove": "crossReferences",
      "layout.xref.deleteFormat": "crossReferences",
      "layout.footnote.remove": "footnotes",
      "layout.endnote.remove": "footnotes",
      "layout.footnote.setContent": "footnotes",
      "layout.endnote.setContent": "footnotes",
      "layout.index.removeMarker": "index",
      "layout.toc.deleteStyle": "toc",
    };
    for (const [name, gate] of Object.entries(expectedGates)) {
      const spec = EDITOR_TOOL_SPECS.find((s) => s.name === name);
      expect(spec, name).toBeDefined();
      expect(spec?.featureGate, name).toBe(gate);
    }
  });

  it("marks content-destructive long-document tools and leaves content edits non-destructive", () => {
    const destructiveNames = [
      "layout.anchor.remove",
      "layout.xref.remove",
      "layout.footnote.remove",
      "layout.endnote.remove",
      "layout.index.removeMarker",
      "layout.toc.deleteStyle",
      "layout.xref.deleteFormat",
    ];
    for (const name of destructiveNames) {
      const spec = EDITOR_TOOL_SPECS.find((s) => s.name === name);
      expect(spec?.annotations?.destructiveHint, name).toBe(true);
    }
    for (const name of ["layout.footnote.setContent", "layout.endnote.setContent"]) {
      const spec = EDITOR_TOOL_SPECS.find((s) => s.name === name);
      expect(spec?.annotations?.destructiveHint, name).toBeUndefined();
    }
  });

  it("builds a clean LayoutOp stripping remote envelope fields", () => {
    const moveSpec = EDITOR_TOOL_SPECS.find((s) => s.name === "layout.frame.move");
    expect(moveSpec?.kind).toBe("op");
    if (moveSpec?.kind !== "op") throw new Error("expected op spec");

    const op = buildOpFromCatalogInput(moveSpec, {
      layoutUid: "layout-1",
      sessionKey: "sk-1",
      baseRevision: 4,
      idempotencyKey: "idem-1",
      intent: "move frame",
      id: "frame-1",
      left: 10,
      top: 20,
      rotation: undefined,
    });

    expect(op).toEqual({ op: "frame.move", id: "frame-1", left: 10, top: 20 });
  });

  it("validates declarative atLeastOne, exactlyOne, and intRange rules", () => {
    const textPropsSpec = EDITOR_TOOL_SPECS.find((s) => s.name === "layout.text.setProps");
    const spaceScanSpec = EDITOR_TOOL_SPECS.find((s) => s.name === "layout.space.scan");
    const charRectsSpec = EDITOR_TOOL_SPECS.find((s) => s.name === "layout.text.charRects");
    expect(textPropsSpec && spaceScanSpec && charRectsSpec).toBeDefined();
    if (!textPropsSpec || !spaceScanSpec || !charRectsSpec) return;

    expect(validateCatalogToolInput(textPropsSpec, { id: "t1" })).toEqual({
      ok: false,
      message: "text.setProps requires column, gap, or columnRule",
    });
    expect(validateCatalogToolInput(textPropsSpec, { id: "t1", column: 2 })).toEqual({ ok: true });
    expect(
      validateCatalogToolInput(textPropsSpec, {
        id: "t1",
        columnRule: { width: 0.5, color: "#000000" },
      }),
    ).toEqual({ ok: true });

    expect(validateCatalogToolInput(spaceScanSpec, { pageId: "p1", frameId: "f1" })).toEqual({
      ok: false,
      message: "exactly one of pageId or frameId must be provided",
    });
    expect(validateCatalogToolInput(spaceScanSpec, { pageId: "p1" })).toEqual({ ok: true });

    expect(validateCatalogToolInput(charRectsSpec, { frameId: "f1", start: 0, end: 501 }).ok).toBe(
      false,
    );
    expect(validateCatalogToolInput(charRectsSpec, { frameId: "f1", start: 5 })).toEqual({
      ok: true,
      range: { start: 5, end: 205 },
    });
  });

  it("generates valid WebMCP JSON Schemas and serializable manifest for every spec", () => {
    const moveSpec = EDITOR_TOOL_SPECS.find((s) => s.name === "layout.frame.move");
    const getSpec = EDITOR_TOOL_SPECS.find((s) => s.name === "layout.frame.get");
    expect(moveSpec && getSpec).toBeDefined();
    if (!moveSpec || !getSpec) return;

    const moveSchema = toWebMcpJsonSchema(moveSpec) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    expect(moveSchema.properties).toHaveProperty("intent");
    expect(moveSchema.properties).toHaveProperty("baseRevision");
    expect(moveSchema.properties).not.toHaveProperty("layoutUid");
    expect(moveSchema.properties).not.toHaveProperty("sessionKey");
    expect(moveSchema.required).toContain("intent");
    expect(moveSchema.required).not.toContain("baseRevision");

    const getSchema = toWebMcpJsonSchema(getSpec) as {
      properties?: Record<string, unknown>;
    };
    expect(getSchema.properties).toEqual({ frameId: expect.any(Object) });

    const manifest = exportToolCatalogManifest(
      [...EDITOR_TOOL_SPECS, ...EDITOR_RESOURCE_TOOL_SPECS],
      "webmcp",
    );
    expect(manifest).toHaveLength(67);
    expect(() => JSON.stringify(manifest)).not.toThrow();
  });
});

