import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PageLayoutResponse } from "@publix/cts-dto";
import type { LayoutAgentExecutor } from "@publix/layout-editor";

const { fetchApiMock } = vi.hoisted(() => ({ fetchApiMock: vi.fn() }));

vi.mock("@publix/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@publix/core")>();
  return {
    ...actual,
    fetchApi: fetchApiMock,
  };
});

import { buildCtsWebMcpTools } from "./cts-web-mcp-tools";

const pageLayoutFixture: PageLayoutResponse = {
  uid: "layout-1",
  version: 1,
  planUid: "plan-1",
  editionUid: "edition-1",
  status: "EDIT",
  isLock: true,
  pressedCount: 0,
  pressedAt: null,
  mediaUid: "media-1",
  mediaName: "테스트일보",
  pubDate: "20261124",
  page: 3,
  pageName: "종합",
  sectionName: "정치",
  sectionPage: 1,
  regionUid: "region-1",
  regionName: "서울",
  colorType: "CMYK",
  adInfoName: null,
  workerUserName: null,
  lockUserUid: "user-1",
  lockUserName: "테스터",
  editionName: "초판",
  editionSort: 1,
  updatedAt: null,
};

const parseJson = (res: { content: { text: string }[] }): Record<string, unknown> =>
  JSON.parse(res.content[0]?.text ?? "{}") as Record<string, unknown>;

describe("buildCtsWebMcpTools", () => {
  beforeEach(() => {
    fetchApiMock.mockReset();
  });

  it("builds 7 CTS host tools (4 media codes + 2 content queries + placeGun.place)", () => {
    const fakeExecutor = {} as LayoutAgentExecutor;
    const tools = buildCtsWebMcpTools({
      pageLayout: pageLayoutFixture,
      executor: fakeExecutor,
    });
    expect(tools.map((t) => t.name)).toEqual([
      "layout.editions.list",
      "layout.pages.list",
      "layout.regions.list",
      "layout.sections.list",
      "layout.content.articles",
      "layout.content.images",
      "layout.placeGun.place",
    ]);
  });

  it("queries media-scoped code lists defaulting to active pageLayout.mediaUid", async () => {
    fetchApiMock.mockResolvedValue({ items: [{ uid: "ed-1", name: "초판" }], total: 1 });
    const fakeExecutor = {} as LayoutAgentExecutor;
    const tools = buildCtsWebMcpTools({
      pageLayout: pageLayoutFixture,
      executor: fakeExecutor,
    });
    const editions = tools.find((t) => t.name === "layout.editions.list");
    expect(editions).toBeDefined();
    if (!editions) return;

    const res = await editions.execute({});
    expect(res.isError).toBeUndefined();
    expect(fetchApiMock).toHaveBeenCalledWith(expect.stringContaining("/code/edition?"));
    expect(fetchApiMock).toHaveBeenCalledWith(expect.stringContaining("mediaUid=media-1"));
    expect(parseJson(res)).toMatchObject({ ok: true, mediaUid: "media-1", total: 1 });
  });

  it("queries articles using layout preset defaults and forwards placeGun.place through executor", async () => {
    fetchApiMock.mockResolvedValue({
      items: [
        {
          uid: "art-1",
          title: "헤드라인",
          byline: null,
          page: 3,
          pubDate: "20261124",
          editionName: "초판",
          sectionName: "정치",
          regionUid: "region-1",
          charCount: 120,
          manuscriptPages: 1,
          isFixed: false,
          isLock: false,
          content: "본문 내용입니다.",
        },
      ],
      total: 1,
    });

    const executeApply = vi.fn(async () => ({
      ok: true as const,
      revision: 9,
      data: {
        revision: 9,
        historyId: "h-9",
        appliedOps: 1,
        inverseOps: [],
        warnings: [],
        createdIds: [],
        deletedIds: [],
      },
    }));
    const fakeExecutor = { executeApply } as unknown as LayoutAgentExecutor;

    const tools = buildCtsWebMcpTools({
      pageLayout: pageLayoutFixture,
      executor: fakeExecutor,
    });

    const articlesTool = tools.find((t) => t.name === "layout.content.articles")!;
    const articlesRes = await articlesTool.execute({});
    expect(parseJson(articlesRes)).toMatchObject({
      ok: true,
      total: 1,
      items: [{ uid: "art-1", contentPreview: "본문 내용입니다." }],
    });

    const placeTool = tools.find((t) => t.name === "layout.placeGun.place")!;
    const placeRes = await placeTool.execute({
      intent: "기사 배치",
      targetFrameId: "frame-body",
      articleUid: "art-1",
    });
    expect(placeRes.isError).toBeUndefined();
    expect(executeApply).toHaveBeenCalledWith(
      expect.objectContaining({ agentKey: "webmcp" }),
      expect.any(String),
      expect.objectContaining({
        intent: "기사 배치",
        strictRevision: false,
        ops: [
          expect.objectContaining({
            op: "placeGun.place",
            targetFrameId: "frame-body",
            sourceKind: "article",
            sourceUid: "art-1",
            expectedConditions: expect.objectContaining({
              mediaUid: "media-1",
              pubDate: "20261124",
              editionUid: "edition-1",
              pageNumber: 3,
            }),
          }),
        ],
      }),
    );
  });
});

