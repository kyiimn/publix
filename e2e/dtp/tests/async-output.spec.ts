import { expect, test } from '@playwright/test';
import {
  addBookDocument,
  bootstrapCompanyAndOwner,
  changeEditionStatus,
  createBook,
  createColor,
  createDocument,
  createEdition,
  createTitle,
  deleteSystemCompany,
  downloadOutputJob,
  exportBookPdf,
  expectOk,
  getBook,
  putDocumentContent,
  updateBook,
  uploadFont,
  waitForOutputJob,
  type BootstrapResult,
} from '../lib/api';
import { getDtpE2eConfig, type DtpE2eConfig } from '../lib/env';
import { loadExampleFont, makeSimpleDocument } from '../lib/fixtures';
import { readPdfSummary } from '../lib/pdf';
import type { OutputJobCreatedDto } from '../lib/types';
import { calcSpineWidthMm, isSaddleStitchPageCountCompliant } from '../../../packages/dto/src/book/spine';

const PAGE_COUNTS = [20, 20, 20] as const;
const EXPECTED_TOTAL_PAGES = 60;
const PAPER_THICKNESS_MM = 0.095;
const TRIM_WIDTH_MM = 100;
const TRIM_HEIGHT_MM = 150;
const FONT_FAMILY = 'E2E Myoungjo';
const COLOR_NAME = 'E2E Black';

test.describe.serial('비동기 출력 E2E (설계 §6.2-5)', () => {
  let cfg: DtpE2eConfig;
  let ctx: BootstrapResult;

  test.beforeAll(async () => {
    cfg = getDtpE2eConfig();
    ctx = await bootstrapCompanyAndOwner(cfg.apiUrl, 'Async Output E2E', {
      maxConcurrentOutputs: 2,
    });
  });

  test.afterAll(async () => {
    if (cfg !== undefined && ctx !== undefined) {
      await deleteSystemCompany(cfg.apiUrl, ctx.company.uid).catch(() => undefined);
    }
  });

  test('3문서 북 202 응답 → RUNNING progress → COMPLETED → PDF 페이지/책등/중철 확인', async () => {
    const fontBytes = await loadExampleFont(cfg.workspaceRoot, 'myoungjo');
    await uploadFont(ctx.ownerToken, cfg.apiUrl, {
      name: FONT_FAMILY,
      fileBuffer: fontBytes,
      fileName: 'e2e-myoungjo.ttf',
    });
    await createColor(ctx.ownerToken, cfg.apiUrl, {
      name: COLOR_NAME,
      c: 0,
      m: 0,
      y: 0,
      k: 100,
    });

    const title = await createTitle(ctx.ownerToken, cfg.apiUrl, {
      name: `Async Output Title ${ctx.unique}`,
      publicationType: 'BOOK',
    });
    const edition = await createEdition(ctx.ownerToken, cfg.apiUrl, {
      titleUid: title.uid,
      publicationType: 'BOOK',
      name: 'Async Output Edition',
      printingNo: 1,
      trimWidthMm: TRIM_WIDTH_MM,
      trimHeightMm: TRIM_HEIGHT_MM,
      bindingType: 'SADDLE_STITCH',
      paperThicknessMm: PAPER_THICKNESS_MM,
    });

    const documentUids: string[] = [];
    for (let index = 0; index < PAGE_COUNTS.length; index += 1) {
      const pageCount = PAGE_COUNTS[index] ?? 1;
      const doc = await createDocument(ctx.ownerToken, cfg.apiUrl, {
        editionUid: edition.uid,
        title: `Output Doc ${index + 1}`,
      });
      const content = makeSimpleDocument({
        pageCount,
        width: TRIM_WIDTH_MM,
        height: TRIM_HEIGHT_MM,
        fontFamily: FONT_FAMILY,
        colorName: COLOR_NAME,
        text: `비동기 출력 검증 문서 ${index + 1} 본문 텍스트`,
      });
      const saved = await putDocumentContent(
        ctx.ownerToken,
        cfg.apiUrl,
        doc.uid,
        content,
        1,
      );
      expect(saved.version).toBe(2);
      documentUids.push(doc.uid);
    }

    const book = await createBook(ctx.ownerToken, cfg.apiUrl, {
      editionUid: edition.uid,
      name: `Async Book ${ctx.unique}`,
    });
    for (const documentUid of documentUids) {
      await addBookDocument(ctx.ownerToken, cfg.apiUrl, book.uid, { documentUid });
    }
    const bookBeforeUpdate = await getBook(ctx.ownerToken, cfg.apiUrl, book.uid);
    const updatedBook = await updateBook(ctx.ownerToken, cfg.apiUrl, book.uid, {
      version: bookBeforeUpdate.version,
      styleSourceDocUid: documentUids[0] ?? null,
      numberingOptions: { pageOrder: 'continue-on-next-odd', insertBlankPage: true },
    });
    expect(updatedBook.version).toBeGreaterThan(book.version);

    await changeEditionStatus(ctx.ownerToken, cfg.apiUrl, edition.uid, 'IN_REVIEW');
    await changeEditionStatus(ctx.ownerToken, cfg.apiUrl, edition.uid, 'APPROVED');

    // 202 must return immediately without rendering in the request handler.
    const { response: exportResponse, elapsedMs } = await exportBookPdf(
      ctx.ownerToken,
      cfg.apiUrl,
      book.uid,
      {},
    );
    test.info().annotations.push({
      type: 'export-202-elapsed-ms',
      description: elapsedMs.toFixed(2),
    });
    const created = expectOk<OutputJobCreatedDto>(exportResponse, 'export book pdf');
    expect(created.status).toBe('QUEUED');
    expect(elapsedMs).toBeLessThan(100);

    const { job, samples } = await waitForOutputJob(ctx.ownerToken, cfg.apiUrl, created.jobUid, {
      timeoutMs: 120_000,
      intervalMs: 25,
    });
    test.info().annotations.push({
      type: 'output-job-samples',
      description: JSON.stringify(samples),
    });

    expect(job.status).toBe('COMPLETED');
    expect(job.progress).toBe(100);
    expect(job.totalPdfPages).toBe(EXPECTED_TOTAL_PAGES);
    expect(job.bytes).not.toBeNull();
    expect((job.bytes ?? 0n) > 0n).toBe(true);
    expect(job.pdfStorageUid).not.toBeNull();
    expect(job.errorCode).toBeNull();
    expect(job.targetType).toBe('BOOK');

    // Progress must be monotonically non-decreasing across polls.
    for (let i = 1; i < samples.length; i += 1) {
      const previous = samples[i - 1];
      const current = samples[i];
      if (previous !== undefined && current !== undefined) {
        expect(current.progress).toBeGreaterThanOrEqual(previous.progress);
      }
    }
    const runningSamples = samples.filter((sample) => sample.status === 'RUNNING');
    const observedProgressIncrease =
      runningSamples.some((sample) => sample.progress === 0) &&
      runningSamples.some((sample) => sample.progress > 0 && sample.progress < 100);
    test.info().annotations.push({
      type: 'running-progress-observed',
      description: JSON.stringify({
        runningCount: runningSamples.length,
        observedProgressIncrease,
      }),
    });
    // RUNNING must be observable with intermediate progress because the 3-doc book streams per document.
    expect(observedProgressIncrease).toBe(true);

    const downloaded = await downloadOutputJob(ctx.ownerToken, cfg.apiUrl, created.jobUid);
    expect(downloaded.contentType).toContain('application/pdf');
    expect(downloaded.buffer.subarray(0, 4).toString('latin1')).toBe('%PDF');

    const pdf = await readPdfSummary(downloaded.buffer);
    expect(pdf.pageCount).toBe(EXPECTED_TOTAL_PAGES);
    expect(pdf.pageCount).toBe(job.totalPdfPages);
    expect(pdf.pageWidthsMm[0]).toBeCloseTo(TRIM_WIDTH_MM, 1);

    // Saddle-stitch requires a multiple of 4 pages, and spine width follows §WU-B15.
    expect(isSaddleStitchPageCountCompliant(pdf.pageCount)).toBe(true);
    const spineWidthMm = calcSpineWidthMm({
      totalPdfPages: pdf.pageCount,
      paperThicknessMm: PAPER_THICKNESS_MM,
      bindingType: 'SADDLE_STITCH',
    });
    expect(spineWidthMm).toBeCloseTo((EXPECTED_TOTAL_PAGES / 2) * PAPER_THICKNESS_MM, 6);
    expect(spineWidthMm).toBeCloseTo(2.85, 6);
  });
});

