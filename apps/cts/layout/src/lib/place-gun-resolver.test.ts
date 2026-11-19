import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ArticleResponse, ImageResponse } from "@publix/cts-dto";
import type { PlaceGunPlaceOp } from "@publix/dto";

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));

vi.mock("@publix/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@publix/core")>();
  return { ...actual, fetchApi };
});

const { resolvePlaceGunItem } = await import("./place-gun-resolver");
const { ApiError, ErrorCode } = await import("@publix/core");

/**
 * Builds a complete article response for condition checks.
 *
 * @param overrides - Fields to override on the defaults
 * @returns Article response fixture
 */
const articleFixture = (overrides: Partial<ArticleResponse> = {}): ArticleResponse => ({
  uid: "article-1",
  mediaUid: "media-1",
  companyUid: "company-1",
  companyName: "회사",
  mediaName: "매체",
  deptUid: "dept-1",
  pubDate: "20261117",
  editionUid: "edition-1",
  sectionUid: "section-1",
  regionUid: "region-1",
  page: 3,
  title: "제목",
  content: "본문",
  charCount: 2,
  manuscriptPages: 0.1,
  byline: "기자",
  isFixed: false,
  isLock: false,
  lockUserUid: null,
  orgId: null,
  version: 1,
  editionName: "조간",
  sectionName: "종합",
  createdUserName: null,
  updatedUserName: null,
  createdAt: "2026-11-17T00:00:00.000Z",
  updatedAt: "2026-11-17T00:00:00.000Z",
  ...overrides,
});

/**
 * Builds a complete image response for condition checks.
 *
 * @param overrides - Fields to override on the defaults
 * @returns Image response fixture
 */
const imageFixture = (overrides: Partial<ImageResponse> = {}): ImageResponse => ({
  uid: "image-1",
  mediaUid: "media-1",
  companyUid: "company-1",
  companyName: "회사",
  mediaName: "매체",
  pubDate: "20261117",
  editionUid: "edition-1",
  sectionUid: "section-1",
  regionUid: "region-1",
  regionName: "지역",
  page: 3,
  baseCode: 1,
  height: 100,
  width: 200,
  resolution: 300,
  extension: "jpg",
  fileSize: 1000,
  colorType: "CMYK",
  imageType: "IMAGE",
  title: "사진",
  description: "설명",
  isFixed: false,
  skipPathExtraction: false,
  isLock: false,
  lockUserUid: null,
  orgId: null,
  version: 1,
  createdAt: "2026-11-17T00:00:00.000Z",
  updatedAt: "2026-11-17T00:00:00.000Z",
  editionName: "조간",
  sectionName: "종합",
  createdUserName: null,
  updatedUserName: null,
  ...overrides,
});

const expected = {
  mediaUid: "media-1",
  pubDate: "20261117",
  editionUid: "edition-1",
  sectionUid: "section-1",
  regionUid: "region-1",
  pageNumber: 3,
};

/**
 * Builds a place op with enforceable expected conditions.
 *
 * @param overrides - Fields to override on the defaults
 * @returns Parsed place op
 */
const placeOp = (overrides: Partial<PlaceGunPlaceOp> = {}): PlaceGunPlaceOp => ({
  op: "placeGun.place",
  targetFrameId: "f1",
  sourceKind: "article",
  sourceUid: "article-1",
  expectedConditions: expected,
  enforceConditions: true,
  ...overrides,
});

beforeEach(() => {
  fetchApi.mockReset();
});

describe("resolvePlaceGunItem", () => {
  it("fetches an article and builds the article PlaceGun item", async () => {
    fetchApi.mockResolvedValue(articleFixture());

    const item = await resolvePlaceGunItem(placeOp());

    expect(fetchApi).toHaveBeenCalledWith("/desk/article/article-1");
    expect(item).toEqual({
      contentType: "text",
      subType: "article",
      title: "제목",
      sourceId: "article-1",
      content: { uid: "article-1", title: "제목", body: "본문", byline: "기자" },
    });
  });

  it("maps an image onto the IMAGE/{uid} url with resolution as dpi", async () => {
    fetchApi.mockResolvedValue(imageFixture());

    const item = await resolvePlaceGunItem(
      placeOp({ sourceKind: "image", sourceUid: "image-1" }),
    );

    expect(fetchApi).toHaveBeenCalledWith("/desk/image/image-1");
    expect(item).toMatchObject({
      contentType: "image",
      subType: "image",
      sourceId: "image-1",
      content: {
        uid: "image-1",
        caption: "설명",
        url: "IMAGE/image-1",
        width: 200,
        height: 100,
        dpi: 300,
      },
    });
  });

  it("translates a 404 fetch failure into NOT_FOUND", async () => {
    fetchApi.mockRejectedValue(
      new ApiError(404, "Article not found", {}, ErrorCode.NOT_FOUND),
    );

    await expect(resolvePlaceGunItem(placeOp())).rejects.toMatchObject({
      name: "PlaceGunSourceError",
      code: ErrorCode.NOT_FOUND,
    });
  });

  it("treats an empty 204 body as NOT_FOUND", async () => {
    fetchApi.mockResolvedValue(undefined);

    await expect(resolvePlaceGunItem(placeOp())).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it("rejects content whose conditions do not match the layout", async () => {
    fetchApi.mockResolvedValue(articleFixture({ pubDate: "20261118" }));

    await expect(resolvePlaceGunItem(placeOp())).rejects.toMatchObject({
      code: ErrorCode.CONTENT_CONDITION_MISMATCH,
      details: { actual: { pubDate: "20261118" } },
    });
  });

  it("checks only mediaUid for fixed content", async () => {
    fetchApi.mockResolvedValue(
      articleFixture({ isFixed: true, pubDate: "20200101", page: 99 }),
    );

    const item = await resolvePlaceGunItem(placeOp());

    expect(item.sourceId).toBe("article-1");
  });

  it("still rejects fixed content from another media", async () => {
    fetchApi.mockResolvedValue(articleFixture({ isFixed: true, mediaUid: "media-other" }));

    await expect(resolvePlaceGunItem(placeOp())).rejects.toMatchObject({
      code: ErrorCode.CONTENT_CONDITION_MISMATCH,
    });
  });

  it("allows records whose regionUid is null or sectionUid differs (matching UI sidebar)", async () => {
    fetchApi.mockResolvedValue(articleFixture({ regionUid: null, sectionUid: "section-other" }));

    const item = await resolvePlaceGunItem(placeOp());

    expect(item.sourceId).toBe("article-1");
  });

  it("skips condition checks when enforceConditions is false", async () => {
    fetchApi.mockResolvedValue(articleFixture({ pubDate: "20261118" }));

    const item = await resolvePlaceGunItem(placeOp({ enforceConditions: false }));

    expect(item.sourceId).toBe("article-1");
  });
});
