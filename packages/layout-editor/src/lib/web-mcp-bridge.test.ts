import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorCode } from "@publix/core";
import type { DocumentSummary, LayoutOp } from "@publix/dto";
import type { LayoutDocumentElement } from "layout-element";
import type { DocumentData, EditManager } from "layout-element/react";
import { DEFAULT_FEATURES, NEWSPAPER_PROFILE, resolveFeatures } from "../components/features/features";
import { EditorResourceRegistry } from "./editor-resources";
import { LayoutAgentExecutor } from "./layout-agent-executor";
import { buildWebMcpTools, mountWebMcpTools } from "./web-mcp-bridge";
import { resolveNavigatorModelContext, type NavigatorModelContext, type WebMcpToolDefinition } from "./web-mcp-types";

const sampleDoc: DocumentData = {
  id: "doc-1",
  width: 546,
  height: 770,
  columns: 4,
  gap: 5,
  paragraphStyle: { lineGap: 1.2, textAlign: "justify" },
  textStyle: { fontFamily: "Noto Sans", fontSize: 4, color: "#000000" },
  pages: [
    {
      id: "page-1",
      width: 546,
      height: 770,
      columns: 4,
      gap: 5,
      paragraphStyle: { lineGap: 1.2, textAlign: "justify" },
      textStyle: { fontFamily: "Noto Sans", fontSize: 4, color: "#000000" },
      children: [
        {
          id: "frame-1",
          type: "frame",
          left: 10,
          top: 20,
          width: 100,
          height: 80,
          role: "body",
        },
      ],
    },
  ],
};

const sampleSummary: DocumentSummary = {
  pages: [
    {
      id: "page-1",
      pageNumber: 1,
      w: 546,
      h: 770,
      frames: [
        {
          id: "frame-1",
          type: "frame",
          role: "body",
          x: 10,
          y: 20,
          w: 100,
          h: 80,
          visible: true,
          lock: false,
        },
      ],
    },
  ],
};

const makeExecutor = (overrides?: {
  revision?: number;
  lastSnapshot?: { id: string; actor: string } | null;
  requestProposalApproval?: () => Promise<boolean>;
}) => {
  let revision = overrides?.revision ?? 3;
  const applyOps = vi.fn(
    (ops: LayoutOp[], _intent: string, _sk: string, _base: number, _agentKey: string) => {
      revision += 1;
      return {
        ok: true as const,
        result: {
          revision,
          historyId: "h-1",
          appliedOps: ops.length,
          inverseOps: [],
          warnings: [],
          createdIds: [],
          deletedIds: [],
        },
      };
    },
  );
  const undo = vi.fn(() => {
    revision += 1;
  });
  const fakeElement = {
    data: sampleDoc,
    querySelector: () => null,
    querySelectorAll: () => [],
  } as unknown as LayoutDocumentElement;
  const fakeManager = {
    getThreadState: () => ({ storyId: "s-1", index: 0, totalFrames: 1, frameIds: ["tf-1"] }),
  } as unknown as EditManager;

  const executor = new LayoutAgentExecutor({
    getElement: () => fakeElement,
    getManager: () => fakeManager,
    getRevision: () => revision,
    getSummary: () => sampleSummary,
    applyOps,
    requestProposalApproval: overrides?.requestProposalApproval ?? (async () => true),
    undo,
    getLastSnapshot: () => overrides?.lastSnapshot ?? { id: "h-1", actor: "agent:webmcp" },
  });

  return { executor, applyOps, undo };
};

const parseResultJson = (result: { content: { text: string }[] }): Record<string, unknown> =>
  JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>;

describe("WebMcpBridge", () => {
  afterEach(() => {
    EditorResourceRegistry.reset();
  });

  it("builds the full DTP catalog + resource + guide tools and excludes crossPage/pages/align in NEWSPAPER_PROFILE", () => {
    const { executor } = makeExecutor();
    const dtpTools = buildWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
    });
    expect(dtpTools).toHaveLength(68);
    expect(dtpTools.some((t) => t.name === "layout.frame.crossPage")).toBe(true);
    expect(dtpTools.some((t) => t.name === "layout.frame.align")).toBe(true);
    expect(dtpTools.some((t) => t.name === "layout.guide.get")).toBe(true);
    expect(dtpTools.some((t) => t.name === "layout.page.add")).toBe(true);

    const newspaperTools = buildWebMcpTools({
      executor,
      features: resolveFeatures(NEWSPAPER_PROFILE),
      isViewer: false,
    });
    expect(newspaperTools).toHaveLength(33);
    expect(newspaperTools.some((t) => t.name === "layout.frame.crossPage")).toBe(false);
    expect(newspaperTools.some((t) => t.name === "layout.frame.align")).toBe(false);
    expect(newspaperTools.some((t) => t.name === "layout.page.add")).toBe(false);
  });

  it("filters out all write tools when isViewer is true", () => {
    const { executor } = makeExecutor();
    const viewerTools = buildWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: true,
    });
    // 9 read tools + 4 resource tools + 1 guide tool = 14 read-only tools
    expect(viewerTools).toHaveLength(14);
    expect(viewerTools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("executes write ops without baseRevision (using current revision) and enforces STALE_REVISION when supplied", async () => {
    const { executor, applyOps } = makeExecutor({ revision: 5 });
    const onAfterMutation = vi.fn();
    const tools = buildWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
      onAfterMutation,
    });
    const moveTool = tools.find((t) => t.name === "layout.frame.move");
    expect(moveTool).toBeDefined();
    if (!moveTool) return;

    // Without baseRevision → succeeds at current revision 5
    const okRes = await moveTool.execute({
      intent: "move frame right",
      id: "frame-1",
      left: 30,
      top: 40,
    });
    expect(okRes.isError).toBeUndefined();
    expect(parseResultJson(okRes)).toMatchObject({ ok: true, revision: 6 });
    expect(applyOps).toHaveBeenCalledWith(
      [{ op: "frame.move", id: "frame-1", left: 30, top: 40 }],
      "move frame right",
      "webmcp-local",
      5,
      "webmcp",
      expect.any(Map),
    );
    expect(onAfterMutation).toHaveBeenCalledTimes(1);

    // With mismatched baseRevision → returns STALE_REVISION
    const staleRes = await moveTool.execute({
      intent: "stale move",
      baseRevision: 4,
      id: "frame-1",
      left: 10,
      top: 10,
    });
    expect(staleRes.isError).toBe(true);
    expect(parseResultJson(staleRes)).toMatchObject({
      ok: false,
      code: ErrorCode.STALE_REVISION,
      revision: 6,
    });
  });

  it("enforces human proposal approval for destructive frame.delete in WebMCP", async () => {
    const approval = vi.fn(async () => false);
    const { executor, applyOps } = makeExecutor({ requestProposalApproval: approval });
    const tools = buildWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
    });
    const deleteTool = tools.find((t) => t.name === "layout.frame.delete");
    expect(deleteTool?.annotations?.destructiveHint).toBe(true);
    expect(deleteTool?.annotations?.consequentialHint).toBe(true);
    if (!deleteTool) return;

    const res = await deleteTool.execute({ intent: "delete frame", id: "frame-1" });
    expect(approval).toHaveBeenCalledTimes(1);
    expect(res.isError).toBe(true);
    expect(parseResultJson(res)).toMatchObject({ ok: false, code: ErrorCode.APPROVAL_REJECTED });
    expect(applyOps).not.toHaveBeenCalled();
  });

  it("enforces human proposal approval for destructive long-doc removal ops (xref.remove)", async () => {
    const approval = vi.fn(async () => false);
    const { executor, applyOps } = makeExecutor({ requestProposalApproval: approval });
    const tools = buildWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
    });
    const xrefRemoveTool = tools.find((t) => t.name === "layout.xref.remove");
    expect(xrefRemoveTool?.annotations?.destructiveHint).toBe(true);
    expect(xrefRemoveTool?.annotations?.consequentialHint).toBe(true);
    if (!xrefRemoveTool) return;

    const res = await xrefRemoveTool.execute({ intent: "remove cross-reference", xrefId: "xr-1" });
    expect(approval).toHaveBeenCalledTimes(1);
    expect(res.isError).toBe(true);
    expect(parseResultJson(res)).toMatchObject({ ok: false, code: ErrorCode.APPROVAL_REJECTED });
    expect(applyOps).not.toHaveBeenCalled();
  });

  it("applies long-doc content edits (footnote.setContent) without proposal approval", async () => {
    const approval = vi.fn(async () => false);
    const { executor, applyOps } = makeExecutor({ requestProposalApproval: approval, revision: 5 });
    const tools = buildWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
    });
    const setContentTool = tools.find((t) => t.name === "layout.footnote.setContent");
    expect(setContentTool?.annotations?.destructiveHint).toBeUndefined();
    if (!setContentTool) return;

    const res = await setContentTool.execute({
      intent: "edit footnote body",
      footnoteId: "fn-1",
      content: "수정",
    });
    expect(approval).not.toHaveBeenCalled();
    expect(parseResultJson(res)).toMatchObject({ ok: true });
    expect(applyOps).toHaveBeenCalledWith(
      [{ op: "footnote.setContent", footnoteId: "fn-1", content: "수정" }],
      "edit footnote body",
      "webmcp-local",
      5,
      "webmcp",
      expect.any(Map),
    );
  });

  it("serves fonts, colors, styles (filtered), and units via EditorResourceRegistry", async () => {
    EditorResourceRegistry.register({
      loadFonts: async () => [{ name: "NotoSans" }],
      loadColors: async () => [{ name: "K100", cyan: 0, magenta: 0, yellow: 0, black: 100 }],
      loadStylePresets: async () => [
        { uid: "s1", name: "Body", styleType: "paragraph", textStyle: {}, paragraphStyle: {} },
        { uid: "s2", name: "BoldLead", styleType: "character", textStyle: {}, paragraphStyle: {} },
      ],
      loadUnitConfig: async () => ({ fontSize: "Q", lineGap: "H", letterSpacing: "U" }),
    });

    const { executor } = makeExecutor();
    const tools = buildWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
    });
    const byName = new Map(tools.map((t) => [t.name, t]));

    const fonts = parseResultJson(await byName.get("layout.fonts.list")!.execute({}));
    expect(fonts).toMatchObject({ ok: true, total: 1 });

    const charStyles = parseResultJson(
      await byName.get("layout.styles.list")!.execute({ styleType: "CHARACTER" }),
    );
    expect(charStyles).toMatchObject({
      ok: true,
      total: 1,
      items: [{ uid: "s2", name: "BoldLead" }],
    });

    const units = parseResultJson(await byName.get("layout.units.get")!.execute({}));
    expect(units).toMatchObject({
      ok: true,
      configured: true,
      unitInfo: { fontSize: "Q", lineGap: "H", letterSpacing: "U" },
    });
  });

  it("registers and unregisters tools on navigator.modelContext and no-ops when absent", () => {
    const { executor } = makeExecutor();

    // Absent modelContext → clean no-op
    const noopCleanup = mountWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
      modelContext: null,
    });
    expect(() => noopCleanup()).not.toThrow();

    // registerTool / unregisterTool lifecycle
    const registered: WebMcpToolDefinition[] = [];
    const signals: AbortSignal[] = [];
    const unregistered: string[] = [];
    const mockContext: NavigatorModelContext = {
      registerTool: (tool, opts) => {
        registered.push(tool);
        if (opts?.signal) signals.push(opts.signal);
      },
      unregisterTool: (name) => {
        unregistered.push(name);
      },
    };

    const cleanup = mountWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
      modelContext: mockContext,
    });
    expect(registered).toHaveLength(68);
    expect(signals).toHaveLength(68);
    expect(signals.every((s) => !s.aborted)).toBe(true);
    cleanup();
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(unregistered).toHaveLength(68);
    expect(unregistered).toEqual(registered.map((t) => t.name));
  });

  it("serves layout.guide.get via host loadAgentGuide when registered and falls back to builtin otherwise", async () => {
    const { executor } = makeExecutor();
    const tools = buildWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
    });
    const guideTool = tools.find((t) => t.name === "layout.guide.get")!;

    const builtin = parseResultJson(await guideTool.execute({}));
    expect(builtin).toMatchObject({ ok: true, section: "overview", source: "builtin" });

    EditorResourceRegistry.register({
      loadAgentGuide: async (section) => `# Host guide: ${section}`,
    });
    const host = parseResultJson(await guideTool.execute({ section: "design-guide" }));
    expect(host).toEqual({
      ok: true,
      section: "design-guide",
      source: "host",
      content: "# Host guide: design-guide",
    });
  });

  it("omits $schema from inputSchema and detects document.modelContext as well as navigator.modelContext", () => {
    const { executor } = makeExecutor();
    const tools = buildWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
    });
    for (const tool of tools) {
      expect(tool.inputSchema).not.toHaveProperty("$schema");
    }

    const docContext: NavigatorModelContext = { registerTool: vi.fn() };
    Object.defineProperty(document, "modelContext", {
      value: docContext,
      configurable: true,
    });
    try {
      expect(resolveNavigatorModelContext()).toBe(docContext);
    } finally {
      delete (document as Document & { modelContext?: unknown }).modelContext;
    }
  });

  it("returns structured VALIDATION_ERROR instead of throwing ZodError on conditional op failure", async () => {
    const { executor } = makeExecutor();
    const tools = buildWebMcpTools({
      executor,
      features: resolveFeatures(DEFAULT_FEATURES),
      isViewer: false,
    });
    const xrefTool = tools.find((t) => t.name === "layout.xref.insert");
    expect(xrefTool).toBeDefined();
    if (!xrefTool) return;

    const result = await xrefTool.execute({
      intent: "insert xref without targetAnchorId",
      frameId: "tf-1",
      offset: 0,
      destinationType: "textAnchor",
      formatId: "fmt-page",
    });
    expect(result.isError).toBe(true);
    const payload = JSON.parse(result.content[0]?.text ?? "{}") as { code?: string };
    expect(payload.code).toBe("VALIDATION_ERROR");
  });
});
