import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  buildMcpServer,
  layoutSessionHub,
  type AgentAuditEntry,
  type AgentAuditFunction,
  type AgentContext,
  type LayoutSession,
  type LayoutSessionHub,
  type LiveRequestResult,
  type McpServerConfig,
} from "@publix/layout-session";
import { ctsMcpServerConfig } from "./cts-mcp.config";
import { ErrorCode } from "@publix/core";
import type { ReqMessage } from "@publix/dto";

const { pageLayoutFindFirst } = vi.hoisted(() => ({ pageLayoutFindFirst: vi.fn() }));

vi.mock("@publix/cts-db", () => ({
  prisma: { pageLayout: { findFirst: pageLayoutFindFirst } },
}));

const agent: AgentContext = {
  agentKey: "ag_test",
  clientId: "mcp_test",
  userUid: "user-1",
  userName: "테스터",
  companyUid: "company-1",
  scopes: ["layout:read", "layout:write"],
};

const connect = async (
  hub: LayoutSessionHub = layoutSessionHub,
  audit?: AgentAuditFunction,
): Promise<{ client: Client; close: () => Promise<void> }> => {
  const config: McpServerConfig = { ...ctsMcpServerConfig, hub };
  const server = buildMcpServer(agent, config, audit);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "mcp-surface-test", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client,
    close: async (): Promise<void> => {
      await client.close();
      await server.close();
    },
  };
};

type FakeHub = {
  hub: LayoutSessionHub;
  requests: Omit<ReqMessage, "t" | "id">[];
};

/**
 * Builds a structurally-compatible LayoutSessionHub fake around one session.
 *
 * @param options.session - LayoutSession overrides (e.g. `pairedAgents: new Map()`)
 * @param options.result - The single canned `LiveRequestResult` every request resolves with
 * @returns The fake hub and the captured server→client requests
 */
const makeHub = (options: { session?: Partial<LayoutSession>; result?: LiveRequestResult } = {}): FakeHub => {
  const session: LayoutSession = {
    layoutUid: "layout-1",
    userUid: "user-1",
    userName: "tester",
    companyUid: "company-1",
    revision: 5,
    summary: null,
    mode: "",
    selection: [],
    focusedTextFrame: null,
    activePage: null,
    socket: { readyState: 1, send: (): void => {}, close: (): void => {} },
    connectedAt: Date.now(),
    lastSeenAt: Date.now(),
    pairedAgents: new Map([["ag_test", { agentKey: "ag_test", name: "테스터" }]]),
    ...options.session,
  };
  const requests: Omit<ReqMessage, "t" | "id">[] = [];
  const hub: LayoutSessionHub = {
    register: (): void => {},
    unregister: (): void => {},
    unregisterIfSocket: (): void => {},
    get: (layoutUid: string): LayoutSession | null =>
      layoutUid === session.layoutUid ? session : null,
    request: <T = unknown>(
      _layoutUid: string,
      req: Omit<ReqMessage, "t" | "id">,
    ): Promise<LiveRequestResult<T>> => {
      requests.push(req);
      const base = options.result ?? { t: "res", id: "res-1", ok: true, data: {} };
      return Promise.resolve({ ...base, data: base.data as T | undefined });
    },
    acceptResponse: (): void => {},
    cancel: (): void => {},
    cancelCorrelated: (): void => {},
    acceptState: (): void => {},
    touch: (): void => {},
    detach: (): void => {},
    markPaired: (): void => {},
    listByAgent: (): LayoutSession[] => (session.pairedAgents.size > 0 ? [session] : []),
  };
  return { hub, requests };
};

const parseToolJson = (result: unknown): Record<string, unknown> => {
  const content: unknown[] | undefined =
    typeof result === "object" &&
    result !== null &&
    "content" in result &&
    Array.isArray(result.content)
      ? result.content
      : undefined;
  const first = content?.[0];
  if (typeof first !== "object" || first === null || !("text" in first) || typeof first.text !== "string") {
    throw new Error("expected text content");
  }
  return JSON.parse(first.text) as Record<string, unknown>;
};

describe("buildMcpServer", () => {
  it("registers the full P0/P1 tool surface", async () => {
    const { client, close } = await connect();
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toHaveLength(78);
    expect(names).toEqual(
      expect.arrayContaining([
        "layout.layouts.list",
        "layout.fonts.list",
        "layout.colors.list",
        "layout.styles.list",
        "layout.units.get",
        "layout.editions.list",
        "layout.pages.list",
        "layout.regions.list",
        "layout.sections.list",
        "layout.session.attach",
        "layout.session.info",
        "layout.sessions.list",
        "layout.document.summary",
        "layout.frame.get",
        "layout.frame.create",
        "layout.frame.delete",
        "layout.text.get",
        "layout.text.charRects",
        "layout.text.replace",
        "layout.text.style",
        "layout.text.setProps",
        "layout.page.get",
        "layout.page.add",
        "layout.page.setProps",
        "layout.image.get",
        "layout.image.setProps",
        "layout.table.get",
        "layout.table.edit",
        "layout.thread.get",
        "layout.thread.link",
        "layout.thread.unlink",
        "layout.thread.split",
        "layout.content.articles",
        "layout.content.images",
        "layout.placeGun.place",
        "layout.space.scan",
        "layout.lockup.create",
        "layout.lockup.disband",
        "layout.master.apply",
        "layout.master.override",
        "layout.master.overrideAll",
        "layout.master.detach",
        "layout.master.reapplyLayout",
        "layout.master.connectPrimaryTextFlow",
        "layout.page.setSection",
        "layout.batch.apply",
        "layout.frame.move",
        "layout.frame.resize",
        "layout.frame.setProps",
        "layout.frame.reorder",
        "layout.frame.crossPage",
        "layout.frame.align",
        "layout.frame.distribute",
        "layout.undo",
        "layout.anchor.insert",
        "layout.xref.insert",
        "layout.xref.updateAll",
        "layout.toc.generate",
        "layout.toc.update",
        "layout.toc.setStyle",
        "layout.index.addMarker",
        "layout.index.generate",
        "layout.footnote.insert",
        "layout.footnote.setOptions",
        "layout.endnote.insert",
        "layout.endnote.setOptions",
        "layout.note.convert",
        "layout.table.split",
        "layout.table.thread",
        "layout.anchor.remove",
        "layout.xref.remove",
        "layout.xref.deleteFormat",
        "layout.toc.deleteStyle",
        "layout.index.removeMarker",
        "layout.footnote.remove",
        "layout.footnote.setContent",
        "layout.endnote.remove",
        "layout.endnote.setContent",
      ]),
    );
    await close();
  });

  it("exposes the four SKILL resources with markdown bodies", async () => {
    const { client, close } = await connect();
    const { resources } = await client.listResources();
    const uris = resources.map((resource) => resource.uri);

    expect(uris).toEqual(
      expect.arrayContaining([
        "layout://docs/data-model",
        "layout://docs/editing-guide",
        "layout://docs/design-guide",
        "layout://docs/field-reference",
      ]),
    );

    const dataModel = await client.readResource({ uri: "layout://docs/data-model" });
    const body = dataModel.contents[0];
    expect(body?.mimeType).toBe("text/markdown");
    expect(body !== undefined && "text" in body).toBe(true);
    const text = body !== undefined && "text" in body ? body.text : "";
    expect(text).toContain("DocumentData");

    const designGuide = await client.readResource({ uri: "layout://docs/design-guide" });
    const designBody = designGuide.contents[0];
    const designText =
      designBody !== undefined && "text" in designBody ? designBody.text : "";
    expect(designText).toContain("layout.space.scan");

    await close();
  });

  it("registers the three prompts and three session resource templates", async () => {
    const { client, close } = await connect();
    const { prompts } = await client.listPrompts();
    expect(prompts.map((prompt) => prompt.name)).toEqual(
      expect.arrayContaining([
        "layout-overflow-cleanup",
        "layout-fit-article-text",
        "layout-frame-alignment-check",
      ]),
    );

    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((template) => template.uriTemplate)).toEqual(
      expect.arrayContaining([
        "layout://session/{layoutUid}/summary{?sessionKey}",
        "layout://session/{layoutUid}/page/{pageId}{?sessionKey}",
        "layout://session/{layoutUid}/frame/{frameId}{?sessionKey}",
      ]),
    );
    await close();
  });

  it("renders a prompt procedure and reads a session resource through the paired hub", async () => {
    const { hub, requests } = makeHub();
    const { client, close } = await connect(hub);

    const prompt = await client.getPrompt({ name: "layout-overflow-cleanup" });
    const message = prompt.messages[0];
    expect(message?.role).toBe("user");
    const promptText =
      message !== undefined && message.content.type === "text" ? message.content.text : "";
    expect(promptText).toContain("layout.text.get");
    expect(promptText).toContain("layout.text.replace");

    const resource = await client.readResource({
      uri: "layout://session/layout-1/summary?sessionKey=sk-live",
    });
    const body = resource.contents[0];
    expect(body?.mimeType).toBe("application/json");
    expect(body !== undefined && "text" in body ? body.text : "").toBe("null");
    expect(requests[0]?.op).toBe("session.ping");
    await close();
  });

  it("marks read tools as read-only and write tools as not read-only", async () => {
    const { client, close } = await connect();
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    expect(byName.get("layout.document.summary")?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("layout.frame.get")?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("layout.space.scan")?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("layout.frame.move")?.annotations?.readOnlyHint).toBeUndefined();

    await close();
  });
});

describe("buildMcpServer tool behavior", () => {
  it("preserves the client's STALE_REVISION code and revision instead of INTERNAL_ERROR", async () => {
    const { hub } = makeHub({
      result: { t: "res", id: "res-1", ok: false, code: ErrorCode.STALE_REVISION, revision: 7 },
    });
    const { client, close } = await connect(hub);

    const result = await client.callTool({
      name: "layout.frame.move",
      arguments: {
        layoutUid: "layout-1",
        sessionKey: "sk-live",
        intent: "기사 프레임 이동",
        baseRevision: 5,
        idempotencyKey: "01J1",
        id: "frame-1",
        left: 12.5,
        top: 40,
      },
    });

    const payload = parseToolJson(result);
    expect(result.isError).toBe(true);
    expect(payload.code).toBe(ErrorCode.STALE_REVISION);
    expect(payload.revision).toBe(7);
    await close();
  });

  it("rejects document.summary from an unpaired session without any client round trip", async () => {
    const { hub, requests } = makeHub({ session: { pairedAgents: new Map() } });
    const { client, close } = await connect(hub);

    const result = await client.callTool({
      name: "layout.document.summary",
      arguments: { layoutUid: "layout-1", sessionKey: "sk-live" },
    });

    const payload = parseToolJson(result);
    expect(result.isError).toBe(true);
    expect(payload.code).toBe(ErrorCode.SESSION_NOT_PAIRED);
    expect(requests).toHaveLength(0);
    await close();
  });

  it("validates the sessionKey through a session.ping before serving document.summary", async () => {
    const { hub, requests } = makeHub();
    const { client, close } = await connect(hub);

    const result = await client.callTool({
      name: "layout.document.summary",
      arguments: { layoutUid: "layout-1", sessionKey: "sk-live" },
    });

    const payload = parseToolJson(result);
    expect(result.isError).toBeUndefined();
    expect(payload.ok).toBe(true);
    expect(requests[0]?.op).toBe("session.ping");
    expect(requests[0]?.args).toMatchObject({ sessionKey: "sk-live" });
    await close();
  });

  it("forwards every expanded frame.setProps field and audits inverseOps", async () => {
    const { hub, requests } = makeHub({
      result: {
        t: "res",
        id: "res-1",
        ok: true,
        data: { revision: 6, historyId: "h-1", appliedOps: 1, inverseOps: [], warnings: [] },
      },
    });
    const auditEntries: AgentAuditEntry[] = [];
    const audit: AgentAuditFunction = async (entry) => {
      auditEntries.push(entry);
    };
    const { client, close } = await connect(hub, audit);

    const result = await client.callTool({
      name: "layout.frame.setProps",
      arguments: {
        layoutUid: "layout-1",
        sessionKey: "sk-live",
        intent: "프레임 회전 및 여백 지정",
        baseRevision: 5,
        idempotencyKey: "01J2",
        id: "frame-1",
        rotation: 45,
        paddingTop: 2.5,
        backgroundColor: "#ff0000",
        borderLeftWidth: 0.5,
      },
    });

    const payload = parseToolJson(result);
    expect(payload.ok).toBe(true);

    const apply = requests.find((req) => req.op === "cmd.apply");
    expect(apply).toBeDefined();
    const args = apply?.args as { ops?: Record<string, unknown>[] } | undefined;
    expect(args?.ops?.[0]?.rotation).toBe(45);
    expect(args?.ops?.[0]?.paddingTop).toBe(2.5);
    expect(args?.ops?.[0]?.backgroundColor).toBe("#ff0000");
    expect(args?.ops?.[0]?.borderLeftWidth).toBe(0.5);

    const editEntry = auditEntries.find((entry) => entry.kind === "edit");
    expect(editEntry !== undefined && "inverseOps" in editEntry).toBe(true);
    if (editEntry !== undefined && editEntry.kind === "edit") {
      expect(editEntry.appliedOps).toBe(1);
      expect(editEntry.historyId).toBe("h-1");
    }
    await close();
  });

  it("forwards layout.text.charRects as doc.get(text.chars) and enforces max range", async () => {
    const { hub, requests } = makeHub({
      result: {
        t: "res",
        id: "res-1",
        ok: true,
        data: { frameId: "f1", totalChars: 10, chars: [] },
      },
    });
    const { client, close } = await connect(hub);

    const okResult = await client.callTool({
      name: "layout.text.charRects",
      arguments: {
        layoutUid: "layout-1",
        sessionKey: "sk-live",
        frameId: "f1",
        start: 5,
        end: 25,
      },
    });
    expect(parseToolJson(okResult).ok).toBe(true);
    expect(requests.at(-1)).toMatchObject({
      op: "doc.get",
      args: { scope: "text.chars", id: "f1", sessionKey: "sk-live", start: 5, end: 25 },
    });

    const tooWide = await client.callTool({
      name: "layout.text.charRects",
      arguments: {
        layoutUid: "layout-1",
        sessionKey: "sk-live",
        frameId: "f1",
        start: 0,
        end: 501,
      },
    });
    expect(parseToolJson(tooWide)).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });

    await close();
  });

  it("forwards layout.space.scan as doc.get(space) for pageId and frameId", async () => {
    const { hub, requests } = makeHub({
      result: {
        t: "res",
        id: "res-1",
        ok: true,
        data: { targetId: "p1", source: "page", contentRect: {}, occupied: [], free: [], largestFree: null, truncated: false },
      },
    });
    const { client, close } = await connect(hub);

    const pageScan = await client.callTool({
      name: "layout.space.scan",
      arguments: { layoutUid: "layout-1", sessionKey: "sk-live", pageId: "p1" },
    });
    expect(parseToolJson(pageScan).ok).toBe(true);
    expect(requests.at(-1)).toMatchObject({
      op: "doc.get",
      args: { scope: "space", id: "p1", sessionKey: "sk-live" },
    });

    const frameScan = await client.callTool({
      name: "layout.space.scan",
      arguments: { layoutUid: "layout-1", sessionKey: "sk-live", frameId: "f1" },
    });
    expect(parseToolJson(frameScan).ok).toBe(true);
    expect(requests.at(-1)).toMatchObject({
      op: "doc.get",
      args: { scope: "space", id: "f1", sessionKey: "sk-live" },
    });

    await close();
  });

  it("rejects layout.space.scan when pageId/frameId are both or neither provided", async () => {
    const { client, close } = await connect();

    const both = await client.callTool({
      name: "layout.space.scan",
      arguments: { layoutUid: "layout-1", sessionKey: "sk-live", pageId: "p1", frameId: "f1" },
    });
    expect((both as { isError?: boolean }).isError).toBe(true);
    expect(((both as { content?: { text?: string }[] }).content?.[0]?.text ?? "")).toContain(
      "exactly one of pageId or frameId",
    );

    const neither = await client.callTool({
      name: "layout.space.scan",
      arguments: { layoutUid: "layout-1", sessionKey: "sk-live" },
    });
    expect((neither as { isError?: boolean }).isError).toBe(true);

    await close();
  });
});

describe("layout.placeGun.place", () => {
  const applyOk: LiveRequestResult = {
    t: "res",
    id: "res-1",
    ok: true,
    data: {
      revision: 6,
      historyId: "h-2",
      appliedOps: 1,
      inverseOps: [],
      warnings: [],
      createdIds: [],
      deletedIds: [],
    },
  };

  it("forwards only the source uid and audits sourceUids", async () => {
    pageLayoutFindFirst.mockReset();
    const { hub, requests } = makeHub({ result: applyOk });
    const auditEntries: AgentAuditEntry[] = [];
    const { client, close } = await connect(hub, async (entry) => {
      auditEntries.push(entry);
    });

    const result = await client.callTool({
      name: "layout.placeGun.place",
      arguments: {
        layoutUid: "layout-1",
        sessionKey: "sk-live",
        intent: "본문 프레임에 기사 배치",
        baseRevision: 5,
        idempotencyKey: "01J9",
        targetFrameId: "frame-body",
        articleUid: "article-1",
        enforceConditions: false,
      },
    });

    const payload = parseToolJson(result);
    expect(result.isError).toBeUndefined();
    expect(payload.ok).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.op).toBe("cmd.apply");
    const op = (requests[0]?.args as { ops: Record<string, unknown>[] }).ops[0];
    expect(op).toMatchObject({
      op: "placeGun.place",
      targetFrameId: "frame-body",
      sourceKind: "article",
      sourceUid: "article-1",
      requireRole: true,
      overwrite: false,
      allowDuplicate: false,
      enforceConditions: false,
    });
    expect(op).not.toHaveProperty("expectedConditions");
    expect(pageLayoutFindFirst).not.toHaveBeenCalled();

    const audit = auditEntries[0];
    expect(audit?.kind).toBe("edit");
    if (audit?.kind === "edit") {
      expect(audit.sourceUids).toEqual(["article:article-1"]);
      expect(audit.targetIds).toEqual(["frame-body"]);
    }
    await close();
  });

  it("derives expectedConditions from the layout by default", async () => {
    pageLayoutFindFirst.mockReset();
    pageLayoutFindFirst.mockResolvedValue({
      editionUid: "edition-1",
      plan: {
        page: 3,
        sectionUid: "section-1",
        regionUid: "region-1",
        publish: { pubDate: "20261117", mediaUid: "media-1" },
      },
    });
    const { hub, requests } = makeHub({ result: applyOk });
    const { client, close } = await connect(hub);

    const result = await client.callTool({
      name: "layout.placeGun.place",
      arguments: {
        layoutUid: "layout-1",
        sessionKey: "sk-live",
        intent: "이미지 프레임에 사진 배치",
        baseRevision: 5,
        idempotencyKey: "01JA",
        targetFrameId: "frame-image",
        imageUid: "image-1",
      },
    });

    expect(result.isError).toBeUndefined();
    const op = (requests[0]?.args as { ops: Record<string, unknown>[] }).ops[0];
    expect(op).toMatchObject({
      op: "placeGun.place",
      sourceKind: "image",
      sourceUid: "image-1",
      expectedConditions: {
        mediaUid: "media-1",
        pubDate: "20261117",
        editionUid: "edition-1",
        sectionUid: "section-1",
        regionUid: "region-1",
        pageNumber: 3,
      },
    });
    await close();
  });

  it("returns ROLE_REQUIRED with the client message and details", async () => {
    const { hub } = makeHub({
      result: {
        t: "res",
        id: "res-1",
        ok: false,
        code: ErrorCode.ROLE_REQUIRED,
        message: "Missing roles: title",
        revision: 5,
        details: { missingRoles: ["title"] },
      },
    });
    const { client, close } = await connect(hub);

    const result = await client.callTool({
      name: "layout.placeGun.place",
      arguments: {
        layoutUid: "layout-1",
        sessionKey: "sk-live",
        intent: "본문 프레임에 기사 배치",
        baseRevision: 5,
        idempotencyKey: "01JB",
        targetFrameId: "frame-body",
        articleUid: "article-1",
        enforceConditions: false,
      },
    });

    const payload = parseToolJson(result);
    expect(result.isError).toBe(true);
    expect(payload).toMatchObject({
      ok: false,
      code: ErrorCode.ROLE_REQUIRED,
      message: "Missing roles: title",
      details: { missingRoles: ["title"] },
    });
    await close();
  });
});
