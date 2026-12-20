import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  bootstrapCompanyAndOwner,
  createColor,
  createDocument,
  createEdition,
  createTitle,
  deleteSystemCompany,
  putDocumentContent,
  releaseDocumentLock,
  uploadFont,
  type BootstrapResult,
} from '../lib/api';
import { getDtpE2eConfig, type DtpE2eConfig } from '../lib/env';
import { loadExampleFont, makeSimpleDocument } from '../lib/fixtures';
import { obtainDtpAgentToken, revokeDtpAgentToken, type DtpAgentToken } from '../lib/oauth';
import { callTool, connectMcp, type JsonResult, type McpClient } from '../../lib/mcp';

const FONT_FAMILY = 'E2E MCP Myoungjo';
const COLOR_NAME = 'E2E MCP Black';
const REFLECTION_TEXT = 'MCP 반영 확인 12345';

test.describe.serial('MCP E2E — 브라우저 consent → 툴 호출 → 편집기 DOM 반영', () => {
  let cfg: DtpE2eConfig;
  let ctx: BootstrapResult;
  let mcp: McpClient | null = null;
  let agent: DtpAgentToken | null = null;
  let context: BrowserContext | null = null;
  let page: Page | null = null;
  let documentUid = '';

  test.beforeAll(async ({ browser }) => {
    cfg = getDtpE2eConfig();
    ctx = await bootstrapCompanyAndOwner(cfg.apiUrl, 'MCP Reflection E2E', { mcpLimit: 0 });

    const fontBytes = await loadExampleFont(cfg.workspaceRoot, 'myoungjo');
    await uploadFont(ctx.ownerToken, cfg.apiUrl, {
      name: FONT_FAMILY,
      fileBuffer: fontBytes,
      fileName: 'e2e-mcp-myoungjo.ttf',
    });
    await createColor(ctx.ownerToken, cfg.apiUrl, {
      name: COLOR_NAME,
      c: 0,
      m: 0,
      y: 0,
      k: 100,
    });

    const title = await createTitle(ctx.ownerToken, cfg.apiUrl, {
      name: `MCP Title ${ctx.unique}`,
      publicationType: 'BOOK',
    });
    const edition = await createEdition(ctx.ownerToken, cfg.apiUrl, {
      titleUid: title.uid,
      publicationType: 'BOOK',
      name: 'MCP Edition',
      printingNo: 1,
      trimWidthMm: 100,
      trimHeightMm: 150,
    });
    const document = await createDocument(ctx.ownerToken, cfg.apiUrl, {
      editionUid: edition.uid,
      title: 'MCP Document',
    });
    documentUid = document.uid;
    const content = makeSimpleDocument({
      pageCount: 1,
      width: 100,
      height: 150,
      fontFamily: FONT_FAMILY,
      colorName: COLOR_NAME,
      text: 'Initial text',
    });
    await putDocumentContent(ctx.ownerToken, cfg.apiUrl, documentUid, content, 1);

    // Browser consent chain (register → authorize → consent → token) using the human session.
    agent = await obtainDtpAgentToken(
      browser,
      cfg.apiUrl,
      { loginId: ctx.loginId, password: ctx.password },
      { accessToken: ctx.ownerToken },
    );
    mcp = await connectMcp(cfg.apiUrl, agent.accessToken);

    // Open the DTP editor with the human cookie so the layout session gateway pairs.
    context = await browser.newContext();
    await context.addCookies([{ name: 'access_token', value: ctx.ownerToken, url: cfg.apiUrl }]);
    page = await context.newPage();
    await page.goto(`${cfg.uiUrl}/editor/${documentUid}`);
    await page.locator('x-layout-document').first().waitFor({ timeout: 30_000 });
  });

  test.afterAll(async () => {
    await mcp?.close().catch(() => undefined);
    if (agent !== null) {
      await revokeDtpAgentToken(cfg.apiUrl, agent.clientId, agent.accessToken).catch(() => undefined);
      await agent.close().catch(() => undefined);
    }
    await context?.close().catch(() => undefined);
    if (ctx !== undefined) {
      if (documentUid !== '') {
        await releaseDocumentLock(ctx.ownerToken, cfg.apiUrl, documentUid).catch(() => undefined);
      }
      await deleteSystemCompany(cfg.apiUrl, ctx.company.uid).catch(() => undefined);
    }
  });

  test('MCP 도구 호출이 편집기 DOM에 반영된다', async () => {
    const activePage = page;
    const activeMcp = mcp;
    if (activePage === null || activeMcp === null) throw new Error('MCP fixture not initialized');

    // Attach with the editor approval dialog.
    const attachPromise = callTool(activeMcp.client, 'layout.session.attach', {
      layoutUid: documentUid,
    });
    await activePage.getByRole('button', { name: '승인' }).first().waitFor({ timeout: 30_000 });
    await activePage.getByRole('button', { name: '승인' }).first().click();
    const attach = (await attachPromise) as JsonResult & { sessionKey?: unknown; revision?: unknown };
    expect(attach.ok, `attach: ${JSON.stringify(attach)}`).toBe(true);
    expect(typeof attach.sessionKey).toBe('string');
    const sessionKey = String(attach.sessionKey);
    let revision = typeof attach.revision === 'number' ? attach.revision : 0;

    const summary = await callTool(activeMcp.client, 'layout.document.summary', {
      layoutUid: documentUid,
      sessionKey,
    });
    const pages = (summary.summary as { pages?: unknown[] } | undefined)?.pages ?? [];
    const pageId = String((pages[0] as { id?: unknown } | undefined)?.id ?? '');
    expect(pageId.length).toBeGreaterThan(0);

    const info = await callTool(activeMcp.client, 'layout.session.info', {
      layoutUid: documentUid,
      sessionKey,
    });
    const infoRevision = Number(
      (info.info as { revision?: unknown } | undefined)?.revision ?? revision,
    );
    if (Number.isFinite(infoRevision)) revision = infoRevision;

    const created = await callTool(activeMcp.client, 'layout.frame.create', {
      layoutUid: documentUid,
      sessionKey,
      baseRevision: revision,
      idempotencyKey: randomUUID(),
      intent: 'e2e-mcp-reflection',
      parentId: pageId,
      type: 'text-frame',
      rect: { left: 30, top: 20, width: 60, height: 20 },
      position: 'absolute',
      content: REFLECTION_TEXT,
    });
    expect(created.ok, `frame.create: ${JSON.stringify(created)}`).toBe(true);
    if (typeof created.revision === 'number') revision = created.revision;
    const createdIds = created.createdIds;
    if (!Array.isArray(createdIds) || typeof createdIds[0] !== 'string') {
      throw new Error(`frame.create returned no createdIds: ${JSON.stringify(created)}`);
    }
    const frameId = createdIds[0];

    // The DOM must show the created frame with the requested text.
    await activePage.locator(`x-layout-frame[id="${frameId}"]`).first().waitFor({ timeout: 15_000 });
    const domSnapshot = await activePage.evaluate((targetFrameId) => {
      const frame = document.querySelector(
        `x-layout-document [id="${CSS.escape(targetFrameId)}"]`,
      ) as (HTMLElement & { left?: number; top?: number; width?: number; height?: number }) | null;
      const textFrame = document.querySelector(
        `x-layout-frame[id="${CSS.escape(targetFrameId)}"] x-layout-text-frame`,
      ) as (HTMLElement & { content?: unknown }) | null;
      return {
        frameExists: frame !== null,
        left: frame?.left ?? null,
        top: frame?.top ?? null,
        width: frame?.width ?? null,
        height: frame?.height ?? null,
        textJson: textFrame === null ? null : JSON.stringify(textFrame.content ?? ''),
      };
    }, frameId);
    expect(domSnapshot.frameExists).toBe(true);
    expect(domSnapshot.left).toBeCloseTo(30, 0);
    expect(domSnapshot.top).toBeCloseTo(20, 0);
    expect(domSnapshot.width).toBeCloseTo(60, 0);
    expect(domSnapshot.height).toBeCloseTo(20, 0);
    expect(domSnapshot.textJson ?? '').toContain(REFLECTION_TEXT);

    // MCP read-back agrees with the DOM and the requested geometry.
    const fetched = await callTool(activeMcp.client, 'layout.frame.get', {
      layoutUid: documentUid,
      frameId,
      sessionKey,
    });
    const frameData = fetched.data as Record<string, unknown> | undefined;
    expect(frameData).toBeDefined();
    expect(Number(frameData?.left)).toBeCloseTo(30, 0);
    expect(Number(frameData?.top)).toBeCloseTo(20, 0);
    expect(Number(frameData?.width)).toBeCloseTo(60, 0);
    expect(Number(frameData?.height)).toBeCloseTo(20, 0);
  });
});
