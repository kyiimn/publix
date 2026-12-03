import { describe, expect, it } from "vitest";
import { EDITOR_TOOL_SPECS, toToolJsonSchema } from "@publix/dto";
import {
  CTS_CONTENT_QUERY_TOOL_SPECS,
  CTS_MEDIA_CODE_TOOL_SPECS,
  CTS_PLACE_GUN_TOOL_SPEC,
  CTS_REMOTE_EDITOR_CATALOG,
} from "./cts-tool-catalog.js";

describe("@publix/cts-dto cts-tool-catalog", () => {
  it("composes every remote editor schema and enforces space.scan XOR validation", () => {
    expect(CTS_REMOTE_EDITOR_CATALOG).toHaveLength(EDITOR_TOOL_SPECS.length);
    const spaceEntry = CTS_REMOTE_EDITOR_CATALOG.find(
      (entry) => entry.spec.name === "layout.space.scan",
    );
    expect(spaceEntry).toBeDefined();
    if (!spaceEntry) return;

    const both = spaceEntry.inputSchema.safeParse({
      layoutUid: "l1",
      sessionKey: "sk1",
      pageId: "p1",
      frameId: "f1",
    });
    expect(both.success).toBe(false);
    if (!both.success) {
      expect(both.error.issues[0]?.message).toBe("exactly one of pageId or frameId must be provided");
    }

    const valid = spaceEntry.inputSchema.safeParse({
      layoutUid: "l1",
      sessionKey: "sk1",
      pageId: "p1",
    });
    expect(valid.success).toBe(true);
  });

  it("produces valid JSON schemas for CTS domain MCP & WebMCP specs", () => {
    const allSpecs = [
      ...CTS_MEDIA_CODE_TOOL_SPECS,
      ...CTS_CONTENT_QUERY_TOOL_SPECS,
      CTS_PLACE_GUN_TOOL_SPEC,
    ];
    expect(allSpecs).toHaveLength(7);

    for (const spec of allSpecs) {
      expect(() => toToolJsonSchema(spec.mcpInputSchema)).not.toThrow();
      expect(() => toToolJsonSchema(spec.webMcpInputSchema)).not.toThrow();
    }
  });
});

