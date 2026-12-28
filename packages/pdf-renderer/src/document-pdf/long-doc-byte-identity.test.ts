/**
 * 긴 문서 기능의 기존 문서 인쇄 출력 byte-identity 고정 (플랜 §6.4).
 *
 * 4대 기능(각주/미주·목차·색인·상호 참조)을 전혀 사용하지 않는 CTS 스타일
 * 기존 문서 fixture에 대해:
 *   1. 장문 데이터 패스(normalizeDocumentData → pruneOrphanedLongDocEntries →
 *      syncEndnoteStories → updateAllCrossReferences)가 extractPostData 결과를
 *      1바이트도 바꾸지 않음,
 *   2. 패스 적용 전후 어느 쪽이든 SHA-256이 사전 구현 기준 코드와 동일함,
 *   3. 출력에 장문 전용 키(footnoteRules/linkAnnotations/outlines)가 전혀
 *      나타나지 않음
 * 은(는) 한 번도 어기지 않아야 한다.
 *
 * 골든 해시의 기원: layout-element의 의도된 글리프/PDF 회귀 수정(`e860f4ef`)이
 * 반영된 현재 엔진에서 추출한 결과(89,306 문자)를 기준으로 고정한다. 이 테스트의
 * fixture는 장문 기능을 사용하지 않으므로, 이후 변경으로 길이 또는 해시가 달라지면
 * 기존 문서 출력이 바뀐 것이다. 정당한 렌더링 변경일 때만 골든을 명시적으로 갱신한다.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BorderFace, TableData } from 'layout-element';
import {
  normalizeDocumentData,
  pruneOrphanedLongDocEntries,
  syncEndnoteStories,
  updateAllCrossReferences,
  type DocumentData,
} from 'layout-element/engine';
import { extractPostData, type PagePostData } from './extract-post-data.js';
import type { FontEntry } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_TTF_PATH = resolve(__dirname, '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf');
const FONT_FAMILY = 'Myoungjo';
const FONT_ENTRY: FontEntry = { family: FONT_FAMILY, base64Data: readFileSync(FONT_TTF_PATH).toString('base64') };
const COLOR_SET = { black: { c: 0, m: 0, y: 0, k: 255 } };

const ONE_PIXEL_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * 현재 파이프라인이 기존 문서에 산출하는 인쇄 데이터의 불변 SHA-256 (전 위 참조).
 *
 * Phase 2 색상 엔진이 기존 CMYK 문서에도 `colorSpec`/`backgroundColorSpec`/
 * `outlineColorSpec` 등 출력용 해석 사양을 정당하게 방출하도록 확장되어
 * 골든을 갱신했다(89,306 → 140,807 chars; Phase 3는 `extractPostData` 출력을
 * 변경하지 않는다).
 */
const GOLDEN_SHA256 = '477216769823091934169f0dea2470eda3343d156ab7025731b6e66ab78f171a';

const pageBase = {
  width: 210,
  height: 297,
  columns: 4,
  gap: 4,
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontSize: 4, fontFamily: FONT_FAMILY, color: 'black' },
};

const solidFace = (width = 0.3): BorderFace => ({ width, color: 'black', style: 'solid' });

const makeTextCell = (id: string, content: string) => ({
  type: 'td' as const,
  id: `td-${id}`,
  children: [
    {
      type: 'frame' as const,
      id: `cf-${id}`,
      position: 'static' as const,
      left: 0,
      top: 0,
      width: 1,
      height: 1,
      children: {
        type: 'text-frame' as const,
        id: `tf-${id}`,
        content,
        column: 1,
        gap: 0,
      },
    },
  ],
});

const legacyTable: TableData = {
  type: 'table',
  id: 'tbl-legacy',
  colWidths: [40, 40],
  headerRowCount: 1,
  borders: {
    h: Array.from({ length: 3 }, () => [solidFace(), solidFace()]),
    v: Array.from({ length: 2 }, () => [solidFace(), solidFace(), solidFace()]),
  },
  children: [
    { type: 'tr', id: 'tr-hdr', height: 8, children: [makeTextCell('h1', '표 헤더'), makeTextCell('h2', '값')] },
    { type: 'tr', id: 'tr-r1', height: 8, children: [makeTextCell('r1a', '행 1 셀 본문'), makeTextCell('r1b', 'A')] },
  ],
};

/**
 * 4대 장문 기능 필드(footnotes/endnotes/toc/index/xref/textAnchors 등)가
 * 하나도 없는 기존 CTS 문서. 목록 번호 문단은 WU-0.1 number-formatting
 * 추출 리팩터가, 스레드 본문과 겹치는 이미지는 오버랩 회피(print bytes)가,
 * 표 프레임은 표 인쇄 경로가 기존 문서 출력을 바꾸지 않았음을 확인하기 위해 포함된다.
 */
const makeCtsLegacyDoc = (): DocumentData => ({
  id: 'cts-legacy-doc',
  ...pageBase,
  spreadPages: 1,
  stories: [
    {
      id: 'story-body',
      textFrameIds: ['tf-body-a', 'tf-body-b'],
      content:
        '제1장 서론\n이 지면은 신문 편집 시스템의 기존 문서 형식을 따른다. 본문은 네 단으로 조판되며 각 단의 폭은 동일하다.\n첫 번째 리스트 항목이다. 항목 텍스트는 마커 뒤에 이어진다.\n두 번째 리스트 항목이다. 계층 리스트 번호는 문서 전체에서 순환한다.\n이 문단은 두 번째 프레임으로 흘러간다.',
      paragraphs: [
        { paragraphStyle: { listStyle: { type: 'decimal', level: 0, hierarchical: true } } },
        {},
        { paragraphStyle: { listStyle: { type: 'decimal', level: 0, hierarchical: true } } },
        { paragraphStyle: { listStyle: { type: 'decimal', level: 0, hierarchical: true } } },
        {},
      ],
    },
  ],
  pages: [
    {
      ...pageBase,
      id: 'page-1',
      pageNumber: 1,
      children: [
        {
          type: 'frame',
          id: 'f-title',
          position: 'absolute',
          left: 14,
          top: 10,
          width: 182,
          height: 18,
          children: {
            type: 'text-frame',
            id: 'tf-title',
            content: '가나다라 기존 문서 바이트 동일성 검증 지면',
            textStyle: { fontSize: 7.5, fontFamily: FONT_FAMILY, fontWeight: 700 },
          },
        },
        {
          type: 'frame',
          id: 'f-body-a',
          position: 'absolute',
          left: 14,
          top: 36,
          width: 182,
          height: 150,
          children: {
            type: 'text-frame',
            id: 'tf-body-a',
            content: '',
            column: [43.25, 43.25, 43.25, 43.25],
            gap: [3, 3, 3],
          },
        },
      ],
    },
    {
      ...pageBase,
      id: 'page-2',
      pageNumber: 2,
      children: [
        {
          type: 'frame',
          id: 'f-body-b',
          position: 'absolute',
          left: 14,
          top: 36,
          width: 182,
          height: 150,
          children: {
            type: 'text-frame',
            id: 'tf-body-b',
            content: '',
            column: [43.25, 43.25, 43.25, 43.25],
            gap: [3, 3, 3],
          },
        },
        {
          type: 'frame',
          id: 'f-img',
          position: 'absolute',
          left: 150,
          top: 40,
          width: 30,
          height: 30,
          zIndex: 1,
          children: {
            id: 'img-legacy',
            type: 'image',
            url: ONE_PIXEL_PNG_DATA_URI,
            dpi: 300,
            x: 0,
            y: 0,
            width: 30,
            height: 30,
            objectFit: 'none',
          },
        },
        {
          type: 'frame',
          id: 'f-table',
          position: 'absolute',
          left: 60,
          top: 200,
          width: 80,
          height: 16,
          children: legacyTable,
        },
      ],
    },
  ],
});

const extractJson = async (doc: DocumentData): Promise<string> => {
  const post = await extractPostData({ documentData: doc, fonts: [FONT_ENTRY], colorSet: COLOR_SET });
  const pageJson: string[] = [];
  for await (const page of post.pages) {
    pageJson.push(JSON.stringify(page));
  }
  return JSON.stringify(pageJson);
};

const applyLongDocPasses = (doc: DocumentData): DocumentData =>
  updateAllCrossReferences(syncEndnoteStories(pruneOrphanedLongDocEntries(normalizeDocumentData(doc))));

describe('legacy CTS document print byte-identity — long document features (§6.4)', () => {
  it('long-document data passes leave extractPostData output byte-identical', async () => {
    const pristine = await extractJson(makeCtsLegacyDoc());
    const passed = await extractJson(applyLongDocPasses(makeCtsLegacyDoc()));

    expect(pristine).toBe(passed);
  });

  it('matches the current-engine golden SHA-256 (140,807 chars of page JSON)', async () => {
    const json = await extractJson(makeCtsLegacyDoc());

    expect(json.length).toBe(140807);
    expect(createHash('sha256').update(json).digest('hex')).toBe(GOLDEN_SHA256);
  });

  it('emits no long-document keys anywhere in the legacy output', async () => {
    const post = await extractPostData({
      documentData: applyLongDocPasses(makeCtsLegacyDoc()),
      fonts: [FONT_ENTRY],
      colorSet: COLOR_SET,
    });

    expect(post.linkAnnotations).toBeUndefined();
    expect(post.outlines).toBeUndefined();

    let pageCount = 0;
    for await (const page of post.pages) {
      expect('kind' in page).toBe(false);
      const pageData = page as PagePostData;
      pageCount++;
      expect(Object.hasOwn(pageData, 'crossPageSnippets')).toBe(false);
      for (const item of pageData.postData) {
        expect(Object.hasOwn(item, 'footnoteRules')).toBe(false);
        expect(Object.hasOwn(item, 'columnRules')).toBe(false);
      }
    }
    expect(pageCount).toBe(2);
  });
});
