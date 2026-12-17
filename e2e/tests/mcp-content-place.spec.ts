import { randomUUID } from "node:crypto";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { getE2eConfig, type E2eConfig } from "../lib/env";
import {
  login,
  releaseLayoutLock,
  revokeGrant,
  getDeptUid,
  createArticle,
  createImage,
  deleteArticle,
  deleteImage,
} from "../lib/api";
import { connectMcpViaConsent, callTool, type McpClient, type JsonResult } from "../lib/mcp";

/**
 * End-to-end test for the Phase B MCP tools — content query
 * (`layout.content.articles` / `layout.content.images`) and Place Gun placement
 * (`layout.placeGun.place`, `layout.batch.apply` with multiple place ops).
 *
 * The suite drives the real credential-issuance flow, seeds article/image rows
 * through the REST API, creates role-bearing frames via `layout.frame.create`,
 * then places content by uid and verifies the injection through `layout.text.get`
 * / `layout.image.get`.
 */

/** Minimal valid PNG used as a placeholder image source before Place Gun injection. */
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Layout conditions resolved from the `layout.content.articles` response. */
type LayoutConditions = {
  mediaUid: string;
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid: string | null;
  pageNumber: number;
};

/** Minimal item shape compared between UI sidebar API responses and MCP content queries. */
type ContentListSummary = {
  items: { uid: string; title: string }[];
  total: number;
};

const openSidebarPanel = async (page: Page, label: string): Promise<void> => {
  const tab = page.getByRole("tab", { name: label });
  if ((await tab.count()) > 0) {
    await tab.click();
    return;
  }
  await page.getByRole("button", { name: "더 많은 패널 탭" }).click();
  await page.getByRole("menuitem", { name: label }).click();
};

test.describe.serial("MCP 콘텐츠 조회·Place Gun 배치", () => {
  let cfg: E2eConfig;
  let mcp: McpClient;
  let context: BrowserContext;
  let page: Page;
  let accessToken = "";
  let grantUid = "";
  let sessionKey = "";
  let revision = 0;
  let pageId = "";

  // 지면 조건 (layout.content.articles → layout)
  let mediaUid = "";
  let pubDate = "";
  let editionUid = "";
  let sectionUid = "";
  let regionUid: string | null = null;
  let pageNumber = 0;

  // 시드 콘텐츠 uid
  let articleUid = "";
  let article2Uid = "";
  let imageUid = "";
  let image2Uid = "";
  let mismatchedArticleUid = "";

  // role 프레임 id
  let groupArticle = "";
  let titleFrame = "";
  let bodyFrame = "";
  let groupImage = "";
  let imageFrame = "";
  let captionFrame = "";
  let rolelessFrame = "";
  let groupArticle2 = "";
  let titleFrame2 = "";
  let bodyFrame2 = "";
  let mismatchFrame = "";
  let undoFrame = "";
  let conflictFrame = "";
  let batchBodyFrame = "";
  let batchImageFrame = "";

  /**
   * Calls a write tool with the required optimistic-concurrency envelope and
   * advances the tracked revision from the result.
   *
   * @param tool - Tool name.
   * @param args - Tool-specific arguments (without the envelope fields).
   * @param intent - Audit intent label.
   * @returns The tool result payload.
   */
  const write = async (
    tool: string,
    args: Record<string, unknown>,
    intent = tool,
  ): Promise<JsonResult> => {
    const result = await callTool(mcp.client, tool, {
      layoutUid: cfg.layoutUid,
      sessionKey,
      baseRevision: revision,
      idempotencyKey: randomUUID(),
      intent,
      ...args,
    });
    expect(result.ok, `write ${tool}: ${JSON.stringify(result)}`).toBe(true);
    if (typeof result.revision === "number") revision = result.revision;
    return result;
  };

  /**
   * Creates a frame via `layout.frame.create` and returns its id.
   *
   * @param type - Frame content type (`frame` | `text-frame` | `image` | `table`).
   * @param role - Optional frame role (e.g. `title`, `body`, `group-article`).
   * @param content - Content model (string for text-frame, record otherwise).
   * @param parentId - Parent container id (page or a group frame).
   * @param top - Vertical offset (relative to the parent).
   * @returns The created frame id.
   * @throws {Error} When the tool returns no created id.
   */
  const createFrame = async (
    type: string,
    role: string | undefined,
    content: unknown,
    parentId: string,
    top: number,
  ): Promise<string> => {
    const result = await write("layout.frame.create", {
      parentId,
      type,
      rect: { left: 5, top, width: 60, height: 30 },
      position: "absolute",
      ...(role !== undefined && { role }),
      ...(content !== undefined && { content }),
    });
    const createdIds = result.createdIds as unknown;
    if (!Array.isArray(createdIds) || typeof createdIds[0] !== "string") {
      throw new Error("frame.create returned no createdIds");
    }
    return createdIds[0];
  };

  /**
   * Creates a `group-article` frame with nested `title`/`body` role frames.
   *
   * @param top - Page-level vertical offset for the group frame.
   * @returns The group/title/body frame ids.
   */
  const createArticleGroup = async (top: number): Promise<{
    group: string;
    title: string;
    body: string;
  }> => {
    const group = await createFrame("frame", "group-article", undefined, pageId, top);
    const title = await createFrame("text-frame", "title", "", group, 2);
    const body = await createFrame("text-frame", "body", "", group, 14);
    return { group, title, body };
  };

  /**
   * Creates a `group-image` frame with nested `image`/`caption` role frames.
   *
   * @param top - Page-level vertical offset for the group frame.
   * @returns The group/image/caption frame ids.
   */
  const createImageGroup = async (top: number): Promise<{
    group: string;
    image: string;
    caption: string;
  }> => {
    const group = await createFrame("frame", "group-image", undefined, pageId, top);
    const image = await createFrame(
      "image",
      "image",
      { type: "image", dpi: 300, url: TINY_PNG },
      group,
      2,
    );
    const caption = await createFrame("text-frame", "caption", "", group, 14);
    return { group, image, caption };
  };

  /**
   * Calls `layout.placeGun.place` with the write envelope and returns the raw
   * payload without asserting success (negative cases return `ok: false`).
   *
   * @param args - Tool-specific arguments (targetFrameId + articleUid/imageUid + flags).
   * @returns The raw tool payload.
   */
  const place = async (args: Record<string, unknown>): Promise<JsonResult> =>
    callTool(mcp.client, "layout.placeGun.place", {
      layoutUid: cfg.layoutUid,
      sessionKey,
      baseRevision: revision,
      idempotencyKey: randomUUID(),
      intent: "layout.placeGun.place",
      ...args,
    });

  test.beforeAll(async ({ browser }) => {
    cfg = getE2eConfig();

    // 자격 증명 발급 체인 (셀프서비스)
    accessToken = await login(cfg.apiUrl, cfg.loginId, cfg.password);
    await releaseLayoutLock(cfg.apiUrl, accessToken, cfg.layoutUid);

    // Reuse the human session acquired above — a second login would invalidate it
    // under the single-session policy.
    const consent = await connectMcpViaConsent(
      browser,
      cfg.apiUrl,
      { loginId: cfg.loginId, password: cfg.password },
      { accessToken },
    );
    mcp = consent.mcp;
    grantUid = consent.grantUid;

    // 지면 조건 도출 (빈 지면·세션 attach 이전에도 layout 메타데이터는 반환된다)
    const cond = await callTool(mcp.client, "layout.content.articles", { layoutUid: cfg.layoutUid });
    expect(cond.ok, `content.articles: ${JSON.stringify(cond)}`).toBe(true);
    const layout = cond.layout as LayoutConditions;
    mediaUid = String(layout.mediaUid);
    pubDate = String(layout.pubDate);
    editionUid = String(layout.editionUid);
    sectionUid = String(layout.sectionUid);
    regionUid = layout.regionUid === null ? null : String(layout.regionUid);
    pageNumber = Number(layout.pageNumber);

    // 기사 시드용 dept uid
    const deptUid = await getDeptUid(cfg.apiUrl, accessToken);

    // 지면 조건과 일치하는 콘텐츠 + 불일치 콘텐츠 시드 (UI가 열리기 전에 생성해 초기 목록에 포함)
    // articleUid/imageUid는 실제 운영 데이터와 동일하게 regionUid 없이(null) 시드해 기본 조회/배치 호환을 함께 검증
    const articleBase = {
      mediaUid,
      deptUid,
      pubDate,
      editionUid,
      sectionUid,
      page: pageNumber,
    };

    articleUid = (
      await createArticle(cfg.apiUrl, accessToken, {
        ...articleBase,
        title: "E2E 기사 제목",
        content: "E2E 기사 본문입니다.",
        byline: "E2E 기자",
      })
    ).uid;

    article2Uid = (
      await createArticle(cfg.apiUrl, accessToken, {
        ...articleBase,
        ...(regionUid !== null ? { regionUid } : {}),
        title: "E2E 두번째 기사",
        content: "두번째 기사 본문입니다.",
      })
    ).uid;

    mismatchedArticleUid = (
      await createArticle(cfg.apiUrl, accessToken, {
        ...articleBase,
        page: pageNumber + 1,
        title: "E2E 조건 불일치 기사",
        content: "조건 불일치 본문입니다.",
      })
    ).uid;

    const imageBase = {
      mediaUid,
      pubDate,
      editionUid,
      sectionUid,
      page: pageNumber,
      baseCode: 1000,
      imageType: "IMAGE" as const,
    };

    imageUid = (
      await createImage(cfg.apiUrl, accessToken, {
        ...imageBase,
        title: "E2E 이미지",
        description: "E2E 이미지 캡션",
        width: 200,
        height: 100,
        resolution: 300,
      })
    ).uid;

    image2Uid = (
      await createImage(cfg.apiUrl, accessToken, {
        ...imageBase,
        ...(regionUid !== null ? { regionUid } : {}),
        title: "E2E 두번째 이미지",
        description: "두번째 이미지 캡션",
        width: 150,
        height: 80,
        resolution: 300,
      })
    ).uid;

    // 브라우저로 지면 열기
    context = await browser.newContext();
    await context.addCookies([{ name: "access_token", value: accessToken, url: cfg.uiUrl }]);
    page = await context.newPage();
    await page.goto(`${cfg.uiUrl}/editor/${cfg.layoutUid}`);
    await page.locator("x-layout-document").first().waitFor({ timeout: 30_000 });

    // attach + 승인
    const attachPromise = callTool(mcp.client, "layout.session.attach", { layoutUid: cfg.layoutUid });
    const approve = page.getByRole("button", { name: "승인" }).first();
    await approve.waitFor({ timeout: 30_000 });
    await approve.click();
    const attach = (await attachPromise) as JsonResult & { sessionKey?: unknown };
    expect(attach.ok).toBe(true);
    expect(typeof attach.sessionKey).toBe("string");
    sessionKey = attach.sessionKey as string;
    if (typeof attach.revision === "number") revision = attach.revision;

    // 첫 페이지 id + 기준 revision
    const summary = await callTool(mcp.client, "layout.document.summary", {
      layoutUid: cfg.layoutUid,
      sessionKey,
    });
    const pages = (summary.summary as { pages?: unknown[] }).pages ?? [];
    pageId = String((pages[0] as { id?: unknown } | undefined)?.id ?? "");
    expect(pageId.length).toBeGreaterThan(0);

    const info = await callTool(mcp.client, "layout.session.info", {
      layoutUid: cfg.layoutUid,
      sessionKey,
    });
    revision = Number((info.info as { revision?: unknown }).revision ?? revision);

    // role 프레임 생성 (그룹 + 독립 role/무role)
    const group1 = await createArticleGroup(10);
    groupArticle = group1.group;
    titleFrame = group1.title;
    bodyFrame = group1.body;

    const imgGroup = await createImageGroup(60);
    groupImage = imgGroup.group;
    imageFrame = imgGroup.image;
    captionFrame = imgGroup.caption;

    rolelessFrame = await createFrame("text-frame", undefined, "", pageId, 110);

    const group2 = await createArticleGroup(160);
    groupArticle2 = group2.group;
    titleFrame2 = group2.title;
    bodyFrame2 = group2.body;

    mismatchFrame = await createFrame("text-frame", "body", "", pageId, 220);
    undoFrame = await createFrame("text-frame", "body", "", pageId, 260);
    conflictFrame = await createFrame("text-frame", "body", "", pageId, 280);
    batchBodyFrame = await createFrame("text-frame", "body", "", pageId, 300);
    batchImageFrame = await createFrame(
      "image",
      "image",
      { type: "image", dpi: 300, url: TINY_PNG },
      pageId,
      340,
    );
  });

  test.afterAll(async () => {
    // 시드 콘텐츠 정리 (테스트 DB 오염 방지)
    if (cfg !== undefined && accessToken !== "") {
      await Promise.allSettled([
        ...(articleUid !== "" ? [deleteArticle(cfg.apiUrl, accessToken, articleUid)] : []),
        ...(article2Uid !== "" ? [deleteArticle(cfg.apiUrl, accessToken, article2Uid)] : []),
        ...(mismatchedArticleUid !== ""
          ? [deleteArticle(cfg.apiUrl, accessToken, mismatchedArticleUid)]
          : []),
        ...(imageUid !== "" ? [deleteImage(cfg.apiUrl, accessToken, imageUid)] : []),
        ...(image2Uid !== "" ? [deleteImage(cfg.apiUrl, accessToken, image2Uid)] : []),
      ]);
    }
    await mcp?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    if (cfg !== undefined && accessToken !== "") {
      if (grantUid !== "") {
        await revokeGrant(cfg.apiUrl, accessToken, grantUid).catch(() => undefined);
      }
      await releaseLayoutLock(cfg.apiUrl, accessToken, cfg.layoutUid).catch(() => undefined);
    }
  });

  // 1. 빈 지면 → role 프레임 생성 → 기사 조회(UI 동일 조건 기본값) → UID 배치 → text.get 검증
  test("기사 조회 후 body 프레임 배치 → title/body 주입 검증", async () => {
    // 실제 UI 기사 탭으로 전환 후 기본(비고정) 필터 조회 응답 캡처
    await openSidebarPanel(page, "기사");
    const uiArticleListPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/desk/article?") &&
        res.url().includes("isFixed=false") &&
        res.status() === 200,
      { timeout: 30_000 },
    );
    await page.getByRole("button", { name: "고정", exact: true }).click();
    await page.getByRole("button", { name: "비고정", exact: true }).click();
    const uiArticleRes = await uiArticleListPromise;
    const uiArticleJson = (await uiArticleRes.json()) as {
      data?: { items?: { uid: string; title: string }[]; total?: number };
    };
    const uiArticles: ContentListSummary = {
      items: (uiArticleJson.data?.items ?? []).map((i) => ({ uid: i.uid, title: i.title })),
      total: Number(uiArticleJson.data?.total ?? 0),
    };

    const list = await callTool(mcp.client, "layout.content.articles", { layoutUid: cfg.layoutUid });
    expect(list.ok).toBe(true);

    const query = list.query as {
      preset: string;
      effective: Record<string, unknown>;
      sources: Record<string, string>;
    };
    expect(query.preset).toBe("layout");
    expect(query.effective).toEqual({
      mediaUid,
      pubDate,
      editionUid,
      pageNumber,
      isFixed: false,
    });
    expect(query.sources).toEqual({
      mediaUid: "layout",
      pubDate: "layout",
      editionUid: "layout",
      pageNumber: "layout",
      isFixed: "preset",
      sectionUid: "omitted",
      regionUid: "omitted",
    });

    const items = list.items as { uid: string; title: string; contentPreview?: string }[];
    // 실제 UI 사이드바 기본 기사 목록과 건수·순서·항목 일치 검증
    expect(list.total).toBe(uiArticles.total);
    expect(items.slice(0, uiArticles.items.length).map((i) => ({ uid: i.uid, title: i.title }))).toEqual(
      uiArticles.items,
    );

    const seeded = items.find((i) => i.uid === articleUid);
    expect(seeded).toBeDefined();
    expect(seeded?.title).toBe("E2E 기사 제목");
    expect(seeded?.contentPreview).toContain("E2E 기사 본문");

    // UID 배치 (body 프레임 대상 — group-article 조상 → 그룹 모드 title+body 주입)
    const placed = await place({ targetFrameId: bodyFrame, articleUid });
    expect(placed.ok, `placeGun.place article: ${JSON.stringify(placed)}`).toBe(true);
    if (typeof placed.revision === "number") revision = placed.revision;

    const titleGet = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: titleFrame,
      sessionKey,
    });
    expect(JSON.stringify(titleGet.data)).toContain("E2E 기사 제목");

    const bodyGet = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: bodyFrame,
      sessionKey,
    });
    expect(JSON.stringify(bodyGet.data)).toContain("E2E 기사 본문");
  });

  // 2. 이미지 조회(UI 동일 조건 기본값) → 배치 → image.get (url/caption/dpi) 검증
  test("이미지 조회 후 image 프레임 배치 → url/caption/dpi 검증", async () => {
    // 실제 UI 화상 탭 클릭 → UI 사이드바의 기본 이미지 조회 응답 캡처
    const uiImageListPromise = page.waitForResponse(
      (res) => res.url().includes("/desk/image?") && res.status() === 200,
      { timeout: 30_000 },
    );
    await page.getByRole("tab", { name: "화상" }).click();
    const uiImageRes = await uiImageListPromise;
    const uiImageJson = (await uiImageRes.json()) as {
      data?: { items?: { uid: string; title: string }[]; total?: number };
    };
    const uiImages = {
      items: (uiImageJson.data?.items ?? []).map((i) => ({ uid: i.uid, title: i.title })),
      total: Number(uiImageJson.data?.total ?? 0),
    };

    const list = await callTool(mcp.client, "layout.content.images", { layoutUid: cfg.layoutUid });
    expect(list.ok).toBe(true);

    const query = list.query as {
      preset: string;
      effective: Record<string, unknown>;
      sources: Record<string, string>;
    };
    expect(query.preset).toBe("layout");
    expect(query.effective).toEqual({
      mediaUid,
      pubDate,
      editionUid,
      pageNumber,
      isFixed: false,
      imageType: "IMAGE",
    });
    expect(query.sources).toEqual({
      mediaUid: "layout",
      pubDate: "layout",
      editionUid: "layout",
      pageNumber: "layout",
      isFixed: "preset",
      imageType: "preset",
      sectionUid: "omitted",
      regionUid: "omitted",
    });

    const items = list.items as { uid: string; title: string }[];
    expect(list.total).toBe(uiImages.total);
    expect(items.slice(0, uiImages.items.length).map((i) => ({ uid: i.uid, title: i.title }))).toEqual(
      uiImages.items,
    );
    expect(items.some((i) => i.uid === imageUid)).toBe(true);

    const placed = await place({ targetFrameId: imageFrame, imageUid });
    expect(placed.ok, `placeGun.place image: ${JSON.stringify(placed)}`).toBe(true);
    if (typeof placed.revision === "number") revision = placed.revision;

    const imageGet = await callTool(mcp.client, "layout.image.get", {
      layoutUid: cfg.layoutUid,
      frameId: imageFrame,
      sessionKey,
    });
    const imgData = imageGet.data as {
      children?: { url?: string; dpi?: number };
    };
    expect(imgData.children?.url).toBe(`IMAGE/${imageUid}`);
    expect(Number(imgData.children?.dpi)).toBe(300);

    const captionGet = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: captionFrame,
      sessionKey,
    });
    expect(JSON.stringify(captionGet.data)).toContain("E2E 이미지 캡션");
  });

  // 3. role 누락 → ROLE_REQUIRED + details
  test("role 없는 프레임 배치 → ROLE_REQUIRED + details", async () => {
    const placed = await place({ targetFrameId: rolelessFrame, articleUid });
    expect(placed.ok).toBe(false);
    expect(placed.code).toBe("ROLE_REQUIRED");
    const details = placed.details as { mode?: string; missingRoles?: unknown[] };
    expect(details.mode).toBe("article-fallback");
  });

  // 4. 그룹 프레임 자체 대상 → 그룹 모드로 처리 (허용)
  test("그룹 프레임 자체를 대상으로 배치 → title/body 주입", async () => {
    const placed = await place({ targetFrameId: groupArticle2, articleUid: article2Uid });
    expect(placed.ok, `placeGun.place group: ${JSON.stringify(placed)}`).toBe(true);
    if (typeof placed.revision === "number") revision = placed.revision;

    const titleGet = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: titleFrame2,
      sessionKey,
    });
    expect(JSON.stringify(titleGet.data)).toContain("E2E 두번째 기사");

    const bodyGet = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: bodyFrame2,
      sessionKey,
    });
    expect(JSON.stringify(bodyGet.data)).toContain("두번째 기사 본문");
  });

  // 5. 타사/미존재 articleUid → fetch 404 → NOT_FOUND (mutation 없음)
  test("존재하지 않는 articleUid → NOT_FOUND", async () => {
    const ghostUid = randomUUID();
    const placed = await place({ targetFrameId: bodyFrame, articleUid: ghostUid });
    expect(placed.ok).toBe(false);
    expect(placed.code).toBe("NOT_FOUND");
    const details = placed.details as { sourceKind?: string; sourceUid?: string };
    expect(details.sourceKind).toBe("article");
    expect(details.sourceUid).toBe(ghostUid);
  });

  // 6. 조건 불일치 → CONTENT_CONDITION_MISMATCH / enforceConditions: false 성공
  test("조건 불일치 기사 → CONTENT_CONDITION_MISMATCH, enforceConditions:false 성공", async () => {
    const blocked = await place({ targetFrameId: mismatchFrame, articleUid: mismatchedArticleUid });
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe("CONTENT_CONDITION_MISMATCH");
    const details = blocked.details as { expected?: Record<string, unknown>; actual?: Record<string, unknown> };
    expect(details.expected?.pageNumber).toBe(pageNumber);
    expect(details.actual?.page).toBe(pageNumber + 1);

    const allowed = await place({
      targetFrameId: mismatchFrame,
      articleUid: mismatchedArticleUid,
      enforceConditions: false,
    });
    expect(allowed.ok, `placeGun.place enforceConditions:false: ${JSON.stringify(allowed)}`).toBe(true);
    if (typeof allowed.revision === "number") revision = allowed.revision;

    const bodyGet = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: mismatchFrame,
      sessionKey,
    });
    expect(JSON.stringify(bodyGet.data)).toContain("조건 불일치 본문");
  });

  // 7. 기존 내용 + overwrite → CONTENT_CONFLICT / overwrite: true 성공
  test("기존 내용 위에 배치 → CONTENT_CONFLICT, overwrite:true 성공", async () => {
    // 독립 body 프레임에 article을 먼저 배치해 기존 내용을 만든다 (단일 target)
    const setup = await place({ targetFrameId: conflictFrame, articleUid });
    expect(setup.ok, `placeGun.place conflict setup: ${JSON.stringify(setup)}`).toBe(true);
    if (typeof setup.revision === "number") revision = setup.revision;

    const blocked = await place({ targetFrameId: conflictFrame, articleUid: article2Uid });
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe("CONTENT_CONFLICT");
    const details = blocked.details as {
      reason?: string;
      targetFrameId?: string;
      existingUid?: string;
      sourceUid?: string;
    };
    expect(details.reason).toBe("overwrite-blocked");
    expect(details.targetFrameId).toBe(conflictFrame);
    expect(details.existingUid).toBe(articleUid);
    expect(details.sourceUid).toBe(article2Uid);

    const allowed = await place({
      targetFrameId: conflictFrame,
      articleUid: article2Uid,
      overwrite: true,
    });
    expect(allowed.ok, `placeGun.place overwrite:true: ${JSON.stringify(allowed)}`).toBe(true);
    if (typeof allowed.revision === "number") revision = allowed.revision;

    const bodyGet = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: conflictFrame,
      sessionKey,
    });
    expect(JSON.stringify(bodyGet.data)).toContain("두번째 기사 본문");
  });

  // 8. layout.undo 후 원복
  test("배치 후 layout.undo → 프레임 원복", async () => {
    const placed = await place({ targetFrameId: undoFrame, articleUid });
    expect(placed.ok, `placeGun.place undo setup: ${JSON.stringify(placed)}`).toBe(true);
    if (typeof placed.revision === "number") revision = placed.revision;

    const before = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: undoFrame,
      sessionKey,
    });
    expect(JSON.stringify(before.data)).toContain("E2E 기사 본문");

    const prevRevision = revision;
    await write("layout.undo", {});
    expect(revision).toBeGreaterThan(prevRevision);

    const after = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: undoFrame,
      sessionKey,
    });
    expect(JSON.stringify(after.data)).not.toContain("E2E 기사 본문");
  });

  // 9. 다건 배치: layout.batch.apply에 복수 placeGun.place op
  test("layout.batch.apply로 기사+이미지 동시 배치", async () => {
    const result = await write("layout.batch.apply", {
      ops: [
        { op: "placeGun.place", targetFrameId: batchBodyFrame, sourceKind: "article", sourceUid: article2Uid },
        { op: "placeGun.place", targetFrameId: batchImageFrame, sourceKind: "image", sourceUid: image2Uid },
      ],
    });
    expect(result.ok).toBe(true);

    const bodyGet = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: batchBodyFrame,
      sessionKey,
    });
    expect(JSON.stringify(bodyGet.data)).toContain("두번째 기사 본문");

    const imageGet = await callTool(mcp.client, "layout.image.get", {
      layoutUid: cfg.layoutUid,
      frameId: batchImageFrame,
      sessionKey,
    });
    const imgData = imageGet.data as { children?: { url?: string } };
    expect(imgData.children?.url).toBe(`IMAGE/${image2Uid}`);
  });

  // 10. 매체 종속 코드 조회 (editions/pages/regions/sections) → /code/* 응답과 일치 검증
  test("판/면/지역/섹션 코드 MCP 조회 → /code API 응답과 일치", async () => {
    const codeSpecs = [
      { tool: "layout.editions.list", path: "edition" },
      { tool: "layout.pages.list", path: "page" },
      { tool: "layout.regions.list", path: "region" },
      { tool: "layout.sections.list", path: "section" },
    ] as const;

    for (const { tool, path } of codeSpecs) {
      const apiRes = await fetch(`${cfg.apiUrl}/code/${path}?mediaUid=${mediaUid}`, {
        headers: { cookie: `access_token=${accessToken}` },
      });
      expect(apiRes.ok, `/code/${path} status`).toBe(true);
      const apiJson = (await apiRes.json()) as {
        data?: { items?: { uid: string; name: string }[]; total?: number };
      };
      const apiItems = (apiJson.data?.items ?? []).map((i) => ({ uid: i.uid, name: i.name }));

      const byMedia = await callTool(mcp.client, tool, { mediaUid });
      expect(byMedia.ok, `${tool} by mediaUid`).toBe(true);
      expect(byMedia.mediaUid).toBe(mediaUid);
      expect(byMedia.total).toBe(apiJson.data?.total);
      expect((byMedia.items as { uid: string; name: string }[]).map((i) => ({ uid: i.uid, name: i.name }))).toEqual(
        apiItems,
      );

      const byLayout = await callTool(mcp.client, tool, { layoutUid: cfg.layoutUid });
      expect(byLayout.ok, `${tool} by layoutUid`).toBe(true);
      expect(byLayout.mediaUid).toBe(mediaUid);
      expect((byLayout.items as { uid: string; name: string }[]).map((i) => ({ uid: i.uid, name: i.name }))).toEqual(
        apiItems,
      );
    }
  });
});
