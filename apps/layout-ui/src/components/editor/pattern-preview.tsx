/**
 * 패턴 미리보기를 위한 LayoutEditor 래퍼.
 *
 * ELEMENT 패턴: 저장된 BoxData를 document의 padding에 맞춰 배치하여 표시.
 * TEXTSTYLE 패턴: 표준 미리보기 document(60×120mm)에 PREVIEW_TEXT를 표시.
 *
 * @module pattern-preview
 */

import * as React from 'react';
import type { BoxData, DocumentData, TextStyle, ParagraphStyle } from 'layout-element/react';
import { LayoutEditor } from '@/components/editor/layout-editor';

const PREVIEW_TEXT = '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다. 용기가 곧 주며. 것이다.\n관현악이며, 방황하였으며. 날카로우나 없는 그러므로 봄바람이다. 것이다. 곧 너의 가지에 넣는 품에 튼튼하며. 타오르고 미묘한 새 불어 것이다.';

const PREVIEW_DOCUMENT_WIDTH = 60;
const PREVIEW_DOCUMENT_HEIGHT = 120;
const PREVIEW_PADDING = 2;

const STYLE_PREVIEW_DOCUMENT: DocumentData = {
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
    type: 'box',
    left: 0,
    top: 0,
    width: 1,
    height: 100,
    children: {
      type: 'paragraph',
      content: PREVIEW_TEXT,
    },
  }],
};

const ELEMENT_PREVIEW_PADDING = 2;

/**
 * static 요소의 미리보기 document를 구성한다.
 *
 * 지면의 컬럼 너비, 간격, 행 높이(fontSize × lineGap), 텍스트/문단 스타일을
 * 사용하여 box가 차지하는 영역에 딱 맞는 크기의 document를 생성한다.
 * 여백은 상하좌우 2mm.
 *
 * @param boxData - static position의 BoxData (width=컬럼 span, height=줄 수)
 * @param source  - 지면의 DocumentData (columns, gap, textStyle, paragraphStyle 추출)
 * @returns box 크기에 맞춘 미리보기 DocumentData
 * @throws boxData.position이 static이 아닌 경우 동작하지 않음
 */
const buildStaticPreviewDocument = (boxData: BoxData, source: DocumentData): DocumentData => {
  const fontSize = source.textStyle?.fontSize ?? 4;
  const lineGap = source.paragraphStyle?.lineGap ?? 1;
  const lineHeight = fontSize * lineGap;

  const spanCount = boxData.width;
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
  const docHeight = boxData.height * lineHeight + ELEMENT_PREVIEW_PADDING * 2;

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
 * absolute 요소: box 너비/높이 + 4(양쪽 padding 2씩).
 * static 요소: 지면 정보에서 단 너비/간격/행높이/스타일을 추출하여 box에 맞는 document 구성.
 *
 * @param boxData       - 미리보기할 BoxData
 * @param sourceDocument - static 요소의 경우 단/스타일 정보 출처 (absolute에서는 미사용)
 * @returns 미리보기 DocumentData
 */
const buildElementPreviewDocument = (
  boxData: BoxData,
  sourceDocument?: DocumentData | null,
): DocumentData => {
  if (boxData.position === 'absolute') {
    const width = boxData.width + ELEMENT_PREVIEW_PADDING * 2;
    const height = boxData.height + ELEMENT_PREVIEW_PADDING * 2;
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
    return buildStaticPreviewDocument(boxData, sourceDocument);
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

const EMPTY_PREVIEW_DOCUMENT: DocumentData = {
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
  /** ELEMENT 패턴: 저장된 BoxData */
  boxData?: BoxData | null;
  /** ELEMENT 패턴: 부모 documentData (padding/크기 참조용). 생략 시 BoxData 크기에서 추정. */
  documentData?: DocumentData | null;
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
 * - `boxData`가 주어지면 ELEMENT 패턴 미리보기를 표시. `documentData`가 있으면
 *   해당 document의 padding에 맞추고, 없으면 BoxData 크기에서 추정한다.
 * - `textStyle`/`paragraphStyle`가 주어지면 TEXTSTYLE 패턴 미리보기를 표시.
 * - 어떤 데이터도 없으면 빈 document를 표시한다.
 *
 * 항상 `LayoutEditor`를 마운트 상태로 유지하여 리소스 초기화 로딩이
 * 반복 표시되지 않도록 한다.
 *
 * @returns LayoutEditor가 포함된 미리보기 요소.
 */
export function PatternPreview({
  boxData,
  documentData,
  textStyle,
  paragraphStyle,
  initialZoomMode = 'width',
  className,
}: PatternPreviewProps): React.ReactElement {
  // documentData에서 미리보기에 실제로 필요한 필드만 추출하여 안정적인 키를 만든다.
  // 지면 편집 중 박스 이동/텍스트 수정 등으로 documentData 객체 참조가 바뀌어도,
  // 문서 구조 메타데이터(columns, gap, fontSize, lineGap, padding)가 같으면
  // 미리보기가 재렌더링되지 않도록 한다.
  const documentMetaKey = React.useMemo<string>(() => {
    if (!documentData) return '';
    return JSON.stringify({
      width: documentData.width,
      columns: documentData.columns,
      gap: documentData.gap,
      paddingLeft: documentData.paddingLeft,
      paddingRight: documentData.paddingRight,
      fontSize: documentData.textStyle?.fontSize,
      lineGap: documentData.paragraphStyle?.lineGap,
      textStyle: documentData.textStyle,
      paragraphStyle: documentData.paragraphStyle,
    });
  }, [documentData]);

  const previewData = React.useMemo<DocumentData>(() => {
    if (boxData) {
      const baseDocument = buildElementPreviewDocument(boxData, documentData);
      const adjustedBoxData: BoxData = boxData.position === 'absolute'
        ? { ...boxData, left: baseDocument.paddingLeft ?? 0, top: baseDocument.paddingTop ?? 0 }
        : boxData;
      return { ...baseDocument, children: [adjustedBoxData] };
    }
    if (textStyle || paragraphStyle) {
      return {
        ...STYLE_PREVIEW_DOCUMENT,
        textStyle: textStyle ?? {},
        paragraphStyle: paragraphStyle ?? {},
        children: [{
          type: 'box',
          left: 0,
          top: 0,
          width: 1,
          height: 100,
          children: {
            type: 'paragraph',
            content: PREVIEW_TEXT,
            textStyle: textStyle ?? {},
            paragraphStyle: paragraphStyle ?? {},
          },
        }],
      };
    }
    return EMPTY_PREVIEW_DOCUMENT;
    // documentData 대신 documentMetaKey를 의존성으로 사용하여
    // 불필요한 재렌더링을 방지한다.
  }, [boxData, documentMetaKey, textStyle, paragraphStyle]);

  return (
    <LayoutEditor
      initialDocumentData={previewData}
      role="viewer"
      className={className}
      initialZoomMode={initialZoomMode}
    />
  );
}