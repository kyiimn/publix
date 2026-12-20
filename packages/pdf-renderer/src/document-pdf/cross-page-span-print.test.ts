import { readFileSync } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  PageEngine,
  FontLoaderEngineImpl,
  ColorRegistryEngineImpl,
  type PrintPostData,
} from 'layout-element/engine';
import type { FontEntry } from './types.js';
import { renderPdf } from './render-pdf.js';
import { extractPostData } from './extract-post-data.js';
import type { PagePostData } from './extract-post-data.js';
import type { DocumentData } from 'layout-element/engine';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_TTF_PATH = resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);
const FONT_FAMILY = 'Myoungjo';
const FONT_ENTRY: FontEntry = {
  family: FONT_FAMILY,
  base64Data: readFileSync(FONT_TTF_PATH).toString('base64'),
};

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const makeOutputDir = async (): Promise<string> => {
  const dir = await mkdtemp(join('/tmp/opencode', 'span-print-'));
  outputDirs.push(dir);
  return dir;
};

/**
 * 걸침 스니펫 렌더 검증 (§12).
 *
 * 스니펫 아이템(소유 면 로컬)을 대상 면 로컬로 평행이동하고 물리 페이지
 * 경계로 클립해 그리는 경로를 직접 구동한다 — 엔진 스니펫 추출은
 * `verify-cross-page-print-node.mjs`가 소유하고, 여기서는 pdf-gen 렌더
 * 경로(translate/clip/3패스 재사용)가 실제 PDF를 산출하는지 단언한다.
 */
describe('cross-page span print snippet rendering', () => {
  it('스니펫을 소유 면·걸친 면 양쪽에 평행이동해 그리고 2면 PDF를 만든다', async () => {
    const fontLoader = FontLoaderEngineImpl.create();
    await fontLoader.init([{ family: FONT_FAMILY, base64Data: FONT_ENTRY.base64Data }]);
    const colorRegistry = ColorRegistryEngineImpl.create();
    colorRegistry.init({});

    // 소유 면 좌표의 프레임 아이템(배경 사각형 1개)을 만든다.
    const sourceEngine = PageEngine.create(
      {
        width: 190, height: 260, columns: 6, gap: 3,
        paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10,
        paragraphStyle: { lineGap: 1.2 },
        textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
        children: [{
          type: 'frame', id: 'snippet-frame', position: 'absolute',
          left: 40, top: 20, width: 180, height: 60,
          backgroundColor: 'red', backgroundOpacity: 1,
        }],
      },
      fontLoader,
      colorRegistry,
    );
    sourceEngine.childrenData = [
      {
        type: 'frame', id: 'snippet-frame', position: 'absolute',
        left: 40, top: 20, width: 180, height: 60,
        backgroundColor: 'red', backgroundOpacity: 1,
      },
    ];
    sourceEngine.layout();
    const items: PrintPostData[] = [...sourceEngine.printPostData];

    const snippet = (deltaXMm: number): PagePostData => ({
      widthMm: 190,
      heightMm: 260,
      bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
      postData: [],
      crossPageSnippets: [{
        frameId: 'snippet-frame',
        widthMm: 220,
        heightMm: 60,
        zIndex: 1,
        deltaXMm,
        deltaYMm: 0,
        items,
      }],
    });

    const outputDir = await makeOutputDir();
    const result = await renderPdf({
      pages: (async function* () {
        yield snippet(0);
        yield snippet(-190);
      })(),
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir,
      chunkPages: 1,
    });

    const bytes = await stat(result.finalPdfPath);
    expect(bytes.size).toBeGreaterThan(0);
    const pdf = await PDFDocument.load(readFileSync(result.finalPdfPath));
    expect(pdf.getPageCount()).toBe(2);
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(190 * (72 / 25.4), 3);
    expect(pdf.getPage(1).getWidth()).toBeCloseTo(190 * (72 / 25.4), 3);
  });
});

/**
 * 실문서 end-to-end — `extractPostData`가 스팬 프레임을 일반 아이템에서
 * 분리해 문서 레벨 스니펫으로 부착하고, `renderPdf`가 이를 각 면에 그려
 * 2면 PDF를 산출하는지 단언한다(§12).
 */
describe('cross-page span print — real document end-to-end', () => {
  it('스팬(텍스트·표)을 소유 면에서 분리해 양면 스니펫으로 인쇄한다', async () => {
    const text = '가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허'.repeat(6);
    const page = (pageNumber: number, children: unknown[]) => ({
      id: `e2e-p${pageNumber}`,
      pageNumber,
      width: 190,
      height: 260,
      columns: 6,
      gap: 3,
      paddingTop: 10,
      paddingRight: 10,
      paddingBottom: 10,
      paddingLeft: 10,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
      children,
    });
    const documentData = {
      id: 'e2e-span',
      width: 190,
      height: 260,
      columns: 6,
      gap: 3,
      slotMode: 'positional',
      spreadPages: 2,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
      pages: [
        page(1, [
          {
            type: 'frame', id: 'e2e-span-text', left: 0, top: 0, width: 6, height: 10, zIndex: 1,
            crossPage: { direction: 'next', destCount: 1, destWidth: 2 },
            children: { type: 'text-frame', id: 'e2e-span-text-inner', content: text },
          },
          {
            type: 'frame', id: 'e2e-span-table', left: 0, top: 12, width: 6, height: 5, zIndex: 2,
            crossPage: { direction: 'next', destCount: 1, destWidth: 2 },
            children: {
              type: 'table',
              children: [{
                type: 'tr',
                height: 5,
                children: [{
                  type: 'td',
                  children: [{
                    type: 'frame', id: 'e2e-cell', left: 0, top: 0, width: 1, height: 1,
                    children: { type: 'text-frame', id: 'e2e-cell-text', content: text },
                  }],
                }],
              }],
            },
          },
        ]),
        page(2, []),
      ],
    } as unknown as DocumentData;

    const { pages } = await extractPostData({
      documentData,
      fonts: [FONT_ENTRY],
      colorSet: {},
    });

    const collected: PagePostData[] = [];
    for await (const pagePost of pages) {
      if (!('kind' in pagePost)) collected.push(pagePost);
    }

    expect(collected).toHaveLength(2);
    const p1 = collected[0]!;
    const p2 = collected[1]!;

    const frameIds = (pagePost: PagePostData): string[] =>
      pagePost.postData
        .filter((item) => item.data.type === 'frame')
        .map((item) => (item.data as { id?: string }).id ?? '');
    expect(frameIds(p1)).not.toContain('e2e-span-text');
    expect(frameIds(p1)).not.toContain('e2e-span-table');

    expect(p1.crossPageSnippets).toHaveLength(2);
    expect(p2.crossPageSnippets).toHaveLength(2);
    const deltas1 = (p1.crossPageSnippets ?? []).map((s) => s.deltaXMm).sort((a, b) => a - b);
    const deltas2 = (p2.crossPageSnippets ?? []).map((s) => s.deltaXMm).sort((a, b) => a - b);
    expect(deltas1.every((d) => Math.abs(d) < 1e-6)).toBe(true);
    expect(deltas2.every((d) => Math.abs(d + 190) < 1e-6)).toBe(true);
    expect((p1.crossPageSnippets ?? []).every((s) => s.items.length > 0)).toBe(true);

    const outputDir = await makeOutputDir();
    const result = await renderPdf({
      pages: (async function* () {
        for (const pagePost of collected) yield pagePost;
      })(),
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir,
      chunkPages: 1,
    });
    const pdf = await PDFDocument.load(readFileSync(result.finalPdfPath));
    expect(pdf.getPageCount()).toBe(2);
    expect((await stat(result.finalPdfPath)).size).toBeGreaterThan(0);
  });
});

import { buildDrawUnits } from './render-pdf.js';

describe('cross-page span print — z-order merge (§12 / D-12)', () => {
  it('스니펫을 z 순서로 끼워 넣어 고-z 로컬 프레임/광고보다 아래에 그린다', () => {
    const pageItems = [
      { data: { type: 'frame', zIndex: 1 } },
      { data: { type: 'frame', zIndex: 10 } },
      { data: { type: 'frame', zIndex: 91000 } },
    ] as unknown as PrintPostData[];
    const snippet = {
      frameId: 'span', widthMm: 220, heightMm: 60, zIndex: 1,
      deltaXMm: -190, deltaYMm: 0, items: [] as PrintPostData[],
    };
    const units = buildDrawUnits(pageItems, [snippet]);
    // z 오름차순: [1(page), 1(snippet), 10, 91000] — 스니펫이 z10/광고보다 먼저(아래) 그려진다.
    expect(units.map((u) => u.z)).toEqual([1, 1, 10, 91000]);
    expect(units[1]?.snippet?.frameId).toBe('span');

    const mid = { ...snippet, zIndex: 5 };
    const units2 = buildDrawUnits(pageItems, [mid]);
    expect(units2.map((u) => u.z)).toEqual([1, 5, 10, 91000]);
    expect(units2[1]?.snippet?.frameId).toBe('span');
  });
});

describe('cross-page span print — 회전 프레임은 descriptor 없이 걸침되지 않는다 (b안)', () => {
  it('회전 프레임(descriptor 없음)은 SAT 자동 걸침 없이 단일 면 프레임으로 유지된다', async () => {
    const text = '가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허'.repeat(4);
    const mkPage = (pageNumber: number, children: unknown[]) => ({
      id: `rotp${pageNumber}`, pageNumber, width: 190, height: 260, columns: 6, gap: 3,
      paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10,
      paragraphStyle: { lineGap: 1.2 }, textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
      children,
    });
    const documentData = {
      id: 'e2e-rot', width: 190, height: 260, columns: 6, gap: 3, slotMode: 'positional', spreadPages: 2,
      paragraphStyle: { lineGap: 1.2 }, textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
      pages: [
        mkPage(1, []),
        mkPage(2, [{
          type: 'frame', id: 'rot-bleed', position: 'absolute', left: -60, top: 40, width: 120, height: 100, rotation: 20, zIndex: 1,
          children: { type: 'text-frame', id: 'rot-bleed-text', content: text },
        }]),
      ],
    } as unknown as DocumentData;

    const { pages } = await extractPostData({ documentData, fonts: [FONT_ENTRY], colorSet: {} });
    const collected: PagePostData[] = [];
    for await (const pagePost of pages) {
      if (!('kind' in pagePost)) collected.push(pagePost);
    }

    expect(collected).toHaveLength(2);
    // b안(2026-11-10): 회전 프레임도 descriptor 기반 걸침으로 단일화 — descriptor 없는
    // 회전 프레임은 SAT 자동 걸침되지 않으므로 크로스페이지 스니펫이 생성되지 않는다.
    expect(collected[0]!.crossPageSnippets).toBeUndefined();
    expect(collected[1]!.crossPageSnippets).toBeUndefined();
    // 회전 프레임은 걸침 프레임이 아니므로 소유 면의 일반 postData에 그대로 유지된다.
    const p2Frames = collected[1]!.postData.filter((i) => i.data.type === 'frame').map((i) => (i.data as { id?: string }).id);
    expect(p2Frames).toContain('rot-bleed');

    const outputDir = await makeOutputDir();
    const result = await renderPdf({
      pages: (async function* () { for (const p of collected) yield p; })(),
      fonts: [FONT_ENTRY], realImages: new Map(), outputDir, chunkPages: 1,
    });
    const pdf = await PDFDocument.load(readFileSync(result.finalPdfPath));
    expect(pdf.getPageCount()).toBe(2);
    expect((await stat(result.finalPdfPath)).size).toBeGreaterThan(0);
  });
});
