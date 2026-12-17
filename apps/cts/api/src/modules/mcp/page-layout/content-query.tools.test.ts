import { beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode } from "@publix/core";
import { layoutContentArticlesSchema } from "@publix/cts-dto";

const { findFirst, getAllArticles, getAllImages } = vi.hoisted(() => ({
  findFirst: vi.fn(),
  getAllArticles: vi.fn(),
  getAllImages: vi.fn(),
}));

vi.mock("@publix/cts-db", () => ({
  prisma: { pageLayout: { findFirst } },
}));

vi.mock("@/modules/desk/article/article.service", () => ({
  ArticleService: class {
    getAll = getAllArticles;
  },
}));

vi.mock("@/modules/desk/image/image.service", () => ({
  ImageService: class {
    getAll = getAllImages;
  },
}));

const { normalizeConditions, registerContentQueryTools, resolveLayoutConditions } = await import(
  "./tools/content-query.tools"
);
type McpToolContext = import("@publix/layout-session").McpToolContext;

const CONDITIONS = {
  mediaUid: "media-1",
  pubDate: "20261117",
  editionUid: "edition-1",
  sectionUid: "section-1",
  regionUid: "region-1",
  pageNumber: 3,
};

beforeEach(() => {
  findFirst.mockReset();
});

describe("resolveLayoutConditions", () => {
  it("derives the six-tuple from the layout inside the company scope", async () => {
    findFirst.mockResolvedValue({
      editionUid: "edition-1",
      plan: {
        page: 3,
        sectionUid: "section-1",
        regionUid: "region-1",
        publish: { pubDate: "20261117", mediaUid: "media-1" },
      },
    });

    const result = await resolveLayoutConditions("company-1", "layout-1");

    expect(result).toEqual(CONDITIONS);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { uid: "layout-1", plan: { publish: { media: { companyUid: "company-1" } } } },
      }),
    );
  });

  it("returns NOT_FOUND for a layout outside the company or missing", async () => {
    findFirst.mockResolvedValue(null);

    await expect(resolveLayoutConditions("company-1", "layout-x")).rejects.toMatchObject({
      status: 404,
      code: ErrorCode.NOT_FOUND,
    });
  });
});

describe("normalizeConditions", () => {
  it("uses UI sidebar defaults for preset layout (no section/region filter, isFixed false)", () => {
    const { effective, sources } = normalizeConditions(CONDITIONS, "layout", undefined);

    expect(effective).toEqual({
      mediaUid: "media-1",
      pubDate: "20261117",
      editionUid: "edition-1",
      pageNumber: 3,
      isFixed: false,
    });
    expect(sources).toMatchObject({
      mediaUid: "layout",
      pubDate: "layout",
      editionUid: "layout",
      pageNumber: "layout",
      isFixed: "preset",
      sectionUid: "omitted",
      regionUid: "omitted",
    });
  });

  it("defaults imageType to IMAGE for preset layout on image queries", () => {
    const { effective, sources } = normalizeConditions(CONDITIONS, "layout", undefined, "image");

    expect(effective).toEqual({
      mediaUid: "media-1",
      pubDate: "20261117",
      editionUid: "edition-1",
      pageNumber: 3,
      isFixed: false,
      imageType: "IMAGE",
    });
    expect(sources.imageType).toBe("preset");
  });

  it("keeps only mediaUid for preset media", () => {
    const { effective, sources } = normalizeConditions(CONDITIONS, "media", undefined);

    expect(effective).toEqual({ mediaUid: "media-1" });
    expect(sources.mediaUid).toBe("preset");
  });

  it("sets isFixed for preset fixed and ignores date/page/edition/region", () => {
    const { effective, sources } = normalizeConditions(CONDITIONS, "fixed", undefined);

    expect(effective).toEqual({ mediaUid: "media-1", isFixed: true });
    expect(sources.mediaUid).toBe("preset");
    expect(sources.isFixed).toBe("preset");
    expect(sources.pubDate).toBeUndefined();
    expect(sources.pageNumber).toBeUndefined();
  });

  it("keeps imageType IMAGE for preset fixed on image queries", () => {
    const { effective, sources } = normalizeConditions(CONDITIONS, "fixed", undefined, "image");

    expect(effective).toEqual({ mediaUid: "media-1", isFixed: true, imageType: "IMAGE" });
    expect(sources.imageType).toBe("preset");
  });

  it("applies sidebar overrides and removes filters on null", () => {
    const { effective, sources } = normalizeConditions(CONDITIONS, "layout", {
      pubDate: "20261118",
      regionUid: "region-2",
      pageNumber: null,
      isFixed: null,
    });

    expect(effective.pubDate).toBe("20261118");
    expect(effective.regionUid).toBe("region-2");
    expect(effective.pageNumber).toBeUndefined();
    expect(effective.isFixed).toBeUndefined();
    expect(sources.pubDate).toBe("override");
    expect(sources.regionUid).toBe("override");
    expect(sources.pageNumber).toBe("removed");
    expect(sources.isFixed).toBe("removed");
  });

  it("drops date/page/edition/region when isFixed is forced on", () => {
    const { effective, sources } = normalizeConditions(CONDITIONS, "layout", {
      isFixed: true,
      pageNumber: 9,
      regionUid: "region-1",
    });

    expect(effective).toEqual({ mediaUid: "media-1", isFixed: true });
    expect(sources.pubDate).toBe("ignored:fixed");
    expect(sources.pageNumber).toBe("ignored:fixed");
    expect(sources.editionUid).toBe("ignored:fixed");
    expect(sources.regionUid).toBe("ignored:fixed");
  });

  it("applies imageType only for image overrides and allows clearing with null", () => {
    const { effective, sources } = normalizeConditions(
      CONDITIONS,
      "layout",
      { imageType: "CUT" },
      "image",
    );

    expect(effective.imageType).toBe("CUT");
    expect(sources.imageType).toBe("override");

    const cleared = normalizeConditions(CONDITIONS, "layout", { imageType: null }, "image");
    expect(cleared.effective.imageType).toBeUndefined();
    expect(cleared.sources.imageType).toBe("removed");
  });
});

describe("layoutContentArticlesSchema", () => {
  it("defaults to layout preset, page asc, and no content", () => {
    const parsed = layoutContentArticlesSchema.parse({ layoutUid: "layout-1" });

    expect(parsed).toMatchObject({
      preset: "layout",
      sortBy: "page",
      sortOrder: "asc",
      includeContent: false,
    });
  });

  it("strips conditions outside the sidebar scope", () => {
    const parsed = layoutContentArticlesSchema.parse({
      layoutUid: "layout-1",
      conditions: { sectionUid: "section-x", search: "hi", isLock: true },
    });

    expect(parsed.conditions).toEqual({});
  });
});

const ARTICLE_ROW = {
  uid: "article-1",
  title: "제목",
  byline: "기자",
  page: 3,
  pubDate: "20261117",
  editionName: "조간",
  sectionName: "종합",
  regionUid: "region-1",
  charCount: 6,
  manuscriptPages: 0.1,
  isFixed: false,
  isLock: false,
  content: "본문 텍스트입니다",
};

const IMAGE_ROW = {
  uid: "image-1",
  title: "사진",
  description: "설명",
  width: 200,
  height: 100,
  resolution: 300,
  extension: "jpg",
  fileSize: 1000,
  colorType: "CMYK",
  imageType: "IMAGE",
  baseCode: 1,
  page: 3,
  pubDate: "20261117",
  sectionName: "종합",
  regionName: "지역",
  isFixed: false,
  isLock: false,
};

type ToolHandler = (input: Record<string, unknown>) => Promise<unknown>;
type ToolResult = { isError?: boolean; content?: { text?: string }[] };

/**
 * Registers the content-query tools on a recorder server.
 *
 * @param scopes - Agent credential scopes.
 * @returns Registered tool handlers by name.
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
  registerContentQueryTools(server, ctx);
  return handlers;
};

/**
 * Runs a registered tool handler and parses its JSON body.
 *
 * @param handlers - Registered handlers.
 * @param name - Tool name.
 * @param input - Tool arguments.
 * @returns Parsed payload and the error flag.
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

/** Shared layout lookup fixture. */
const layoutRow = {
  editionUid: "edition-1",
  plan: {
    page: 3,
    sectionUid: "section-1",
    regionUid: "region-1",
    publish: { pubDate: "20261117", mediaUid: "media-1" },
  },
};

describe("layout.content.articles handler", () => {
  beforeEach(() => {
    findFirst.mockReset();
    getAllArticles.mockReset();
    getAllImages.mockReset();
    findFirst.mockResolvedValue(layoutRow);
    getAllArticles.mockResolvedValue({ items: [ARTICLE_ROW], total: 1 });
  });

  it("maps the effective UI-aligned layout conditions into the service query", async () => {
    const handlers = setupTools();

    const { payload, isError } = await call(handlers, "layout.content.articles", {
      layoutUid: "layout-1",
      preset: "layout",
      conditions: { pageNumber: null },
      sortBy: "page",
      sortOrder: "asc",
      includeContent: false,
    });

    expect(isError).toBe(false);
    expect(getAllArticles).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({
        mediaUid: "media-1",
        pubDate: "20261117",
        editionUid: "edition-1",
        isFixed: false,
        sortBy: "page",
        sortOrder: "asc",
      }),
    );
    const serviceQuery = getAllArticles.mock.calls[0]?.[1];
    expect(serviceQuery).not.toHaveProperty("pageNumber");
    expect(serviceQuery).not.toHaveProperty("sectionUid");
    expect(serviceQuery).not.toHaveProperty("regionUid");
    expect(payload).toMatchObject({
      ok: true,
      layout: { layoutUid: "layout-1", mediaUid: "media-1", pageNumber: 3 },
      query: { preset: "layout", effective: { mediaUid: "media-1", isFixed: false } },
      total: 1,
    });
    const items = payload.items as Record<string, unknown>[];
    expect(items[0]).toMatchObject({ uid: "article-1", contentPreview: "본문 텍스트입니다" });
    expect(items[0]).not.toHaveProperty("content");
  });

  it("promotes a limit-only request to page 1 instead of scanning every row", async () => {
    const handlers = setupTools();

    await call(handlers, "layout.content.articles", {
      layoutUid: "layout-1",
      preset: "layout",
      sortBy: "page",
      sortOrder: "asc",
      includeContent: false,
      limit: 10,
    });

    expect(getAllArticles.mock.calls[0]?.[1]).toMatchObject({ page: 1, limit: 10 });
  });

  it("includes the full body only when includeContent is true", async () => {
    const handlers = setupTools();

    const { payload } = await call(handlers, "layout.content.articles", {
      layoutUid: "layout-1",
      preset: "layout",
      sortBy: "page",
      sortOrder: "asc",
      includeContent: true,
    });

    const items = payload.items as Record<string, unknown>[];
    expect(items[0]).toMatchObject({ content: "본문 텍스트입니다" });
  });

  it("rejects callers without layout:read", async () => {
    const handlers = setupTools([]);

    const { payload, isError } = await call(handlers, "layout.content.articles", {
      layoutUid: "layout-1",
      preset: "layout",
      sortBy: "page",
      sortOrder: "asc",
      includeContent: false,
    });

    expect(isError).toBe(true);
    expect(payload).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
    expect(getAllArticles).not.toHaveBeenCalled();
  });
});

describe("layout.content.images handler", () => {
  beforeEach(() => {
    findFirst.mockReset();
    getAllImages.mockReset();
    findFirst.mockResolvedValue(layoutRow);
    getAllImages.mockResolvedValue({ items: [IMAGE_ROW], total: 1 });
  });

  it("defaults to imageType IMAGE and isFixed false for layout preset", async () => {
    const handlers = setupTools();

    const { isError } = await call(handlers, "layout.content.images", {
      layoutUid: "layout-1",
      preset: "layout",
      sortBy: "page",
      sortOrder: "asc",
    });

    expect(isError).toBe(false);
    expect(getAllImages).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({
        mediaUid: "media-1",
        pubDate: "20261117",
        editionUid: "edition-1",
        pageNumber: 3,
        isFixed: false,
        imageType: "IMAGE",
      }),
    );
    expect(getAllImages.mock.calls[0]?.[1]).not.toHaveProperty("regionUid");
    expect(getAllImages.mock.calls[0]?.[1]).not.toHaveProperty("sectionUid");
  });

  it("forwards the imageType override and returns summaries without binary data", async () => {
    const handlers = setupTools();

    const { payload, isError } = await call(handlers, "layout.content.images", {
      layoutUid: "layout-1",
      preset: "layout",
      conditions: { imageType: "CUT" },
      sortBy: "page",
      sortOrder: "asc",
    });

    expect(isError).toBe(false);
    expect(getAllImages).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({ mediaUid: "media-1", imageType: "CUT" }),
    );
    const items = payload.items as Record<string, unknown>[];
    expect(items[0]).toMatchObject({ uid: "image-1", imageType: "IMAGE", regionName: "지역" });
  });
});
