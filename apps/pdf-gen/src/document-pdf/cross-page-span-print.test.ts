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
import type { PagePostData } from './extract-post-data.js';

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
      postData: [],
      crossPageSnippets: [{
        frameId: 'snippet-frame',
        widthMm: 220,
        heightMm: 60,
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
