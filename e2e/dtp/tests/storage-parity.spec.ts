import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  packageBook,
  putDocumentContent,
  updateBook,
  uploadFont,
  waitForOutputJob,
  type BootstrapResult,
} from '../lib/api';
import { getDtpE2eConfig, type DtpE2eConfig } from '../lib/env';
import {
  buildBookFixture,
  extractZip,
  loadExampleFont,
  runPubxbookCli,
} from '../lib/fixtures';
import { readPdfSummary } from '../lib/pdf';
import type { OutputJobCreatedDto } from '../lib/types';

const FONT_FAMILY = 'E2E Parity Myoungjo';
const COLOR_NAME = 'E2E Parity K100';

test.describe.serial('저장소 중립 파리티 — DB 어댑터 vs .pubxbook CLI (설계 §7.2)', () => {
  let cfg: DtpE2eConfig;
  let ctx: BootstrapResult;
  const tempDirs: string[] = [];

  test.beforeAll(async () => {
    cfg = getDtpE2eConfig();
    ctx = await bootstrapCompanyAndOwner(cfg.apiUrl, 'Storage Parity E2E', {
      maxConcurrentOutputs: 2,
    });
  });

  test.afterAll(async () => {
    if (cfg !== undefined && ctx !== undefined) {
      await deleteSystemCompany(cfg.apiUrl, ctx.company.uid).catch(() => undefined);
    }
    for (const dir of tempDirs) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  test('동일 3문서 북의 페이지 수·링크·아웃라인이 100% 일치한다', async () => {
    const fontBytes = await loadExampleFont(cfg.workspaceRoot, 'myoungjo');
    await uploadFont(ctx.ownerToken, cfg.apiUrl, {
      name: FONT_FAMILY,
      fileBuffer: fontBytes,
      fileName: 'e2e-parity-myoungjo.ttf',
    });
    await createColor(ctx.ownerToken, cfg.apiUrl, {
      name: COLOR_NAME,
      c: 0,
      m: 0,
      y: 0,
      k: 100,
    });

    const title = await createTitle(ctx.ownerToken, cfg.apiUrl, {
      name: `Parity Title ${ctx.unique}`,
      publicationType: 'BOOK',
    });
    const edition = await createEdition(ctx.ownerToken, cfg.apiUrl, {
      titleUid: title.uid,
      publicationType: 'BOOK',
      name: 'Parity Edition',
      printingNo: 1,
      trimWidthMm: 100,
      trimHeightMm: 150,
    });

    const docs: Array<{ uid: string; title: string; version: number }> = [];
    for (const titleLabel of ['Preface', 'Chapter 1', 'Chapter 2']) {
      const doc = await createDocument(ctx.ownerToken, cfg.apiUrl, {
        editionUid: edition.uid,
        title: titleLabel,
      });
      docs.push({ uid: doc.uid, title: titleLabel, version: doc.version });
    }
    const prefaceDoc = docs[0];
    const ch1Doc = docs[1];
    const ch2Doc = docs[2];
    if (prefaceDoc === undefined || ch1Doc === undefined || ch2Doc === undefined) {
      throw new Error('Expected three documents');
    }

    const book = await createBook(ctx.ownerToken, cfg.apiUrl, {
      editionUid: edition.uid,
      name: `ParityBook-${ctx.unique}`,
    });

    const numberingOverrides: Array<Record<string, unknown> | undefined> = [
      { pageMode: 'start-at', startPageNumber: 1, pageNumberFormat: 'lower-roman' },
      { pageMode: 'start-at', startPageNumber: 1 },
      undefined,
    ];
    const docSpecs: Array<{ uid: string; numberingOverride?: Record<string, unknown> }> = [
      { uid: prefaceDoc.uid, numberingOverride: numberingOverrides[0] ?? {} },
      { uid: ch1Doc.uid, numberingOverride: numberingOverrides[1] ?? {} },
      { uid: ch2Doc.uid },
    ];
    for (const spec of docSpecs) {
      await addBookDocument(ctx.ownerToken, cfg.apiUrl, book.uid, {
        documentUid: spec.uid,
        ...(spec.numberingOverride !== undefined && { numberingOverride: spec.numberingOverride }),
      });
    }
    const bookBeforeUpdate = await getBook(ctx.ownerToken, cfg.apiUrl, book.uid);
    await updateBook(ctx.ownerToken, cfg.apiUrl, book.uid, {
      version: bookBeforeUpdate.version,
      styleSourceDocUid: ch1Doc.uid,
      numberingOptions: { pageOrder: 'continue-on-next-odd', insertBlankPage: true },
    });

    const fixture = await buildBookFixture(cfg.workspaceRoot, {
      prefaceDocUid: prefaceDoc.uid,
      ch1DocUid: ch1Doc.uid,
      ch2DocUid: ch2Doc.uid,
      bookUid: book.uid,
      bookName: book.name,
      fontFamily: FONT_FAMILY,
      colorName: COLOR_NAME,
    });

    for (const doc of docs) {
      const content = fixture.docsById.get(doc.uid);
      if (content === undefined) throw new Error(`Fixture missing doc ${doc.uid}`);
      await putDocumentContent(ctx.ownerToken, cfg.apiUrl, doc.uid, content, doc.version);
    }

    await changeEditionStatus(ctx.ownerToken, cfg.apiUrl, edition.uid, 'IN_REVIEW');
    await changeEditionStatus(ctx.ownerToken, cfg.apiUrl, edition.uid, 'APPROVED');

    // (a) DB adapter + daemon BOOK export.
    const exportResponse = await exportBookPdf(ctx.ownerToken, cfg.apiUrl, book.uid, {});
    const exportJob = expectOk<OutputJobCreatedDto>(exportResponse.response, 'export parity book');
    const exported = await waitForOutputJob(ctx.ownerToken, cfg.apiUrl, exportJob.jobUid, {
      timeoutMs: 120_000,
      intervalMs: 50,
    });
    expect(exported.job.status).toBe('COMPLETED');
    const daemonPdf = await downloadOutputJob(ctx.ownerToken, cfg.apiUrl, exportJob.jobUid);
    const daemonSummary = await readPdfSummary(daemonPdf.buffer);

    expect(exported.job.totalPdfPages).toBe(9);
    expect(daemonSummary.pageCount).toBe(9);
    expect(daemonSummary.outlines).toEqual([
      { title: '서문', page: 0 },
      { title: '제1장', page: 2 },
      { title: '제2장', page: 6 },
    ]);
    expect(daemonSummary.links).toEqual(
      expect.arrayContaining([
        { source: 0, target: 0 },
        { source: 0, target: 2 },
        { source: 0, target: 6 },
        { source: 2, target: 6 },
      ]),
    );
    expect(daemonSummary.links).toHaveLength(4);

    // (b) BOOK_PACKAGE → extract .pubxbook → LocalFileBookDataSourceAdapter CLI render.
    const packageJob = await packageBook(ctx.ownerToken, cfg.apiUrl, book.uid, {});
    const packaged = await waitForOutputJob(ctx.ownerToken, cfg.apiUrl, packageJob.jobUid, {
      timeoutMs: 120_000,
      intervalMs: 50,
    });
    expect(packaged.job.status).toBe('COMPLETED');
    const zipDownload = await downloadOutputJob(ctx.ownerToken, cfg.apiUrl, packageJob.jobUid);
    const extractDir = await mkdtemp(join(tmpdir(), 'dtp-parity-pkg-'));
    tempDirs.push(extractDir);
    const extracted = await extractZip(zipDownload.buffer, extractDir);
    const manifestEntry = [...extracted.entries()].find(([name]) => name.endsWith('.pubxbook'));
    expect(manifestEntry, 'package zip must contain a .pubxbook manifest').toBeDefined();
    if (manifestEntry === undefined) throw new Error('Missing .pubxbook manifest');
    expect([...extracted.keys()].some((name) => name.endsWith('Instructions.txt'))).toBe(true);
    expect([...extracted.keys()].some((name) => name.startsWith('chapters/'))).toBe(true);

    const outDir = await mkdtemp(join(tmpdir(), 'dtp-parity-out-'));
    tempDirs.push(outDir);
    const outPath = join(outDir, 'local-book.pdf');
    const cliResult = await runPubxbookCli(cfg.workspaceRoot, {
      bookPath: manifestEntry[1],
      outPath,
      companyUid: ctx.company.uid,
      titleUid: title.uid,
    });
    expect(cliResult.totalPdfPages).toBe(9);
    expect(cliResult.bytes).toBeGreaterThan(0);

    const localPdf = await readFile(outPath);
    const localSummary = await readPdfSummary(localPdf);

    // Storage-neutral parity: page count, links and outlines match 100%.
    expect(localSummary.pageCount).toBe(daemonSummary.pageCount);
    expect(localSummary.links).toEqual(daemonSummary.links);
    expect(localSummary.outlines).toEqual(daemonSummary.outlines);
    expect(localSummary.pageWidthsMm).toEqual(daemonSummary.pageWidthsMm);
  });
});
