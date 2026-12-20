import { expect, test } from '@playwright/test';
import {
  bootstrapCompanyAndOwner,
  changeEditionStatus,
  colorsByName,
  createColor,
  createDocument,
  createEdition,
  createTitle,
  deleteSystemCompany,
  downloadOutputJob,
  expectOk,
  exportDocumentPdf,
  getResources,
  putDocumentContent,
  setTitleColorOverride,
  setTitleFontPolicy,
  uploadFont,
  waitForOutputJob,
  type BootstrapResult,
} from '../lib/api';
import { getDtpE2eConfig, type DtpE2eConfig } from '../lib/env';
import { loadExampleFont, makeSimpleDocument } from '../lib/fixtures';
import {
  expectedCmykOperatorChannel,
  extractCmykOperators,
  normalizeEmbeddedFontName,
  readPdfSummary,
} from '../lib/pdf';
import type { OutputJobCreatedDto } from '../lib/types';

const FONT_A_NAME = 'E2E Myoungjo A';
const FONT_B_NAME = 'E2E Pretendard B';
const ACCENT_COLOR = 'E2E Accent';
const BODY_COLOR = 'E2E Body';
const COMPANY_ACCENT = { c: 0, m: 92, y: 85, k: 0 };
const OVERRIDE_ACCENT = { c: 100, m: 0, y: 0, k: 0 };

const channelTolerance = 0.01;

test.describe.serial('화면↔PDF 동일성 — Title 폰트 ALLOWLIST·색상 OVERRIDE (설계 §6.4)', () => {
  let cfg: DtpE2eConfig;
  let ctx: BootstrapResult;

  test.beforeAll(async () => {
    cfg = getDtpE2eConfig();
    ctx = await bootstrapCompanyAndOwner(cfg.apiUrl, 'Screen PDF Parity E2E', {
      maxConcurrentOutputs: 2,
    });
  });

  test.afterAll(async () => {
    if (cfg !== undefined && ctx !== undefined) {
      await deleteSystemCompany(cfg.apiUrl, ctx.company.uid).catch(() => undefined);
    }
  });

  test('데몬 PDF의 폰트 임베드·CMYK가 resolveEffectiveResources 결과와 일치한다', async () => {
    const fontABytes = await loadExampleFont(cfg.workspaceRoot, 'myoungjo');
    const fontBBytes = await loadExampleFont(cfg.workspaceRoot, 'pretendard');
    const fontA = await uploadFont(ctx.ownerToken, cfg.apiUrl, {
      name: FONT_A_NAME,
      fileBuffer: fontABytes,
      fileName: 'e2e-parity-font-a.ttf',
      sort: 1,
    });
    const fontB = await uploadFont(ctx.ownerToken, cfg.apiUrl, {
      name: FONT_B_NAME,
      fileBuffer: fontBBytes,
      fileName: 'e2e-parity-font-b.ttf',
      sort: 2,
    });
    await createColor(ctx.ownerToken, cfg.apiUrl, {
      name: ACCENT_COLOR,
      ...COMPANY_ACCENT,
      sort: 1,
    });
    await createColor(ctx.ownerToken, cfg.apiUrl, {
      name: BODY_COLOR,
      c: 0,
      m: 0,
      y: 0,
      k: 100,
      sort: 2,
    });

    const title = await createTitle(ctx.ownerToken, cfg.apiUrl, {
      name: `Screen PDF Title ${ctx.unique}`,
      publicationType: 'BOOK',
    });

    await setTitleFontPolicy(ctx.ownerToken, cfg.apiUrl, title.uid, {
      policyMode: 'ALLOWLIST',
      items: [{ fontUid: fontA.uid, sort: 0 }],
    });
    await setTitleColorOverride(ctx.ownerToken, cfg.apiUrl, title.uid, [
      { swatchKey: ACCENT_COLOR, operation: 'OVERRIDE', ...OVERRIDE_ACCENT, sort: 0 },
    ]);

    // API surface consumed by the editor's EditorResourceRegistry.
    const resources = await getResources(ctx.ownerToken, cfg.apiUrl, title.uid);
    expect(resources.fonts.map((font) => font.name)).toEqual([FONT_A_NAME]);
    expect(resources.fonts.map((font) => font.uid)).toEqual([fontA.uid]);
    expect(resources.fonts.map((font) => font.uid)).not.toContain(fontB.uid);
    const effectiveColors = colorsByName(resources.colors);
    expect(effectiveColors.get(ACCENT_COLOR)).toEqual({ name: ACCENT_COLOR, ...OVERRIDE_ACCENT });
    expect(effectiveColors.get(BODY_COLOR)).toEqual({
      name: BODY_COLOR,
      c: 0,
      m: 0,
      y: 0,
      k: 100,
    });

    const edition = await createEdition(ctx.ownerToken, cfg.apiUrl, {
      titleUid: title.uid,
      publicationType: 'BOOK',
      name: 'Screen PDF Edition',
      printingNo: 1,
      trimWidthMm: 100,
      trimHeightMm: 150,
    });
    const document = await createDocument(ctx.ownerToken, cfg.apiUrl, {
      editionUid: edition.uid,
      title: 'Parity Doc',
    });
    const content = makeSimpleDocument({
      pageCount: 1,
      width: 100,
      height: 150,
      fontFamily: FONT_A_NAME,
      colorName: ACCENT_COLOR,
      text: 'CMYK parity override',
    });
    await putDocumentContent(ctx.ownerToken, cfg.apiUrl, document.uid, content, 1);

    await changeEditionStatus(ctx.ownerToken, cfg.apiUrl, edition.uid, 'IN_REVIEW');
    await changeEditionStatus(ctx.ownerToken, cfg.apiUrl, edition.uid, 'APPROVED');

    const exportResult = await exportDocumentPdf(ctx.ownerToken, cfg.apiUrl, document.uid, {});
    const jobCreated = expectOk<OutputJobCreatedDto>(exportResult.response, 'export document pdf');
    const { job } = await waitForOutputJob(ctx.ownerToken, cfg.apiUrl, jobCreated.jobUid, {
      timeoutMs: 120_000,
      intervalMs: 50,
    });
    expect(job.status).toBe('COMPLETED');
    expect(job.totalPdfPages).toBe(1);

    const downloaded = await downloadOutputJob(ctx.ownerToken, cfg.apiUrl, jobCreated.jobUid);
    const pdf = await readPdfSummary(downloaded.buffer);

    // Font: only the ALLOWLIST font is embedded (the title-excluded font is absent).
    const embeddedNames = [...new Set(pdf.embeddedFonts.map(normalizeEmbeddedFontName))];
    expect(embeddedNames).toHaveLength(1);
    // KMIBMyoungjo.ttf's PostScript name is "SabmlM"; PretendardVariable's is "PretendardVariable-Regular".
    expect(embeddedNames[0]?.toLowerCase()).toContain('sabmlm');
    expect(embeddedNames.join(',').toLowerCase()).not.toContain('pretendard');

    // Color: the PDF operator channels match the effective (overridden) CMYK values.
    const operators = extractCmykOperators(pdf.content);
    expect(operators.length).toBeGreaterThan(0);
    const expectedOverride = {
      c: expectedCmykOperatorChannel(OVERRIDE_ACCENT.c),
      m: expectedCmykOperatorChannel(OVERRIDE_ACCENT.m),
      y: expectedCmykOperatorChannel(OVERRIDE_ACCENT.y),
      k: expectedCmykOperatorChannel(OVERRIDE_ACCENT.k),
    };
    const matchesOverride = operators.some(
      (op) =>
        Math.abs(op.c - expectedOverride.c) < channelTolerance &&
        Math.abs(op.m - expectedOverride.m) < channelTolerance &&
        Math.abs(op.y - expectedOverride.y) < channelTolerance &&
        Math.abs(op.k - expectedOverride.k) < channelTolerance,
    );
    expect(matchesOverride, `expected OVERRIDE operator ${JSON.stringify(expectedOverride)} in ${pdf.content}`).toBe(true);

    const companyDefault = {
      c: expectedCmykOperatorChannel(COMPANY_ACCENT.c),
      m: expectedCmykOperatorChannel(COMPANY_ACCENT.m),
      y: expectedCmykOperatorChannel(COMPANY_ACCENT.y),
      k: expectedCmykOperatorChannel(COMPANY_ACCENT.k),
    };
    const matchesCompanyDefault = operators.some(
      (op) =>
        Math.abs(op.c - companyDefault.c) < 0.002 &&
        Math.abs(op.m - companyDefault.m) < 0.002 &&
        Math.abs(op.y - companyDefault.y) < 0.002 &&
        Math.abs(op.k - companyDefault.k) < 0.002,
    );
    expect(matchesCompanyDefault).toBe(false);
  });
});
