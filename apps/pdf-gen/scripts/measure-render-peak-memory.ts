import { readFileSync } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DocumentData } from 'layout-element/engine';
import { extractPostData } from '../src/document-pdf/extract-post-data.js';
import { renderPdf } from '../src/document-pdf/render-pdf.js';
import type { FontEntry } from '../src/document-pdf/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * 렌더링 파이프라인의 피크 메모리(RSS/heap)를 합성 다중 면 문서로 실측한다.
 *
 * 사용법:
 *   pnpm vite-node scripts/measure-render-peak-memory.ts [pageCount] [chunkPages]
 *   - pageCount: 합성 문서 면 수 (기본 120)
 *   - chunkPages: 청크 렌더링 실행의 청크 크기 (기본 20)
 *
 * 측정 항목 (각 실행별):
 *   - 피크 RSS / 피크 heapUsed (50ms 샘플링)
 *   - 최종 PDF 파일 크기 — 단일 청크 대비 gs 병합 산출물의 폰트 통합 여부 확인
 *
 * 주의: 합성 문서는 텍스트 전용이므로 이미지 수백 장 분량의 이득(청크별 이미지
 * 바운딩)은 반영되지 않는다 — 여기서는 pdf-lib 문서 그래프 피크 상한을 검증한다.
 *
 * @example
 * ```bash
 * pnpm vite-node scripts/measure-render-peak-memory.ts 120 20
 * ```
 *
 * @file scripts/measure-render-peak-memory.ts
 */

const TEMP_BASE = '/tmp/opencode';
const FONT_FAMILY = 'Myoungjo';
const PAGE_WIDTH_MM = 257;
const PAGE_HEIGHT_MM = 370;
const FRAME_WIDTH_MM = 237;
const FRAME_HEIGHT_MM = 50;
const ARTICLE_TEXT = '가나다라마바사아자차카타파하'.repeat(12);

const FONT_TTF_PATH = resolve(__dirname, '../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf');

const FONT_ENTRY: FontEntry = {
  family: FONT_FAMILY,
  base64Data: readFileSync(FONT_TTF_PATH).toString('base64'),
};

/**
 * 바이트를 MB 문자열로 환산한다.
 *
 * @param bytes - 바이트 수
 * @returns 소수 1자리 MB 문자열
 */
const mbOf = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)}MB`;

/**
 * 합성 다중 면 문서를 만든다 — 면마다 고유 접미사를 가진 텍스트 프레임 2개.
 *
 * @param pageCount - 면 수
 * @returns 합성 DocumentData
 */
const buildSyntheticDocument = (pageCount: number): DocumentData => ({
  width: PAGE_WIDTH_MM,
  height: PAGE_HEIGHT_MM,
  columns: 6,
  gap: 3,
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
  pages: Array.from({ length: pageCount }, (_, pageIndex) => ({
    width: PAGE_WIDTH_MM,
    height: PAGE_HEIGHT_MM,
    columns: 6,
    gap: 3,
    paragraphStyle: { lineGap: 1.2 },
    textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
    children: [0, 1].map((frameIndex) => ({
      type: 'frame' as const,
      id: `frame-${pageIndex}-${frameIndex}`,
      position: 'absolute' as const,
      left: 10,
      top: 10 + frameIndex * 60,
      width: FRAME_WIDTH_MM,
      height: FRAME_HEIGHT_MM,
      zIndex: 1,
      children: {
        id: `para-${pageIndex}-${frameIndex}`,
        type: 'text-frame' as const,
        content: ARTICLE_TEXT + String(pageIndex + 1).repeat(10) + String(frameIndex),
        column: 2,
        gap: 3,
        paragraphStyle: {},
        textStyle: {},
      },
    })),
  })),
});

type Sampler = {
  stop: () => { maxRss: number; maxHeap: number };
};

/**
 * 50ms 간격으로 RSS/heapUsed를 샘플링해 피크를 추적한다.
 *
 * @returns 샘플러 (stop 호출 시 최종 피크 반환)
 */
const startPeakSampler = (): Sampler => {
  let maxRss = process.memoryUsage().rss;
  let maxHeap = process.memoryUsage().heapUsed;
  const timer = setInterval(() => {
    const { rss, heapUsed } = process.memoryUsage();
    maxRss = Math.max(maxRss, rss);
    maxHeap = Math.max(maxHeap, heapUsed);
  }, 50);
  return {
    stop: () => {
      clearInterval(timer);
      return { maxRss, maxHeap };
    },
  };
};

/**
 * 한 실행(추출 → 렌더)의 피크 메모리와 산출물 크기를 측정·출력한다.
 *
 * @param label - 실행 라벨 (출력용)
 * @param doc - 렌더링할 문서
 * @param pageCount - 면 수
 * @param chunkPages - 청크 크기
 * @returns 없음
 * @throws 추출·렌더 실패 시 그대로 전파된다
 */
const runOnce = async (label: string, doc: DocumentData, pageCount: number, chunkPages: number): Promise<void> => {
  const outputDir = await mkdtemp(join(TEMP_BASE, 'bench-'));
  const startedAt = Date.now();

  // 단계별 분리 측정 — 추출 단계(전 면 엔진 구축·스레드 패스)와 렌더 단계
  // (스트림 소비·pdf-lib·gs 병합)의 피크가 섞이지 않게 한다.
  const extractSampler = startPeakSampler();
  const { pages } = await extractPostData({ documentData: doc, fonts: [FONT_ENTRY], colorSet: {} });
  const extractPeak = extractSampler.stop();

  const renderSampler = startPeakSampler();
  const result = await renderPdf({
    pages,
    fonts: [FONT_ENTRY],
    realImages: new Map(),
    outputDir,
    chunkPages,
  });
  const renderPeak = renderSampler.stop();

  const { size } = await stat(result.finalPdfPath);
  const elapsedS = ((Date.now() - startedAt) / 1000).toFixed(1);

  console.log(
    `[${label}] pages=${pageCount} chunkPages=${chunkPages}`
    + ` extractPeak(heap)=${mbOf(extractPeak.maxHeap)}`
    + ` renderPeak(heap)=${mbOf(renderPeak.maxHeap)} renderPeak(rss)=${mbOf(renderPeak.maxRss)}`
    + ` finalPdf=${mbOf(size)} elapsed=${elapsedS}s`,
  );

  await rm(outputDir, { recursive: true, force: true });
};

const main = async (): Promise<void> => {
  const pageCount = Number.parseInt(process.argv[2] ?? '120', 10);
  const chunkPages = Number.parseInt(process.argv[3] ?? '20', 10);
  if (!Number.isFinite(pageCount) || pageCount <= 0 || !Number.isFinite(chunkPages) || chunkPages <= 0) {
    throw new Error('Usage: vite-node scripts/measure-render-peak-memory.ts [pageCount] [chunkPages]');
  }

  const baseRss = process.memoryUsage().rss;
  console.log(`synthetic document: ${pageCount} pages (2 text frames each), base rss=${mbOf(baseRss)}`);

  // 두 변형을 한 프로세스에서 연속 실행하면 선행 실행의 미회수 가비지가
  // 후행 실행의 피크를 오염시킨다 — 정확한 비교는 MEASURE_VARIANT로
  // 변형을 골라 프로세스를 분리해 실행한다.
  const variant = process.env.MEASURE_VARIANT ?? 'both';
  if (variant === 'single' || variant === 'both') {
    await runOnce('single-chunk', buildSyntheticDocument(pageCount), pageCount, pageCount);
  }
  if (variant === 'chunked' || variant === 'both') {
    await runOnce('chunked      ', buildSyntheticDocument(pageCount), pageCount, chunkPages);
  }
};

await main();