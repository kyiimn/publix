import { beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode } from "@publix/core";
import { MediaScopedCodeListSchema } from "@publix/cts-dto";

const { findFirst, getAllEditions, getAllPages, getAllRegions, getAllSections } = vi.hoisted(() => ({
  findFirst: vi.fn(),
  getAllEditions: vi.fn(),
  getAllPages: vi.fn(),
  getAllRegions: vi.fn(),
  getAllSections: vi.fn(),
}));

vi.mock("@publix/cts-db", () => ({
  prisma: { pageLayout: { findFirst } },
}));

vi.mock("@/modules/admin/edition/edition.service", () => ({
  EditionService: class {
    getAll = getAllEditions;
  },
}));

vi.mock("@/modules/admin/page/page.service", () => ({
  PageService: class {
    getAll = getAllPages;
  },
}));

vi.mock("@/modules/admin/region/region.service", () => ({
  RegionService: class {
    getAll = getAllRegions;
  },
}));

vi.mock("@/modules/admin/section/section.service", () => ({
  SectionService: class {
    getAll = getAllSections;
  },
}));

const { registerResourceReadTools } = await import("./tools/resource-read.tools");
type McpToolContext = import("@publix/layout-session").McpToolContext;
type ToolHandler = (input: Record<string, unknown>) => Promise<unknown>;
type ToolResult = { isError?: boolean; content?: { text?: string }[] };

/**
 * Registers the resource-read tools on an in-memory recorder server.
 *
 * @param scopes - Agent credential scopes.
 * @returns Registered tool handlers by tool name.
 */
const setupTools = (scopes: readonly string[] = ["layout:read"]): Map<string, ToolHandler> => {
  const handlers = new Map<string, ToolHandler>();
  const server = {
    registerTool: (name: string, _def: unknown, handler: ToolHandler): void => {
      handlers.set(name, handler);
    },
  } as unknown as McpServer;
  const ctx = {
    agent: {
      agentKey: "ag_test",
      clientId: "mcp_test",
      userUid: "user-1",
      userName: "테스터",
      companyUid: "company-1",
      scopes: [...scopes],
    },
    hub: {},
  } as unknown as McpToolContext;
  registerResourceReadTools(server, ctx);
  return handlers;
};

/**
 * Invokes a registered tool handler and parses its JSON response payload.
 *
 * @param handlers - Map of registered handlers.
 * @param name - Tool name.
 * @param input - Tool arguments.
 * @returns Parsed JSON body and error flag.
 */
const call = async (
  handlers: Map<string, ToolHandler>,
  name: string,
  input: Record<string, unknown>,
): Promise<{ payload: Record<string, unknown>; isError: boolean }> => {
  const handler = handlers.get(name);
  if (handler === undefined) throw new Error(`${name} not registered`);
  const result = (await handler(input)) as ToolResult;
  const text = result.content?.[0]?.text ?? "";
  return { payload: JSON.parse(text) as Record<string, unknown>, isError: result.isError === true };
};

beforeEach(() => {
  findFirst.mockReset();
  getAllEditions.mockReset();
  getAllPages.mockReset();
  getAllRegions.mockReset();
  getAllSections.mockReset();
});

describe("MediaScopedCodeListSchema", () => {
  it("requires at least one of mediaUid or layoutUid", () => {
    expect(() => MediaScopedCodeListSchema.parse({})).toThrow();
    expect(MediaScopedCodeListSchema.parse({ mediaUid: "media-1" })).toEqual({ mediaUid: "media-1" });
    expect(MediaScopedCodeListSchema.parse({ layoutUid: "layout-1" })).toEqual({
      layoutUid: "layout-1",
    });
  });
});

describe("media-scoped code list tools", () => {
  it.each([
    ["layout.editions.list", getAllEditions, { uid: "ed-1", id: 10, name: "10판" }],
    ["layout.pages.list", getAllPages, { uid: "pg-1", name: "1" }],
    ["layout.regions.list", getAllRegions, { uid: "rg-1", code: "AA", name: "전국" }],
    ["layout.sections.list", getAllSections, { uid: "sc-1", code: "A", name: "종합" }],
  ] as const)("%s queries active items scoped by mediaUid", async (toolName, serviceSpy, row) => {
    serviceSpy.mockResolvedValue({ items: [row], total: 1 });
    const handlers = setupTools();

    const { payload, isError } = await call(handlers, toolName, { mediaUid: "media-1" });

    expect(isError).toBe(false);
    expect(serviceSpy).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({
        mediaUid: "media-1",
        isUse: true,
        sortBy: "sort",
        sortOrder: "asc",
      }),
    );
    expect(serviceSpy.mock.calls[0]?.[1]).not.toHaveProperty("page");
    expect(serviceSpy.mock.calls[0]?.[1]).not.toHaveProperty("limit");
    expect(payload).toEqual({ ok: true, mediaUid: "media-1", items: [row], total: 1 });
  });

  it("derives mediaUid from layoutUid within the caller's company", async () => {
    findFirst.mockResolvedValue({
      editionUid: "edition-1",
      plan: {
        page: 1,
        sectionUid: "section-1",
        regionUid: "region-1",
        publish: { pubDate: "20261117", mediaUid: "media-from-layout" },
      },
    });
    getAllRegions.mockResolvedValue({ items: [{ uid: "rg-1", name: "전국" }], total: 1 });
    const handlers = setupTools();

    const { payload, isError } = await call(handlers, "layout.regions.list", {
      layoutUid: "layout-1",
    });

    expect(isError).toBe(false);
    expect(getAllRegions).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({ mediaUid: "media-from-layout", isUse: true }),
    );
    expect(payload).toMatchObject({ ok: true, mediaUid: "media-from-layout", total: 1 });
  });

  it("returns NOT_FOUND when layoutUid is missing or outside company scope", async () => {
    findFirst.mockResolvedValue(null);
    const handlers = setupTools();

    const { payload, isError } = await call(handlers, "layout.editions.list", {
      layoutUid: "foreign-layout",
    });

    expect(isError).toBe(true);
    expect(payload).toMatchObject({ ok: false, code: ErrorCode.NOT_FOUND });
    expect(getAllEditions).not.toHaveBeenCalled();
  });

  it("rejects callers without layout:read", async () => {
    const handlers = setupTools([]);

    const { payload, isError } = await call(handlers, "layout.pages.list", {
      mediaUid: "media-1",
    });

    expect(isError).toBe(true);
    expect(payload).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
    expect(getAllPages).not.toHaveBeenCalled();
  });
});
