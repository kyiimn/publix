import { randomUUID } from "node:crypto";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { getE2eConfig, type E2eConfig } from "../lib/env";
import { login, releaseLayoutLock, revokeGrant } from "../lib/api";
import { connectMcpViaConsent, callTool, type McpClient, type JsonResult } from "../lib/mcp";

/**
 * End-to-end MCP surface test: drives the real token-issuance flow, opens the
 * layout in a browser, and exercises every `layout.*` tool (except
 * `layout.frame.crossPage`). Fixtures are created in-memory via
 * `layout.frame.create` without saving the layout (discarded on context close),
 * and `afterAll` revokes the ephemeral agent credential and releases the lock.
 */

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** The `frame.create` content model for a table cell frame. */
const cellFrame = (): Record<string, unknown> => ({
  type: "frame",
  left: 0,
  top: 0,
  width: 1,
  height: 1,
  position: "static",
  zIndex: 1,
  children: { type: "text-frame", content: "" },
});

/** Minimal 2×1 table content model for `frame.create` type `table`. */
const tableContent = (): Record<string, unknown> => ({
  type: "table",
  colWidths: [20, 20],
  children: [
    {
      type: "tr",
      height: 10,
      children: [
        { type: "td", children: [cellFrame()] },
        { type: "td", children: [cellFrame()] },
      ],
    },
  ],
});

/** A frame node as returned by `layout.frame.get`. */
type FrameNode = {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
};

/**
 * Reads one frame's mm geometry via `layout.frame.get`.
 *
 * @param mcp - Connected MCP client.
 * @param layoutUid - Layout under test.
 * @param sessionKey - Paired session key.
 * @param frameId - Target frame id.
 * @returns The frame node geometry.
 * @throws {Error} When the tool returns no data.
 */
const readFrameNode = async (
  mcp: McpClient,
  layoutUid: string,
  sessionKey: string,
  frameId: string,
): Promise<FrameNode> => {
  const result = await callTool(mcp.client, "layout.frame.get", { layoutUid, frameId, sessionKey });
  const data = result.data as Record<string, unknown> | undefined;
  if (data === undefined) throw new Error("layout.frame.get returned no data");
  return {
    id: String(data.id ?? frameId),
    left: Number(data.left),
    top: Number(data.top),
    width: Number(data.width),
    height: Number(data.height),
  };
};

/** DOM snapshot of a `<x-layout-frame>` element inside the live editor. */
type DomFrameSnapshot = {
  exists: boolean;
  left: number;
  top: number;
  width: number;
  height: number;
  zIndex: number;
  rotation: number | undefined;
  borderColor: string | undefined;
  borderTopWidth: number | undefined;
  borderStyle: string | undefined;
  lockupId: string | undefined;
};

/**
 * Reads rendered custom-element properties of a frame directly from the browser DOM.
 *
 * @param page - Playwright page hosting `<x-layout-document>`.
 * @param frameId - Target frame element id.
 * @returns Snapshot of the DOM element's properties.
 */
const readDomFrame = async (page: Page, frameId: string): Promise<DomFrameSnapshot> =>
  page.evaluate((id) => {
    const el = document.querySelector(`x-layout-document [id="${CSS.escape(id)}"]`) as
      | (HTMLElement & {
          left?: number;
          top?: number;
          width?: number;
          height?: number;
          zIndex?: number;
          rotation?: number;
          borderColor?: string;
          borderTopWidth?: number;
          borderStyle?: string;
          lockupId?: string;
        })
      | null;
    if (el === null) {
      return {
        exists: false,
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        zIndex: 0,
        rotation: undefined,
        borderColor: undefined,
        borderTopWidth: undefined,
        borderStyle: undefined,
        lockupId: undefined,
      };
    }
    return {
      exists: true,
      left: Number(el.left ?? 0),
      top: Number(el.top ?? 0),
      width: Number(el.width ?? 0),
      height: Number(el.height ?? 0),
      zIndex: Number(el.zIndex ?? 0),
      rotation: el.rotation,
      borderColor: el.borderColor,
      borderTopWidth: el.borderTopWidth,
      borderStyle: el.borderStyle,
      lockupId: el.lockupId,
    };
  }, frameId);

/**
 * Reads the rendered `content` property from a frame's `<x-layout-text-frame>` DOM element.
 *
 * @param page - Playwright page hosting `<x-layout-document>`.
 * @param frameId - Target container frame id.
 * @returns JSON-serialized text content, or `null` when missing.
 */
const readDomText = async (page: Page, frameId: string): Promise<string | null> =>
  page.evaluate((id) => {
    const tf = document.querySelector(
      `x-layout-frame[id="${CSS.escape(id)}"] x-layout-text-frame`,
    ) as (HTMLElement & { content?: unknown }) | null;
    if (tf === null) return null;
    return JSON.stringify(tf.content ?? "");
  }, frameId);

test.describe.serial("MCP 도구 전체 검증 (crossPage 제외)", () => {
  let cfg: E2eConfig;
  let mcp: McpClient;
  let context: BrowserContext;
  let page: Page;
  let accessToken = "";
  let grantUid = "";
  let sessionKey = "";
  let revision = 0;
  let pageId = "";
  let frame1 = "";
  let frame2 = "";
  let frame3 = "";
  let textA = "";
  let textB = "";
  let image = "";
  let table = "";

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
   * Calls `layout.frame.create` and returns the first created frame id.
   *
   * @param type - Frame content type.
   * @param content - Content model (string for text-frame, record otherwise).
   * @param offset - Vertical stagger so fixtures do not fully overlap.
   * @returns The created frame id.
   * @throws {Error} When the tool returns no created id.
   */
  const createFrame = async (
    type: string,
    content: unknown,
    offset: number,
  ): Promise<string> => {
    const result = await write("layout.frame.create", {
      parentId: pageId,
      type,
      rect: { left: 330, top: 20 + offset * 30, width: 40, height: 20 },
      position: "absolute",
      ...(content !== undefined && { content }),
    });
    const createdIds = result.createdIds as unknown;
    if (!Array.isArray(createdIds) || typeof createdIds[0] !== "string") {
      throw new Error("frame.create returned no createdIds");
    }
    return createdIds[0];
  };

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

    // 테스트 지면에 fixture 생성 (frame.create로 실습)
    frame1 = await createFrame("frame", undefined, 0);
    frame2 = await createFrame("frame", undefined, 1);
    frame3 = await createFrame("frame", undefined, 2);
    textA = await createFrame("text-frame", "기사 본문입니다.", 3);
    textB = await createFrame("text-frame", "", 4);
    image = await createFrame("image", { type: "image", dpi: 300, url: TINY_PNG }, 5);
    table = await createFrame("table", tableContent(), 6);
  });

  test.afterAll(async () => {
    await mcp?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    if (cfg !== undefined && accessToken !== "") {
      if (grantUid !== "") {
        await revokeGrant(cfg.apiUrl, accessToken, grantUid).catch(() => undefined);
      }
      await releaseLayoutLock(cfg.apiUrl, accessToken, cfg.layoutUid).catch(() => undefined);
    }
  });

  // ── 읽기 도구 ────────────────────────────────────────────────────────────
  test("layout.layouts.list — 잠긴 지면 목록", async () => {
    const r = await callTool(mcp.client, "layout.layouts.list", {});
    expect(r.ok).toBe(true);
    const items = r.items as { layoutUid?: string }[];
    expect(items.some((i) => i.layoutUid === cfg.layoutUid)).toBe(true);
  });

  test("layout.fonts.list — 활성 폰트 목록", async () => {
    const r = await callTool(mcp.client, "layout.fonts.list", {});
    expect(r.ok).toBe(true);
    expect(Array.isArray(r.items)).toBe(true);
  });

  test("layout.colors.list — 활성 색상 목록", async () => {
    const r = await callTool(mcp.client, "layout.colors.list", {});
    expect(r.ok).toBe(true);
    expect(Array.isArray(r.items)).toBe(true);
  });

  test("layout.styles.list — 활성 텍스트 스타일 목록", async () => {
    const r = await callTool(mcp.client, "layout.styles.list", {});
    expect(r.ok).toBe(true);
    expect(Array.isArray(r.items)).toBe(true);
  });

  test("layout.units.get — 회사 조판 단위 설정", async () => {
    const r = await callTool(mcp.client, "layout.units.get", {});
    expect(r.ok).toBe(true);
    expect(typeof r.configured).toBe("boolean");
  });

  test("layout.document.summary — 문서 구조 요약", async () => {
    const r = await callTool(mcp.client, "layout.document.summary", {
      layoutUid: cfg.layoutUid,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    const pages = (r.summary as { pages?: unknown }).pages;
    expect(Array.isArray(pages)).toBe(true);
    expect((pages as unknown[]).length).toBeGreaterThan(0);
  });

  test("layout.frame.get — 프레임 지오메트리", async () => {
    const node = await readFrameNode(mcp, cfg.layoutUid, sessionKey, frame1);
    expect(node.width).toBeGreaterThan(0);
    expect(node.height).toBeGreaterThan(0);
  });

  test("layout.page.get — 페이지 구조", async () => {
    const r = await callTool(mcp.client, "layout.page.get", {
      layoutUid: cfg.layoutUid,
      pageId,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    expect(r.data).toBeTruthy();
  });

  test("layout.text.get — 텍스트 프레임 내용", async () => {
    const r = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: textA,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    expect(r.data).toBeTruthy();
  });

  test("layout.image.get — 이미지 프레임", async () => {
    const r = await callTool(mcp.client, "layout.image.get", {
      layoutUid: cfg.layoutUid,
      frameId: image,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    expect(r.data).toBeTruthy();
  });

  test("layout.table.get — 표 구조", async () => {
    const r = await callTool(mcp.client, "layout.table.get", {
      layoutUid: cfg.layoutUid,
      frameId: table,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    expect(r.data).toBeTruthy();
  });

  // ── 세션 도구 ────────────────────────────────────────────────────────────
  test("layout.session.info — 세션 정보", async () => {
    const r = await callTool(mcp.client, "layout.session.info", {
      layoutUid: cfg.layoutUid,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    expect((r.info as { layoutUid?: string }).layoutUid).toBe(cfg.layoutUid);
  });

  test("layout.sessions.list — 페어링된 세션 목록", async () => {
    const r = await callTool(mcp.client, "layout.sessions.list", {});
    expect(r.ok).toBe(true);
    const items = r.items as { layoutUid?: string }[];
    expect(items.some((i) => i.layoutUid === cfg.layoutUid)).toBe(true);
  });

  // ── 프레임 쓰기 ──────────────────────────────────────────────────────────
  test("layout.frame.move — 위치 이동 후 반영", async () => {
    const before = await readDomFrame(page, frame1);
    await write("layout.frame.move", { id: frame1, left: before.left + 5, top: before.top + 5 });
    const after = await readFrameNode(mcp, cfg.layoutUid, sessionKey, frame1);
    expect(after.left).toBeCloseTo(before.left + 5, 1);
    expect(after.top).toBeCloseTo(before.top + 5, 1);

    const dom = await readDomFrame(page, frame1);
    expect(dom.exists).toBe(true);
    expect(dom.left).toBeCloseTo(before.left + 5, 1);
    expect(dom.top).toBeCloseTo(before.top + 5, 1);
  });

  test("layout.frame.resize — 크기 변경 후 반영", async () => {
    const before = await readDomFrame(page, frame1);
    await write("layout.frame.resize", {
      id: frame1,
      width: before.width + 10,
      height: before.height + 10,
    });
    const after = await readFrameNode(mcp, cfg.layoutUid, sessionKey, frame1);
    expect(after.width).toBeCloseTo(before.width + 10, 1);
    expect(after.height).toBeCloseTo(before.height + 10, 1);

    const dom = await readDomFrame(page, frame1);
    expect(dom.width).toBeCloseTo(before.width + 10, 1);
    expect(dom.height).toBeCloseTo(before.height + 10, 1);
  });

  test("layout.frame.setProps — 속성 변경 후 반영", async () => {
    await write("layout.frame.setProps", {
      id: frame2,
      rotation: 15,
      borderColor: "#ff0000",
      borderTopWidth: 1,
      borderStyle: "solid",
    });
    const r = await callTool(mcp.client, "layout.frame.get", {
      layoutUid: cfg.layoutUid,
      frameId: frame2,
      sessionKey,
    });
    const data = r.data as Record<string, unknown>;
    expect(Number(data.rotation)).toBeCloseTo(15, 1);
    expect(data.borderColor).toBe("#ff0000");
    expect(Number(data.borderTopWidth)).toBeCloseTo(1, 1);
    expect(data.borderStyle).toBe("solid");

    const dom = await readDomFrame(page, frame2);
    expect(Number(dom.rotation)).toBeCloseTo(15, 1);
    expect(dom.borderColor).toBe("#ff0000");
    expect(Number(dom.borderTopWidth)).toBeCloseTo(1, 1);
    expect(dom.borderStyle).toBe("solid");
  });

  test("layout.frame.reorder — z 순서 변경", async () => {
    await write("layout.frame.reorder", {
      frameIds: [frame1],
      parentId: pageId,
      anchor: { frameId: frame3, position: "after" },
    });
    const r = await callTool(mcp.client, "layout.page.get", {
      layoutUid: cfg.layoutUid,
      pageId,
      sessionKey,
    });
    const children = (r.data as { children?: { id?: string; zIndex?: unknown }[] }).children ?? [];
    const z1 = Number(children.find((c) => c.id === frame1)?.zIndex);
    const z3 = Number(children.find((c) => c.id === frame3)?.zIndex);
    expect(z1).toBeGreaterThan(z3);

    const [dom1, dom3] = await Promise.all([
      readDomFrame(page, frame1),
      readDomFrame(page, frame3),
    ]);
    expect(dom1.zIndex).toBeGreaterThan(dom3.zIndex);
  });

  test("layout.frame.create — 프레임 생성 후 createdIds 반환", async () => {
    const r = await write("layout.frame.create", {
      parentId: pageId,
      type: "text-frame",
      rect: { left: 10, top: 220, width: 40, height: 20 },
      position: "absolute",
      content: "생성 확인",
    });
    const createdIds = r.createdIds as unknown;
    expect(Array.isArray(createdIds)).toBe(true);
    expect((createdIds as string[]).length).toBeGreaterThan(0);

    const createdId = (createdIds as string[])[0]!;
    await expect(page.locator(`x-layout-frame[id="${createdId}"]`)).toBeAttached();
    const domText = await readDomText(page, createdId);
    expect(domText).toContain("생성 확인");
  });

  test("layout.page.setProps — 페이지 컬럼/간격 변경", async () => {
    await write("layout.page.setProps", { id: pageId, gap: 5 });
    const r = await callTool(mcp.client, "layout.page.get", {
      layoutUid: cfg.layoutUid,
      pageId,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    expect(Number((r.data as Record<string, unknown>).gap)).toBeCloseTo(5, 1);

    const domGap = await page.evaluate((pId) => {
      const pageEl = document.querySelector(`x-layout-document [id="${CSS.escape(pId)}"]`) as
        | (HTMLElement & { gap?: number })
        | null;
      return pageEl?.gap;
    }, pageId);
    expect(Number(domGap)).toBeCloseTo(5, 1);
  });

  test("layout.page.add — 페이지 추가 및 createdIds 보고", async () => {
    const result = await write("layout.page.add", { count: 2, position: "end" }, "면 2개 추가");
    const createdIds = result.createdIds as unknown;
    expect(Array.isArray(createdIds)).toBe(true);
    if (!Array.isArray(createdIds)) return;
    expect(createdIds).toHaveLength(2);

    const summary = await callTool(mcp.client, "layout.document.summary", {
      layoutUid: cfg.layoutUid,
      sessionKey,
    });
    const summaryPages = (summary.summary as { pages?: Array<{ id: string }> } | undefined)?.pages ?? [];
    const addedIds = summaryPages
      .map((p) => p.id)
      .filter((id) => (createdIds as string[]).includes(id));
    expect(addedIds).toHaveLength(2);

    const createdId = String(createdIds[0]);
    await expect(page.locator(`x-layout-page[id="${createdId}"]`)).toHaveCount(1);
  });

  // ── 텍스트/이미지 쓰기 ────────────────────────────────────────────────────
  test("layout.text.replace — 전체 내용 교체 후 반영", async () => {
    await write("layout.text.replace", { id: textA, content: "교체된 본문" });
    const r = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: textA,
      sessionKey,
    });
    expect(JSON.stringify(r.data)).toContain("교체된 본문");
    const layout = (
      r.data as {
        layout?: {
          hasOverflow?: boolean;
          lineCount?: number;
          lines?: { x: number; y: number; width: number; height: number; startOffset: number; endOffset: number }[];
        };
      }
    ).layout;
    expect(layout?.hasOverflow).toBe(false);
    expect(layout?.lineCount).toBeGreaterThanOrEqual(1);
    const firstLine = layout?.lines?.[0];
    expect(firstLine).toBeDefined();
    expect(firstLine?.startOffset).toBe(0);
    expect(firstLine?.endOffset).toBeGreaterThan(0);
    expect(firstLine?.width).toBeGreaterThan(0);
    expect(firstLine?.height).toBeGreaterThan(0);

    const domText = await readDomText(page, textA);
    expect(domText).toContain("교체된 본문");
  });

  test("layout.text.style — 스타일 재주입", async () => {
    await write("layout.text.style", { id: textA, content: "스타일 적용 본문" });
    const domText = await readDomText(page, textA);
    expect(domText).toContain("스타일 적용 본문");
  });

  test("layout.text.setProps — 컬럼 그리드 변경", async () => {
    await write("layout.text.setProps", { id: textA, column: 2, gap: 4 });
    const r = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: textA,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    const data = r.data as {
      column?: unknown;
      gap?: unknown;
      layout?: { columnCount?: unknown };
    };
    expect(data.column).toBe(2);
    expect(data.gap).toBe(4);
    expect(Number(data.layout?.columnCount)).toBe(2);

    const domProps = await page.evaluate((fId) => {
      const tf = document.querySelector(
        `x-layout-frame[id="${CSS.escape(fId)}"] x-layout-text-frame`,
      ) as
        | (HTMLElement & {
            column?: unknown;
            gap?: unknown;
            data?: { column?: unknown; gap?: unknown };
          })
        | null;
      return {
        propColumn: tf?.column,
        propGap: tf?.gap,
        dataColumn: tf?.data?.column,
        dataGap: tf?.data?.gap,
      };
    }, textA);
    expect(domProps.propColumn).toBe(2);
    expect(domProps.propGap).toBe(4);
    const domColCount = Array.isArray(domProps.dataColumn)
      ? domProps.dataColumn.length
      : Number(domProps.dataColumn);
    const domFirstGap = Array.isArray(domProps.dataGap)
      ? Number(domProps.dataGap[0])
      : Number(domProps.dataGap);
    expect(domColCount).toBe(2);
    expect(domFirstGap).toBeCloseTo(4, 1);
  });

  test("layout.image.setProps — 이미지 표시 영역 변경", async () => {
    await write("layout.image.setProps", {
      id: image,
      objectFit: "none",
      width: 20,
      height: 10,
    });
    const r = await callTool(mcp.client, "layout.image.get", {
      layoutUid: cfg.layoutUid,
      frameId: image,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    const imgData = r.data as {
      children?: { objectFit?: unknown; width?: unknown; height?: unknown };
      displayRect?: { absLeft?: unknown; absTop?: unknown; absWidth?: unknown; absHeight?: unknown };
    };
    const child = imgData.children;
    expect(child?.objectFit).toBe("none");
    expect(Number(child?.width)).toBeCloseTo(20, 1);
    expect(Number(child?.height)).toBeCloseTo(10, 1);
    expect(Number(imgData.displayRect?.absWidth)).toBeCloseTo(20, 1);
    expect(Number(imgData.displayRect?.absHeight)).toBeCloseTo(10, 1);

    const domImage = await page.evaluate((fId) => {
      const img = document.querySelector(
        `x-layout-frame[id="${CSS.escape(fId)}"] x-layout-image`,
      ) as (HTMLElement & { objectFit?: string; width?: number; height?: number }) | null;
      return { objectFit: img?.objectFit, width: img?.width, height: img?.height };
    }, image);
    expect(domImage.objectFit).toBe("none");
    expect(Number(domImage.width)).toBeCloseTo(20, 1);
    expect(Number(domImage.height)).toBeCloseTo(10, 1);
  });

  // ── 표/배치 ──────────────────────────────────────────────────────────────
  test("layout.table.edit — 행 삽입으로 구조 변경", async () => {
    const beforeRows = await page.locator(`x-layout-frame[id="${table}"] x-layout-tr`).count();
    await write("layout.table.edit", {
      id: table,
      edit: { kind: "row.insert", index: 0, count: 1, height: 10 },
    });
    const after = await callTool(mcp.client, "layout.table.get", {
      layoutUid: cfg.layoutUid,
      frameId: table,
      sessionKey,
    });
    const afterRows = (
      (after.data as { children?: { children?: unknown[] } }).children?.children ?? []
    ).length;
    expect(afterRows).toBe(beforeRows + 1);

    const domRows = await page.locator(`x-layout-frame[id="${table}"] x-layout-tr`).count();
    expect(domRows).toBe(beforeRows + 1);
  });

  test("layout.batch.apply — 다중 op 원자 적용", async () => {
    const before = await readDomFrame(page, frame2);
    await write("layout.batch.apply", {
      ops: [
        { op: "frame.move", id: frame2, left: before.left + 3, top: before.top + 3 },
        { op: "frame.resize", id: frame2, width: 30, height: 15 },
      ],
    });
    const after = await readFrameNode(mcp, cfg.layoutUid, sessionKey, frame2);
    expect(after.left).toBeCloseTo(before.left + 3, 1);
    expect(after.top).toBeCloseTo(before.top + 3, 1);
    expect(after.width).toBeCloseTo(30, 1);
    expect(after.height).toBeCloseTo(15, 1);

    const dom = await readDomFrame(page, frame2);
    expect(dom.left).toBeCloseTo(before.left + 3, 1);
    expect(dom.top).toBeCloseTo(before.top + 3, 1);
    expect(dom.width).toBeCloseTo(30, 1);
    expect(dom.height).toBeCloseTo(15, 1);
  });

  test("layout.text.charRects — 글자별 mm 좌표 및 오버플로 경계 검증", async () => {
    const overflowText = `${"가나다라마 ".repeat(9)}끝`;
    await write("layout.text.replace", { id: textA, content: overflowText });

    const textGet = await callTool(mcp.client, "layout.text.get", {
      layoutUid: cfg.layoutUid,
      frameId: textA,
      sessionKey,
    });
    expect(textGet.ok).toBe(true);
    const layout = (
      textGet.data as {
        layout?: {
          hasOverflow?: boolean;
          overflowChars?: number;
          lines?: { x: number; y: number; width: number; height: number }[];
        };
      }
    ).layout;
    expect(layout?.hasOverflow).toBe(true);
    expect(Number(layout?.overflowChars)).toBeGreaterThan(0);
    expect((layout?.lines ?? []).length).toBeGreaterThanOrEqual(2);
    expect(layout!.lines![1]!.y).toBeGreaterThan(layout!.lines![0]!.y);

    const head = await callTool(mcp.client, "layout.text.charRects", {
      layoutUid: cfg.layoutUid,
      frameId: textA,
      sessionKey,
      start: 0,
      end: 5,
    });
    expect(head.ok, `charRects head: ${JSON.stringify(head)}`).toBe(true);
    const headData = head.data as {
      totalChars?: number;
      visibleChars?: number;
      overflowChars?: number;
      hasOverflow?: boolean;
      overflowStartOffset?: number | null;
      chars?: {
        offset: number;
        char: string;
        visible: boolean;
        rect: { x: number; y: number; width: number; height: number } | null;
      }[];
    };
    expect(headData.totalChars).toBe(overflowText.length);
    expect(headData.hasOverflow).toBe(true);
    expect(headData.overflowChars).toBeGreaterThan(0);
    expect(headData.overflowStartOffset).not.toBeNull();
    expect(headData.chars).toHaveLength(5);
    expect(headData.chars?.[0]?.visible).toBe(true);
    expect(headData.chars?.[0]?.rect?.width).toBeGreaterThan(0);
    expect(headData.chars?.[1]?.rect?.x).toBeGreaterThan(headData.chars![0]!.rect!.x);

    const tail = await callTool(mcp.client, "layout.text.charRects", {
      layoutUid: cfg.layoutUid,
      frameId: textA,
      sessionKey,
      start: overflowText.length - 5,
      end: overflowText.length,
    });
    expect(tail.ok).toBe(true);
    const tailChars = (tail.data as { chars?: { visible: boolean }[] }).chars ?? [];
    expect(tailChars).toHaveLength(5);
    expect(tailChars.every((c) => c.visible === false)).toBe(true);
  });

  test("layout.space.scan — 빈 영역 mm rect 스캔(페이지/프레임 대상)", async () => {
    type R = { x: number; y: number; width: number; height: number };
    const pageScan = await callTool(mcp.client, "layout.space.scan", {
      layoutUid: cfg.layoutUid,
      pageId,
      sessionKey,
    });
    expect(pageScan.ok, `space.scan page: ${JSON.stringify(pageScan)}`).toBe(true);
    const data = pageScan.data as {
      targetId?: string;
      source?: string;
      contentRect?: R;
      occupied?: { frameId?: string; rect?: R }[];
      free?: R[];
      largestFree?: R | null;
      truncated?: boolean;
    };
    expect(data.targetId).toBe(pageId);
    expect(data.source).toBe("page");
    expect(data.contentRect!.width).toBeGreaterThan(0);
    expect(data.contentRect!.height).toBeGreaterThan(0);
    expect(data.occupied?.some((o) => o.frameId === frame1)).toBe(true);
    expect(typeof data.truncated).toBe("boolean");
    const free = data.free ?? [];
    if (free.length > 0) {
      expect(data.largestFree).toEqual(free[0]);
      const cr = data.contentRect!;
      const overlaps = (a: R, b: R): boolean =>
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      free.forEach((rect) => {
        expect(rect.width).toBeGreaterThanOrEqual(1);
        expect(rect.height).toBeGreaterThanOrEqual(1);
        // free는 contentRect 내부에 있어야 하고, 어떤 occupied와도 겹치면 안 된다
        expect(rect.x).toBeGreaterThanOrEqual(cr.x - 1e-6);
        expect(rect.y).toBeGreaterThanOrEqual(cr.y - 1e-6);
        expect(rect.x + rect.width).toBeLessThanOrEqual(cr.x + cr.width + 1e-6);
        expect(rect.y + rect.height).toBeLessThanOrEqual(cr.y + cr.height + 1e-6);
        for (const o of data.occupied ?? []) {
          if (o.rect !== undefined) expect(overlaps(rect, o.rect)).toBe(false);
        }
      });
      for (let i = 1; i < free.length; i += 1) {
        const prev = free[i - 1]!;
        const curr = free[i]!;
        expect(prev.width * prev.height).toBeGreaterThanOrEqual(curr.width * curr.height - 1e-6);
      }
    }

    // visible:false 프레임은 occupied에서 제외된다
    await write("layout.frame.setProps", { id: frame2, visible: false });
    const hiddenScan = await callTool(mcp.client, "layout.space.scan", {
      layoutUid: cfg.layoutUid,
      pageId,
      sessionKey,
    });
    const hiddenOccupied = (hiddenScan.data as { occupied?: { frameId?: string }[] }).occupied ?? [];
    expect(hiddenOccupied.some((o) => o.frameId === frame2)).toBe(false);
    await write("layout.frame.setProps", { id: frame2, visible: true });

    // 프레임 대상 스캔: 자식 없는 fixture 컨테이너 → occupied 0, free == 콘텐츠 영역 전체
    const frameScan = await callTool(mcp.client, "layout.space.scan", {
      layoutUid: cfg.layoutUid,
      frameId: frame1,
      sessionKey,
    });
    expect(frameScan.ok, `space.scan frame: ${JSON.stringify(frameScan)}`).toBe(true);
    const fdata = frameScan.data as {
      targetId?: string;
      source?: string;
      contentRect?: R;
      occupied?: unknown[];
      free?: R[];
    };
    expect(fdata.source).toBe("frame");
    expect(fdata.targetId).toBe(frame1);
    expect(fdata.occupied).toHaveLength(0);
    expect(fdata.free).toHaveLength(1);
    expect(fdata.free![0]!.x).toBeCloseTo(fdata.contentRect!.x, 1);
    expect(fdata.free![0]!.y).toBeCloseTo(fdata.contentRect!.y, 1);
    expect(fdata.free![0]!.width).toBeCloseTo(fdata.contentRect!.width, 1);
    expect(fdata.free![0]!.height).toBeCloseTo(fdata.contentRect!.height, 1);

    // pageId + frameId 동시 제공 / 둘 다 미전달은 스키마(-32602)가 거부한다
    const both = await callTool(mcp.client, "layout.space.scan", {
      layoutUid: cfg.layoutUid,
      sessionKey,
      pageId,
      frameId: frame1,
    });
    expect(both.ok).not.toBe(true);
    expect(String((both as { raw?: unknown }).raw ?? "")).toContain("exactly one of pageId or frameId");

    const neither = await callTool(mcp.client, "layout.space.scan", {
      layoutUid: cfg.layoutUid,
      sessionKey,
    });
    expect(neither.ok).not.toBe(true);
    expect(String((neither as { raw?: unknown }).raw ?? "")).toContain("exactly one of pageId or frameId");
  });

  // ── 스레드/락업 ──────────────────────────────────────────────────────────
  test("layout.thread.link — 두 텍스트 프레임 연결", async () => {
    await write("layout.thread.link", { sourceId: textA, targetId: textB });
    const linked = await page.evaluate(
      ([aId, bId]) => {
        const doc = document.querySelector("x-layout-document") as
          | (HTMLElement & { data?: { stories?: { textFrameIds?: string[] }[] } })
          | null;
        const tfA = document.querySelector(`x-layout-frame[id="${CSS.escape(aId!)}"] x-layout-text-frame`)?.id;
        const tfB = document.querySelector(`x-layout-frame[id="${CSS.escape(bId!)}"] x-layout-text-frame`)?.id;
        if (!tfA || !tfB) return false;
        return (doc?.data?.stories ?? []).some(
          (s) => (s.textFrameIds ?? []).includes(tfA) && (s.textFrameIds ?? []).includes(tfB),
        );
      },
      [textA, textB],
    );
    expect(linked).toBe(true);
  });

  test("layout.thread.get — 스레드 상태", async () => {
    const r = await callTool(mcp.client, "layout.thread.get", {
      layoutUid: cfg.layoutUid,
      frameId: textB,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    const state = r.data as {
      totalFrames?: number;
      isTail?: boolean;
      isOverset?: boolean;
      prevId?: string | null;
    };
    expect(state.totalFrames).toBe(2);
    expect(state.isTail).toBe(true);
    expect(state.isOverset).toBe(false);
    expect(typeof state.prevId).toBe("string");
  });

  test("layout.thread.split — 스레드 분할", async () => {
    await write("layout.thread.split", { id: textA, at: "after" });
    const r = await callTool(mcp.client, "layout.thread.get", {
      layoutUid: cfg.layoutUid,
      frameId: textA,
      sessionKey,
    });
    expect(r.ok).toBe(true);
    const state = r.data as { totalFrames?: number; nextId?: string | null };
    expect(state.totalFrames).toBe(1);
    expect(state.nextId).toBeNull();
  });

  test("layout.thread.unlink — 스레드 해제", async () => {
    await write("layout.thread.link", { sourceId: textA, targetId: textB });
    await write("layout.thread.unlink", { frameIds: [textA, textB] });
    const r = await callTool(mcp.client, "layout.thread.get", {
      layoutUid: cfg.layoutUid,
      frameId: textA,
      sessionKey,
    });
    if (r.ok === true) {
      const state = r.data as {
        totalFrames?: number;
        prevId?: string | null;
        nextId?: string | null;
      };
      expect(state.totalFrames).toBe(1);
      expect(state.prevId).toBeNull();
      expect(state.nextId).toBeNull();
    } else {
      expect(r.ok).toBe(false);
    }

    const stillLinked = await page.evaluate(
      ([aId, bId]) => {
        const doc = document.querySelector("x-layout-document") as
          | (HTMLElement & { data?: { stories?: { textFrameIds?: string[] }[] } })
          | null;
        const tfA = document.querySelector(`x-layout-frame[id="${CSS.escape(aId!)}"] x-layout-text-frame`)?.id;
        const tfB = document.querySelector(`x-layout-frame[id="${CSS.escape(bId!)}"] x-layout-text-frame`)?.id;
        if (!tfA || !tfB) return false;
        return (doc?.data?.stories ?? []).some(
          (s) => (s.textFrameIds ?? []).includes(tfA) && (s.textFrameIds ?? []).includes(tfB),
        );
      },
      [textA, textB],
    );
    expect(stillLinked).toBe(false);
  });

  test("layout.lockup.create — 프레임 묶음 생성", async () => {
    await write("layout.lockup.create", { frameIds: [frame2, frame3] });
    const dom2 = await readDomFrame(page, frame2);
    const dom3 = await readDomFrame(page, frame3);
    expect(typeof dom2.lockupId).toBe("string");
    expect((dom2.lockupId ?? "").length).toBeGreaterThan(0);
    expect(dom3.lockupId).toBe(dom2.lockupId);
  });

  test("layout.lockup.disband — 프레임 묶음 해제", async () => {
    await write("layout.lockup.disband", { frameIds: [frame2, frame3] });
    const dom2 = await readDomFrame(page, frame2);
    const dom3 = await readDomFrame(page, frame3);
    expect(dom2.lockupId).toBeUndefined();
    expect(dom3.lockupId).toBeUndefined();
  });

  // ── 파괴/되돌리기 ────────────────────────────────────────────────────────
  test("layout.frame.delete — 파괴 승인 후 삭제", async () => {
    const deletePromise = callTool(mcp.client, "layout.frame.delete", {
      layoutUid: cfg.layoutUid,
      sessionKey,
      baseRevision: revision,
      idempotencyKey: randomUUID(),
      intent: "layout.frame.delete",
      id: frame3,
    });
    const approve = page.getByRole("button", { name: "승인" }).first();
    await approve.waitFor({ timeout: 30_000 });
    await approve.click();
    const r = await deletePromise;
    expect(r.ok).toBe(true);
    if (typeof r.revision === "number") revision = r.revision;

    await expect(page.locator(`x-layout-frame[id="${frame3}"]`)).not.toBeAttached();
    const afterGet = await callTool(mcp.client, "layout.frame.get", {
      layoutUid: cfg.layoutUid,
      frameId: frame3,
      sessionKey,
    });
    expect(afterGet.ok).toBe(false);
  });

  test("layout.undo — 에이전트 편집 되돌리기", async () => {
    const prevRevision = revision;
    await write("layout.undo", {});
    expect(revision).toBeGreaterThan(prevRevision);

    await expect(page.locator(`x-layout-frame[id="${frame3}"]`)).toBeAttached();
  });
});
