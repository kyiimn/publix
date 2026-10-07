/**
 * 패턴 미리보기를 위한 LayoutEditor 래퍼.
 *
 * ELEMENT 패턴: 저장된 FrameData를 document의 padding에 맞춰 배치하여 표시.
 * TEXTSTYLE 패턴: 표준 미리보기 document(60×120mm)에 PREVIEW_TEXT를 표시.
 *
 * @module pattern-preview
 */

import * as React from 'react';
import type { FrameData, PageData, TextStyle, ParagraphStyle } from 'layout-element/react';
import { LayoutEditor } from '@/components/editor/layout-editor';

const PREVIEW_TEXT = '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다. 용기가 곧 주며. 것이다.\n관현악이며, 방황하였으며. 날카로우나 없는 그러므로 봄바람이다. 것이다. 곧 너의 가지에 넣는 품에 튼튼하며. 타오르고 미묘한 새 불어 것이다.';

const PREVIEW_DOCUMENT_WIDTH = 60;
const PREVIEW_DOCUMENT_HEIGHT = 120;
const PREVIEW_PADDING = 2;

const STYLE_PREVIEW_DOCUMENT: PageData = {
  width: PREVIEW_DOCUMENT_WIDTH,
  height: PREVIEW_DOCUMENT_HEIGHT,
  paddingTop: PREVIEW_PADDING,
  paddingRight: PREVIEW_PADDING,
  paddingBottom: PREVIEW_PADDING,
  paddingLeft: PREVIEW_PADDING,
  columns: [PREVIEW_DOCUMENT_WIDTH - PREVIEW_PADDING * 2],
  gap: 0,
  textStyle: {},
  paragraphStyle: {},
  children: [{
    type: 'frame',
    left: 0,
    top: 0,
    width: 1,
    height: 100,
    children: {
      type: 'text-frame',
      content: PREVIEW_TEXT,
    },
  }],
};

const ELEMENT_PREVIEW_PADDING = 2;

/**
 * static 요소의 미리보기 document를 구성한다.
 *
 * 지면의 컬럼 너비, 간격, 행 높이(fontSize × lineGap), 텍스트/문단 스타일을
 * 사용하여 frame가 차지하는 영역에 딱 맞는 크기의 document를 생성한다.
 * 여백은 상하좌우 2mm.
 *
 * @param frameData - static position의 FrameData (width=컬럼 span, height=줄 수)
 * @param source  - 지면의 PageData (columns, gap, textStyle, paragraphStyle 추출)
 * @returns frame 크기에 맞춘 미리보기 PageData
 * @throws frameData.position이 static이 아닌 경우 동작하지 않음
 */
const buildStaticPreviewDocument = (frameData: FrameData, source: PageData): PageData => {
  const fontSize = source.textStyle?.fontSize ?? 4;
  const lineGap = source.paragraphStyle?.lineGap ?? 1;
  const lineHeight = fontSize * lineGap;

  const spanCount = frameData.width;
  const sourceGap = Array.isArray(source.gap) ? source.gap[0] ?? 0 : source.gap;

  let columnWidths: number[];
  let gap: number;
  if (Array.isArray(source.columns)) {
    columnWidths = source.columns;
    gap = Array.isArray(source.gap) ? (source.gap[0] ?? 0) : source.gap;
  } else {
    const editableWidth = source.width - (source.paddingLeft ?? 0) - (source.paddingRight ?? 0);
    const colCount = source.columns;
    const totalGap = sourceGap * (colCount - 1);
    const colWidth = (editableWidth - totalGap) / colCount;
    columnWidths = Array.from({ length: colCount }, () => colWidth);
    gap = sourceGap;
  }

  const usableSpan = Math.min(spanCount, columnWidths.length);
  const spanColumns = columnWidths.slice(0, usableSpan);
  const spanWidth = spanColumns.reduce((sum, w) => sum + w, 0)
    + gap * (usableSpan - 1);

  const docWidth = spanWidth + ELEMENT_PREVIEW_PADDING * 2;
  const docHeight = frameData.height * lineHeight + ELEMENT_PREVIEW_PADDING * 2;

  return {
    width: docWidth,
    height: docHeight,
    paddingTop: ELEMENT_PREVIEW_PADDING,
    paddingRight: ELEMENT_PREVIEW_PADDING,
    paddingBottom: ELEMENT_PREVIEW_PADDING,
    paddingLeft: ELEMENT_PREVIEW_PADDING,
    columns: spanColumns,
    gap: usableSpan > 1 ? gap : 0,
    textStyle: source.textStyle ?? {},
    paragraphStyle: source.paragraphStyle ?? {},
  };
};

/**
 * ELEMENT 패턴 미리보기용 document를 생성한다.
 *
 * absolute 요소: frame 너비/높이 + 4(양쪽 padding 2씩).
 * static 요소: 지면 정보에서 단 너비/간격/행높이/스타일을 추출하여 frame에 맞는 document 구성.
 *
 * @param frameData       - 미리보기할 FrameData
 * @param sourceDocument - static 요소의 경우 단/스타일 정보 출처 (absolute에서는 미사용)
 * @returns 미리보기 PageData
 */
const buildElementPreviewDocument = (
  frameData: FrameData,
  sourceDocument?: PageData | null,
): PageData => {
  if (frameData.position === 'absolute') {
    const width = frameData.width + ELEMENT_PREVIEW_PADDING * 2;
    const height = frameData.height + ELEMENT_PREVIEW_PADDING * 2;
    return {
      width,
      height,
      paddingTop: ELEMENT_PREVIEW_PADDING,
      paddingRight: ELEMENT_PREVIEW_PADDING,
      paddingBottom: ELEMENT_PREVIEW_PADDING,
      paddingLeft: ELEMENT_PREVIEW_PADDING,
      columns: [width - ELEMENT_PREVIEW_PADDING * 2],
      gap: 0,
      textStyle: {},
      paragraphStyle: {},
    };
  }
  if (sourceDocument) {
    return buildStaticPreviewDocument(frameData, sourceDocument);
  }
  return {
    width: PREVIEW_DOCUMENT_WIDTH,
    height: PREVIEW_DOCUMENT_HEIGHT,
    paddingTop: PREVIEW_PADDING,
    paddingRight: PREVIEW_PADDING,
    paddingBottom: PREVIEW_PADDING,
    paddingLeft: PREVIEW_PADDING,
    columns: [PREVIEW_DOCUMENT_WIDTH - PREVIEW_PADDING * 2],
    gap: 0,
    textStyle: {},
    paragraphStyle: {},
  };
};

const EMPTY_PREVIEW_DOCUMENT: PageData = {
  width: PREVIEW_DOCUMENT_WIDTH,
  height: PREVIEW_DOCUMENT_HEIGHT,
  paddingTop: PREVIEW_PADDING,
  paddingRight: PREVIEW_PADDING,
  paddingBottom: PREVIEW_PADDING,
  paddingLeft: PREVIEW_PADDING,
  columns: [PREVIEW_DOCUMENT_WIDTH - PREVIEW_PADDING * 2],
  gap: 0,
  textStyle: {},
  paragraphStyle: {},
  children: [],
};

type PatternPreviewProps = {
  /** ELEMENT 패턴: 저장된 FrameData */
  frameData?: FrameData | null;
  /** ELEMENT 패턴: 부모 pageData (padding/크기 참조용). 생략 시 FrameData 크기에서 추정. */
  pageData?: PageData | null;
  /** TEXTSTYLE 패턴: 텍스트 스타일 */
  textStyle?: Partial<TextStyle> | null;
  /** TEXTSTYLE 패턴: 문단 스타일 */
  paragraphStyle?: Partial<ParagraphStyle> | null;
  /** LayoutEditor의 시작 줌 모드. 기본값 'width' */
  initialZoomMode?: 'auto' | 'width' | 'custom';
  className?: string;
};

/**
 * 패턴 미리보기를 렌더링한다.
 *
 * - `frameData`가 주어지면 ELEMENT 패턴 미리보기를 표시. `pageData`가 있으면
 *   해당 document의 padding에 맞추고, 없으면 FrameData 크기에서 추정한다.
 * - `textStyle`/`paragraphStyle`가 주어지면 TEXTSTYLE 패턴 미리보기를 표시.
 * - 어떤 데이터도 없으면 빈 document를 표시한다.
 *
 * 항상 `LayoutEditor`를 마운트 상태로 유지하여 리소스 초기화 로딩이
 * 반복 표시되지 않도록 한다.
 *
 * @returns LayoutEditor가 포함된 미리보기 요소.
 */
export function PatternPreview({
  frameData,
  pageData,
  textStyle,
  paragraphStyle,
  initialZoomMode = 'width',
  className,
}: PatternPreviewProps): React.ReactElement {
  // pageData에서 미리보기에 실제로 필요한 필드만 추출하여 안정적인 키를 만든다.
  // 지면 편집 중 프레임 이동/텍스트 수정 등으로 pageData 객체 참조가 바뀌어도,
  // 문서 구조 메타데이터(columns, gap, fontSize, lineGap, padding)가 같으면
  // 미리보기가 재렌더링되지 않도록 한다.
  const documentMetaKey = React.useMemo<string>(() => {
    if (!pageData) return '';
    return JSON.stringify({
      width: pageData.width,
      columns: pageData.columns,
      gap: pageData.gap,
      paddingLeft: pageData.paddingLeft,
      paddingRight: pageData.paddingRight,
      fontSize: pageData.textStyle?.fontSize,
      lineGap: pageData.paragraphStyle?.lineGap,
      textStyle: pageData.textStyle,
      paragraphStyle: pageData.paragraphStyle,
    });
  }, [pageData]);

  const previewData = React.useMemo<PageData>(() => {
    if (frameData) {
      const baseDocument = buildElementPreviewDocument(frameData, pageData);
      const adjustedFrameData: FrameData = frameData.position === 'absolute'
        ? { ...frameData, left: baseDocument.paddingLeft ?? 0, top: baseDocument.paddingTop ?? 0 }
        : frameData;
      return { ...baseDocument, children: [adjustedFrameData] };
    }
    if (textStyle || paragraphStyle) {
      return {
        ...STYLE_PREVIEW_DOCUMENT,
        textStyle: textStyle ?? {},
        paragraphStyle: paragraphStyle ?? {},
        children: [{
          type: 'frame',
          left: 0,
          top: 0,
          width: 1,
          height: 100,
          children: {
            type: 'text-frame',
            content: PREVIEW_TEXT,
            textStyle: textStyle ?? {},
            paragraphStyle: paragraphStyle ?? {},
          },
        }],
      };
    }
    return EMPTY_PREVIEW_DOCUMENT;
    // pageData 대신 documentMetaKey를 의존성으로 사용하여
    // 불필요한 재렌더링을 방지한다.
  }, [frameData, documentMetaKey, textStyle, paragraphStyle]);

  return (
    <LayoutEditor
      initialPageData={previewData}
      role="viewer"
      className={className}
      initialZoomMode={initialZoomMode}
    />
  );
}