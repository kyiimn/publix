import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFPage,
} from 'pdf-lib';
import { overlayImageOnPdf } from './overlay-image.js';
import { imageToPdfSnippet } from './image-to-pdf-snippet.js';
import { MM_TO_PT } from './print-marks.js';
import { readPageContentText } from './__test__/stream-text.js';
import type { CornerRadiiMm, Pdfx4ArtworkOptions } from '@publix/imaging';

vi.mock('./image-to-pdf-snippet.js', () => ({ imageToPdfSnippet: vi.fn() }));
const mockImageToPdfSnippet = vi.mocked(imageToPdfSnippet);

const TEMP_DIRS: string[] = [];
afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

const makeSnippetPath = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'overlay-image-'));
  TEMP_DIRS.push(dir);
  return join(dir, 'snippet.pdf');
};

const buildSnippet = async (): Promise<string> => {
  const path = makeSnippetPath();
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  page.drawRectangle({ x: 0, y: 0, width: 10, height: 10 });
  writeFileSync(path, await doc.save());
  return path;
};

const buildMain = async (): Promise<{ doc: PDFDocument; page: PDFPage }> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 200]);
  return { doc, page };
};

const pageContentText = async (doc: PDFDocument): Promise<string> => {
  const bytes = await doc.save();
  const reloaded = await PDFDocument.load(bytes);
  return readPageContentText(reloaded, 0);
};

const countOps = (text: string, op: 'q' | 'Q'): number =>
  text.trim().split(/\s+/).filter((token) => token === op).length;

const parseTranslateOps = (text: string): Array<[number, number]> =>
  [...text.matchAll(/1\s+0\s+0\s+1\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+cm/g)]
    .map((m) => [Number(m[1]), Number(m[2])]);

const rect = { x: 10, y: 10, width: 50, height: 30 };
const image = { x: 0, y: 0, width: 50, height: 30 };
const FAKE_IMAGE_PATH = join(tmpdir(), 'fake.png');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('overlay-image — overlayImageOnPdf', () => {
  it('기본 경로: 클립·회전·투명도 없이 스니펫을 그린다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    await overlayImageOnPdf({
      mainPdfDoc: doc, targetPage: page, imagePath: FAKE_IMAGE_PATH, rect, image,
    });
    const text = await pageContentText(doc);
    expect(text).toContain('Do');
    expect(text).not.toMatch(/W\s+n/);
    expect(countOps(text, 'q')).toBe(countOps(text, 'Q'));
    const translates = parseTranslateOps(text);
    const xPt = rect.x * MM_TO_PT;
    const yPt = 200 - (rect.y + rect.height) * MM_TO_PT;
    expect(translates[0]?.[0]).toBeCloseTo(xPt, 4);
    expect(translates[0]?.[1]).toBeCloseTo(yPt, 4);
    expect(existsSync(snippetPdfPath)).toBe(false);
    expect(mockImageToPdfSnippet).toHaveBeenCalledWith(
      FAKE_IMAGE_PATH,
      expect.objectContaining({ pageWidthMm: 50, pageHeightMm: 30 }),
      expect.objectContaining({ skipPathExtraction: false }),
    );
  });

  it('둥근 모서리 클리핑은 clip(W n) 연산자를 만들고 q/Q 균형을 유지한다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    const clipBorderRadius: CornerRadiiMm = { tl: 5, tr: 0, br: 0, bl: 0 };
    await overlayImageOnPdf({ mainPdfDoc: doc, targetPage: page, imagePath: FAKE_IMAGE_PATH, rect, image, clipBorderRadius });
    const text = await pageContentText(doc);
    expect(text).toMatch(/W\s+n/);
    expect(countOps(text, 'q')).toBe(countOps(text, 'Q'));
  });

  it('타원 클리핑은 clip(W n) 연산자를 만든다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    await overlayImageOnPdf({ mainPdfDoc: doc, targetPage: page, imagePath: FAKE_IMAGE_PATH, rect, image, clipShape: 'ellipse' });
    const text = await pageContentText(doc);
    expect(text).toMatch(/W\s+n/);
    expect(countOps(text, 'q')).toBe(countOps(text, 'Q'));
  });

  it('회전이 있으면 타원 클리핑과 원점 기준 회전을 적용한다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    await overlayImageOnPdf({ mainPdfDoc: doc, targetPage: page, imagePath: FAKE_IMAGE_PATH, rect, image, rotation: 90, clipShape: 'ellipse' });
    const text = await pageContentText(doc);
    expect(text).toMatch(/W\s+n/);
    const translates = parseTranslateOps(text);
    expect(translates[0]?.[0]).toBeCloseTo(rect.x * MM_TO_PT, 4);
    expect(translates[0]?.[1]).toBeCloseTo(200 - rect.y * MM_TO_PT, 4);
    const cmMatches = [...text.matchAll(/([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+cm/g)];
    const rotMatrix = cmMatches[1]?.slice(1, 7).map(Number) ?? [];
    expect(rotMatrix).toHaveLength(6);
    expect(rotMatrix[0]).toBeCloseTo(0, 6);
    expect(rotMatrix[1]).toBeCloseTo(-1, 6);
    expect(rotMatrix[2]).toBeCloseTo(1, 6);
    expect(rotMatrix[3]).toBeCloseTo(0, 6);
    expect(rotMatrix[4]).toBeCloseTo(0, 6);
    expect(rotMatrix[5]).toBeCloseTo(0, 6);
    expect(countOps(text, 'q')).toBe(countOps(text, 'Q'));
  });

  it('회전 + 둥근 모서리는 클리핑(W n)을 적용한다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    await overlayImageOnPdf({
      mainPdfDoc: doc, targetPage: page, imagePath: FAKE_IMAGE_PATH, rect, image,
      rotation: 45, clipBorderRadius: { tl: 3, tr: 3, br: 3, bl: 3 },
    });
    const text = await pageContentText(doc);
    expect(text).toMatch(/W\s+n/);
    expect(countOps(text, 'q')).toBe(countOps(text, 'Q'));
  });

  it('회전만 있고 클립이 없으면 클리핑(W n) 없이 그린다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    await overlayImageOnPdf({ mainPdfDoc: doc, targetPage: page, imagePath: FAKE_IMAGE_PATH, rect, image, rotation: 30 });
    const text = await pageContentText(doc);
    expect(text).toContain('Do');
    expect(text).not.toMatch(/W\s+n/);
    expect(countOps(text, 'q')).toBe(countOps(text, 'Q'));
  });

  it('투명도가 있으면 ExtGState(gs)와 /ca 0.5를 적용한다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    await overlayImageOnPdf({ mainPdfDoc: doc, targetPage: page, imagePath: FAKE_IMAGE_PATH, rect, image, opacity: 0.5 });
    const text = await pageContentText(doc);
    expect(text).toContain('gs');
    expect(countOps(text, 'q')).toBe(countOps(text, 'Q'));
    const extGState = page.node.Resources()?.lookup(PDFName.of('ExtGState'), PDFDict);
    expect(extGState).toBeDefined();
    const gsValues = extGState?.values().map((ref) => doc.context.lookup(ref)) ?? [];
    const hasCa05 = gsValues.some(
      (entry) => entry instanceof PDFDict && entry.lookup(PDFName.of('ca'))?.toString() === '0.5',
    );
    expect(hasCa05).toBe(true);
  });

  it('flip/rotation/artwork 옵션을 imageToPdfSnippet에 전달한다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    const artwork: Pdfx4ArtworkOptions = { outputIntentProfileId: 'abcd', outputIntentIccProfile: new Uint8Array(132) };
    await overlayImageOnPdf({
      mainPdfDoc: doc, targetPage: page, imagePath: FAKE_IMAGE_PATH,
      rect, image: { ...image, flipX: true, flipY: true, rotation: 15 },
      skipPathExtraction: true,
      artwork: { pdfx4: artwork },
    });
    expect(mockImageToPdfSnippet).toHaveBeenCalledWith(
      FAKE_IMAGE_PATH,
      expect.objectContaining({ flipX: true, flipY: true, rotation: 15 }),
      expect.objectContaining({ skipPathExtraction: true, artwork: { pdfx4: artwork } }),
    );
  });

  it('PDF/X-1a profile을 imageToPdfSnippet 옵션으로 전달한다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    await overlayImageOnPdf({
      mainPdfDoc: doc,
      targetPage: page,
      imagePath: FAKE_IMAGE_PATH,
      rect,
      image,
      profile: 'pdfx1a',
    });
    expect(mockImageToPdfSnippet).toHaveBeenCalledWith(
      FAKE_IMAGE_PATH,
      expect.any(Object),
      expect.objectContaining({ profile: 'pdfx1a' }),
    );
  });

  it('스니펫 로드 실패 시에도 임시 snippet 파일을 삭제한다', async () => {
    const badSnippetPath = makeSnippetPath();
    writeFileSync(badSnippetPath, 'not a valid pdf');
    mockImageToPdfSnippet.mockResolvedValue(badSnippetPath);
    const { doc, page } = await buildMain();
    await expect(
      overlayImageOnPdf({ mainPdfDoc: doc, targetPage: page, imagePath: FAKE_IMAGE_PATH, rect, image }),
    ).rejects.toThrow();
    expect(existsSync(badSnippetPath)).toBe(false);
  });

  it('모든 모서리 반경이 0이면 클리핑(W n)을 만들지 않는다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    await overlayImageOnPdf({
      mainPdfDoc: doc,
      targetPage: page,
      imagePath: FAKE_IMAGE_PATH,
      rect,
      image,
      clipBorderRadius: { tl: 0, tr: 0, br: 0, bl: 0 },
    });
    const text = await pageContentText(doc);
    expect(text).not.toMatch(/W\s+n/);
  });

  it('opacity가 1이면 ExtGState(gs) 리소스를 추가하지 않는다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    await overlayImageOnPdf({
      mainPdfDoc: doc,
      targetPage: page,
      imagePath: FAKE_IMAGE_PATH,
      rect,
      image,
      opacity: 1,
    });
    const text = await pageContentText(doc);
    expect(text).not.toContain('gs');
    const extGState = page.node.Resources()?.lookup(PDFName.of('ExtGState'));
    expect(extGState === undefined || (extGState instanceof PDFDict && extGState.keys().length === 0)).toBe(true);
  });

  it('imageToPdfSnippet 예외를 그대로 전파한다', async () => {
    mockImageToPdfSnippet.mockRejectedValue(new Error('snippet generation failed'));
    const { doc, page } = await buildMain();
    await expect(
      overlayImageOnPdf({ mainPdfDoc: doc, targetPage: page, imagePath: FAKE_IMAGE_PATH, rect, image }),
    ).rejects.toThrow('snippet generation failed');
  });

  it('clipShape: ellipse와 clipBorderRadius가 함께 주어지면 ellipse가 우선한다', async () => {
    const ellipseOnlySnippet = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValueOnce(ellipseOnlySnippet);
    const ellipseOnly = await buildMain();
    await overlayImageOnPdf({
      mainPdfDoc: ellipseOnly.doc,
      targetPage: ellipseOnly.page,
      imagePath: FAKE_IMAGE_PATH,
      rect,
      image,
      clipShape: 'ellipse',
    });
    const ellipseText = await pageContentText(ellipseOnly.doc);

    const bothSnippet = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValueOnce(bothSnippet);
    const both = await buildMain();
    await overlayImageOnPdf({
      mainPdfDoc: both.doc,
      targetPage: both.page,
      imagePath: FAKE_IMAGE_PATH,
      rect,
      image,
      clipShape: 'ellipse',
      clipBorderRadius: { tl: 8, tr: 8, br: 8, bl: 8 },
    });
    const bothText = await pageContentText(both.doc);

    expect(bothText).toMatch(/W\s+n/);
    expect(bothText).toBe(ellipseText);
  });

  it('drawPage가 예외를 던져도 q/Q 그래픽 상태 균형을 유지하고 스니펫을 삭제한다', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    const drawSpy = vi.spyOn(page, 'drawPage').mockImplementationOnce(() => {
      throw new Error('draw boom');
    });
    try {
      await expect(
        overlayImageOnPdf({
          mainPdfDoc: doc,
          targetPage: page,
          imagePath: FAKE_IMAGE_PATH,
          rect,
          image,
          rotation: 30,
          opacity: 0.5,
        }),
      ).rejects.toThrow('draw boom');
    } finally {
      drawSpy.mockRestore();
    }
    const text = await pageContentText(doc);
    expect(countOps(text, 'q')).toBeGreaterThan(0);
    expect(countOps(text, 'q')).toBe(countOps(text, 'Q'));
    expect(existsSync(snippetPdfPath)).toBe(false);
  });

  it('emits /OPM 0 for colorize explicit knockout with overprintMode 0 (WU-P18-10 / W3-M6)', async () => {
    const snippetPdfPath = await buildSnippet();
    mockImageToPdfSnippet.mockResolvedValue(snippetPdfPath);
    const { doc, page } = await buildMain();
    const inkPlanStub = {
      resolveSpec: () => ({
        kind: 'cmyk' as const,
        cmyk: { c: 0, m: 0, y: 0, k: 255 },
        overprint: false,
        overprintMode: 0 as const,
      }),
    };
    await overlayImageOnPdf({
      mainPdfDoc: doc,
      targetPage: page,
      imagePath: FAKE_IMAGE_PATH,
      rect,
      image,
      colorizeColorSpec: { kind: 'process', cmyk: { c: 0, m: 0, y: 0, k: 255 }, overprint: false, overprintMode: 0 },
      inkPlan: inkPlanStub as unknown as NonNullable<Parameters<typeof overlayImageOnPdf>[0]['inkPlan']>,
    });
    const extGState = page.node.Resources()?.lookupMaybe(PDFName.of('ExtGState'), PDFDict);
    expect(extGState).toBeDefined();
    const keys = extGState?.keys() ?? [];
    expect(keys.length).toBeGreaterThan(0);
    const gs = extGState?.lookup(keys[0]!, PDFDict);
    expect(gs?.lookupMaybe(PDFName.of('OPM'), PDFNumber)?.asNumber()).toBe(0);
  });
});
