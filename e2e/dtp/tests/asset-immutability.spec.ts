import { expect, test } from '@playwright/test';
import {
  addAssetVersion,
  bootstrapCompanyAndAdmin,
  createDocument,
  createEdition,
  createTitle,
  deleteSystemCompany,
  downloadOutputJob,
  expectOk,
  exportDocumentPdf,
  getAssetOriginal,
  getAssetPlacements,
  getDocumentContent,
  putDocumentContent,
  uploadAsset,
  waitForOutputJob,
  type BootstrapResult,
} from '../lib/api';
import { getDtpE2eConfig, type DtpE2eConfig } from '../lib/env';
import { makeSimpleDocument, makeSolidPng, withAssetImageFrame } from '../lib/fixtures';
import { readPdfSummary } from '../lib/pdf';
import type { OutputJobCreatedDto } from '../lib/types';

const V1_SIZE = { width: 8, height: 8 };
const V2_SIZE = { width: 12, height: 12 };

test.describe.serial('에셋 불변성 E2E — v1/v2 원본 보존·isOutdated·재배치 후 PDF v2 (설계 §8.2)', () => {
  let cfg: DtpE2eConfig;
  let ctx: BootstrapResult;

  test.beforeAll(async () => {
    cfg = getDtpE2eConfig();
    ctx = await bootstrapCompanyAndAdmin(cfg.apiUrl, 'Asset Immutability E2E', {
      maxConcurrentOutputs: 2,
    });
  });

  test.afterAll(async () => {
    if (cfg !== undefined && ctx !== undefined) {
      await deleteSystemCompany(cfg.apiUrl, ctx.company.uid).catch(() => undefined);
    }
  });

  test('v1 배치 → v2 업로드 → 원본 바이트 동일 → isOutdated → 재배치 → PDF에 v2 반영', async () => {
    const v1Png = makeSolidPng(V1_SIZE.width, V1_SIZE.height, [255, 0, 0, 255]);
    const v2Png = makeSolidPng(V2_SIZE.width, V2_SIZE.height, [0, 0, 255, 255]);

    const title = await createTitle(ctx.adminToken, cfg.apiUrl, {
      name: `Asset Title ${ctx.unique}`,
      publicationType: 'BOOK',
    });
    const edition = await createEdition(ctx.adminToken, cfg.apiUrl, {
      titleUid: title.uid,
      publicationType: 'BOOK',
      name: 'Asset Edition',
      printingNo: 1,
      trimWidthMm: 100,
      trimHeightMm: 150,
    });
    const document = await createDocument(ctx.adminToken, cfg.apiUrl, {
      editionUid: edition.uid,
      title: 'Asset Doc',
    });
    const baseDoc = makeSimpleDocument({
      pageCount: 1,
      width: 100,
      height: 150,
      fontFamily: 'Unused',
      colorName: 'Unused',
    });

    const asset = await uploadAsset(ctx.adminToken, cfg.apiUrl, {
      name: 'Immutable Photo',
      fileBuffer: v1Png,
      fileName: 'photo-v1.png',
      titleUid: title.uid,
      tags: ['e2e'],
    });
    expect(asset.currentVersionNo).toBe(1);

    // Place v1 in the document content → derived AssetPlacement row.
    const v1Url = `dtp-asset/${asset.uid}/1`;
    const v1Content = withAssetImageFrame(baseDoc, v1Url);
    const saveV1 = await putDocumentContent(ctx.adminToken, cfg.apiUrl, document.uid, v1Content, 1);
    expect(saveV1.version).toBe(2);

    const placementsV1 = await getAssetPlacements(ctx.adminToken, cfg.apiUrl, asset.uid);
    expect(placementsV1).toHaveLength(1);
    expect(placementsV1[0]).toMatchObject({
      documentUid: document.uid,
      frameId: 'asset-image-frame',
      placedVersionNo: 1,
      currentVersionNo: 1,
      isOutdated: false,
    });

    // Export (DRAFT proof) — PDF embeds the v1 8×8 image.
    const v1Export = await exportDocumentPdf(ctx.adminToken, cfg.apiUrl, document.uid, {});
    const v1JobCreated = expectOk<OutputJobCreatedDto>(v1Export.response, 'export v1 doc');
    const v1Done = await waitForOutputJob(ctx.adminToken, cfg.apiUrl, v1JobCreated.jobUid, {
      timeoutMs: 120_000,
      intervalMs: 50,
    });
    expect(v1Done.job.status).toBe('COMPLETED');
    const v1Pdf = await readPdfSummary(
      (await downloadOutputJob(ctx.adminToken, cfg.apiUrl, v1JobCreated.jobUid)).buffer,
    );
    expect(v1Pdf.imageSizes).toEqual(expect.arrayContaining([V1_SIZE]));
    expect(v1Pdf.imageSizes).not.toContainEqual(V2_SIZE);

    // Upload v2 — immutable version addition.
    const v2 = await addAssetVersion(ctx.adminToken, cfg.apiUrl, asset.uid, {
      fileBuffer: v2Png,
      fileName: 'photo-v2.png',
    });
    expect(v2.versionNo).toBe(2);
    expect(v2.bytes).toBe(BigInt(v2Png.length));

    // v1 original read-back bytes are unchanged.
    const v1ReadBack = await getAssetOriginal(ctx.adminToken, cfg.apiUrl, asset.uid, 1);
    expect(v1ReadBack.equals(v1Png)).toBe(true);
    const v2ReadBack = await getAssetOriginal(ctx.adminToken, cfg.apiUrl, asset.uid, 2);
    expect(v2ReadBack.equals(v2Png)).toBe(true);

    // Placement is flagged outdated (placed v1, current v2).
    const placementsOutdated = await getAssetPlacements(ctx.adminToken, cfg.apiUrl, asset.uid);
    expect(placementsOutdated).toHaveLength(1);
    expect(placementsOutdated[0]).toMatchObject({
      placedVersionNo: 1,
      currentVersionNo: 2,
      isOutdated: true,
    });

    // Re-place v2 by saving document content referencing version 2.
    const current = await getDocumentContent(ctx.adminToken, cfg.apiUrl, document.uid);
    const v2Url = `dtp-asset/${asset.uid}/2`;
    const v2Content = withAssetImageFrame(baseDoc, v2Url);
    const saveV2 = await putDocumentContent(
      ctx.adminToken,
      cfg.apiUrl,
      document.uid,
      v2Content,
      current.version,
    );
    expect(saveV2.version).toBe(current.version + 1);

    const placementsV2 = await getAssetPlacements(ctx.adminToken, cfg.apiUrl, asset.uid);
    expect(placementsV2).toHaveLength(1);
    expect(placementsV2[0]).toMatchObject({
      placedVersionNo: 2,
      currentVersionNo: 2,
      isOutdated: false,
    });

    // Export again — the PDF now embeds the v2 12×12 image, not v1.
    const v2Export = await exportDocumentPdf(ctx.adminToken, cfg.apiUrl, document.uid, {});
    const v2JobCreated = expectOk<OutputJobCreatedDto>(v2Export.response, 'export v2 doc');
    const v2Done = await waitForOutputJob(ctx.adminToken, cfg.apiUrl, v2JobCreated.jobUid, {
      timeoutMs: 120_000,
      intervalMs: 50,
    });
    expect(v2Done.job.status).toBe('COMPLETED');
    const v2Pdf = await readPdfSummary(
      (await downloadOutputJob(ctx.adminToken, cfg.apiUrl, v2JobCreated.jobUid)).buffer,
    );
    expect(v2Pdf.imageSizes).toEqual(expect.arrayContaining([V2_SIZE]));
    expect(v2Pdf.imageSizes).not.toContainEqual(V1_SIZE);
  });
});
