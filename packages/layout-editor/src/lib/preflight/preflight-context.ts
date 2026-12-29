import { createDefaultSystemSwatches } from '@publix/core';
import {
  ColorRegistryEngineImpl,
  DEFAULT_FONT_STYLE,
  DocumentEngine,
  FontLoader,
  FontLoaderEngineImpl,
  PageEngine,
  TableEngine,
  TextFrameEngine,
  buildRowGutters,
  buildRowTable,
  firstNonEmpty,
  isTranslationOnly,
  normalizeDocumentData,
  resolveCrossPage,
  resolveEffectiveBleed,
  resolvePageEffectiveNumbers,
  resolvePageEffectiveSections,
  rotatedAabb,
  rowPagesOf,
  type AbsRect,
  type CMYKColorSet,
  type DocumentData,
  type FrameEngine,
  type NamedStyleDefinition,
  type PageData,
  type RowGutters,
  type RowPageEntry,
  type RowTableDocMeta,
  type StoryData,
} from 'layout-element/react';
import {
  deriveContentType,
  extractTextPreview,
} from '../../components/pane/frame-tree-model';
import {
  getPreflightProfile,
  resolvePreflightThresholds,
} from './preflight-profiles';
import type {
  CharacterBoxMm,
  PreflightEvaluationContext,
  PreflightFrameEntry,
  PreflightPageEntry,
  RunPreflightOptions,
} from './preflight-types';

/**
 * 라이브 에디터 엔진이 사용 가능하면 그대로 반환하고,
 * 없거나 페이지 수 불일치·dirty 상태이면 DOM 없이 독립 DocumentEngine을 구축한다.
 *
 * @param normalizedDoc - 정규화된 문서 데이터
 * @param colors - 병합된 CMYK 색상 세트
 * @param options - 실행 옵션
 * @returns 레이아웃 완료된 DocumentEngine
 */
const resolveDocumentEngine = (
  normalizedDoc: DocumentData,
  colors: CMYKColorSet,
  options?: RunPreflightOptions,
): DocumentEngine => {
  const pages = normalizedDoc.pages ?? [];
  const live = options?.liveDocumentEngine;
  if (
    live &&
    !live.dirty &&
    live.pageEngines.length === pages.length
  ) {
    return live;
  }

  const fontLoader = FontLoaderEngineImpl.create();
  const colorRegistry = ColorRegistryEngineImpl.create();
  if (Object.keys(colors).length > 0) {
    colorRegistry.init(colors);
  }

  const docEngine = DocumentEngine.create(normalizedDoc, fontLoader, colorRegistry);
  docEngine.crossPageSpan = true;
  docEngine.viewGutterEnabled = true;

  const docDefaults = {
    ...(normalizedDoc.paragraphStyle !== undefined && {
      paragraphStyle: normalizedDoc.paragraphStyle,
    }),
    ...(normalizedDoc.textStyle !== undefined && {
      textStyle: normalizedDoc.textStyle,
    }),
    ...(normalizedDoc.styles !== undefined && {
      styles: normalizedDoc.styles,
    }),
  };

  const pageEngines = pages.map((page) => {
    const pageEngine = PageEngine.create(page, fontLoader, colorRegistry);
    pageEngine.docDefaults = docDefaults;
    pageEngine.childrenData = page.children ?? [];
    pageEngine.layout(page.children ?? []);
    return pageEngine;
  });

  docEngine.adoptPageEngines(pageEngines);
  docEngine.layout();
  return docEngine;
};

/**
 * 등록된 폰트 패밀리 집합을 구축한다.
 *
 * 호출자가 `options.registeredFontFamilies`를 명시 전달하면 이를 사용하고,
 * 미전달 시 브라우저 `FontLoader` 싱글턴이 준비되어 있으면 등록된 `fontFaces`에서 추출한다.
 *
 * @param options - 프리플라이트 실행 옵션
 * @returns 폰트 패밀리명 집합
 */
const resolveRegisteredFontFamilies = (
  options?: RunPreflightOptions,
): ReadonlySet<string> => {
  if (options?.registeredFontFamilies !== undefined) {
    const set = new Set<string>();
    for (const family of options.registeredFontFamilies) {
      const trimmed = family.trim();
      if (trimmed.length > 0) set.add(trimmed);
    }
    return set;
  }

  const loader = FontLoader.getInstance();
  if (loader.ready) {
    const set = new Set<string>();
    for (const face of loader.fontFaces) {
      if (face.family) {
        set.add(face.family.replace(/^["']|["']$/g, ''));
      }
    }
    return set;
  }

  return new Set<string>();
};

/**
 * 페이지 내 프레임 엔진 트리를 재귀 순회하여 `PreflightFrameEntry` 목록을 수집한다.
 *
 * 일반 자식 프레임, 중첩 그룹 자식 프레임, 표(`TableEngine`) 셀 내부 프레임,
 * 마스터 투영 프레임(`masterProjectedEngines`)을 모두 포함한다.
 *
 * @param pageEntry - 소속 페이지 엔트리
 * @param pagesData - 전체 페이지 데이터 배열
 * @param docMeta - 행 테이블 문서 메타데이터
 * @param out - 결과를 누적할 배열
 */
const collectPageFrames = (
  pageEntry: PreflightPageEntry,
  pagesData: readonly PageData[],
  docMeta: RowTableDocMeta,
  out: PreflightFrameEntry[],
): void => {
  const walkFrame = (
    frameEngine: FrameEngine,
    parentVisible: boolean,
    isTopLevelOnPage: boolean,
    selectableFrameId: string,
    isMasterProjected: boolean,
    tableContext?: PreflightFrameEntry['tableContext'],
  ): void => {
    const frameData = frameEngine.data;
    const ownId = frameData.id ?? '';
    const nextSelectableId = isTopLevelOnPage ? ownId : (ownId || selectableFrameId);
    const effectivelyVisible = parentVisible && frameEngine.visible !== false && frameData.visible !== false;

    const crossPageResolution =
      isTopLevelOnPage && frameData.crossPage
        ? resolveCrossPage(
            docMeta,
            pagesData,
            pageEntry.pageIndex,
            frameData,
            true,
            pageEntry.rowGutters ?? undefined,
          )
        : null;

    out.push({
      pageIndex: pageEntry.pageIndex,
      pageId: pageEntry.pageId,
      pageNumber: pageEntry.pageNumber,
      pageData: pageEntry.pageData,
      pageEngine: pageEntry.pageEngine,
      frameData,
      frameEngine,
      isTopLevelOnPage,
      selectableFrameId: tableContext ? tableContext.tableFrameId : nextSelectableId,
      ...(tableContext !== undefined && { tableContext }),
      effectivelyVisible,
      isMasterProjected,
      crossPageResolution,
    });

    for (const childFrame of frameEngine.childFrameEngines) {
      walkFrame(
        childFrame,
        effectivelyVisible,
        false,
        tableContext ? tableContext.tableFrameId : (ownId || selectableFrameId),
        isMasterProjected,
        tableContext,
      );
    }

    const content = frameEngine.contentElement;
    if (content instanceof TableEngine) {
      const tableFrameId = ownId || selectableFrameId;
      for (const cellEngine of content.cellEngines) {
        const cellFrameEngine = cellEngine.frameEngine;
        if (!cellFrameEngine) continue;
        walkFrame(
          cellFrameEngine,
          effectivelyVisible,
          false,
          tableFrameId,
          isMasterProjected,
          {
            tableFrameId,
            tableEngine: content,
            cellEngine,
            cellLabel: cellEngine.cellLabel,
          },
        );
      }
    }
  };

  for (const frameEngine of pageEntry.pageEngine.childFrameEngines) {
    walkFrame(
      frameEngine,
      true,
      true,
      frameEngine.data.id ?? '',
      frameEngine.isMasterProjected,
    );
  }

  for (const masterFrameEngine of pageEntry.pageEngine.masterProjectedEngines) {
    // childFrameEngines에 이미 포함된 투영 프레임이면 중복 순회 방지
    if (pageEntry.pageEngine.childFrameEngines.includes(masterFrameEngine)) {
      continue;
    }
    walkFrame(
      masterFrameEngine,
      true,
      true,
      masterFrameEngine.data.id ?? '',
      true,
    );
  }
};

/**
 * 프리플라이트 평가 컨텍스트를 구축한다.
 *
 * @param documentData - 검사할 문서 데이터
 * @param options - 프리플라이트 실행 옵션
 * @returns 불변 프리플라이트 평가 컨텍스트
 */
export const buildPreflightContext = (
  documentData: DocumentData,
  options?: RunPreflightOptions,
): PreflightEvaluationContext => {
  const normalizedDoc = normalizeDocumentData(documentData);
  const profile = getPreflightProfile(options?.profileId);
  const thresholds = resolvePreflightThresholds(profile, options?.thresholds);

  const registeredColors: CMYKColorSet = {
    ...createDefaultSystemSwatches(),
    ...(normalizedDoc.colors ?? {}),
    ...(options?.registeredColors ?? {}),
  };
  const registeredFontFamilies = resolveRegisteredFontFamilies(options);
  const failedImageUrls = new Set<string>(options?.failedImageUrls ?? []);

  const documentEngine = resolveDocumentEngine(normalizedDoc, registeredColors, options);
  const pageEngines = documentEngine.pageEngines;
  const pagesData = pageEngines.map((pe) => pe.data);

  const effectiveNumbers = resolvePageEffectiveNumbers(
    pagesData.map((p, index) => ({
      id: p.id ?? String(index),
      ...(p.pageNumber !== undefined && { pageNumber: p.pageNumber }),
    })),
  );
  const effectiveSections = resolvePageEffectiveSections(
    pagesData.map((p, index) => ({
      id: p.id ?? String(index),
      ...(p.sectionName !== undefined && { sectionName: p.sectionName }),
    })),
  );

  const docMeta: RowTableDocMeta = {
    width: normalizedDoc.width,
    height: normalizedDoc.height,
    spread: normalizedDoc.spreadPages ?? 1,
    ...(normalizedDoc.slotMode !== undefined && { slotMode: normalizedDoc.slotMode }),
    paragraphStyle: normalizedDoc.paragraphStyle ?? {},
    textStyle: normalizedDoc.textStyle ?? {},
  };

  const rowTable = buildRowTable(docMeta, pagesData);
  const entryByPageIndex = new Map<number, RowPageEntry>();
  for (const entry of rowTable.values()) {
    entryByPageIndex.set(entry.pageIndex, entry);
  }

  const pages: PreflightPageEntry[] = [];
  const frames: PreflightFrameEntry[] = [];

  for (let pageIndex = 0; pageIndex < pageEngines.length; pageIndex++) {
    const pageEngine = pageEngines[pageIndex];
    const pageData = pagesData[pageIndex];
    if (!pageEngine || !pageData) continue;

    const pageId = pageData.id ?? `page-${pageIndex + 1}`;
    const pageNumber = effectiveNumbers[pageIndex] ?? pageIndex + 1;
    const sectionName = effectiveSections[pageIndex] ?? '';
    const rowEntry = entryByPageIndex.get(pageIndex) ?? rowTable.get(pageNumber) ?? null;
    const rowPeers = rowEntry ? rowPagesOf(rowTable, rowEntry.pageNumber) : [];
    const rowGutters: RowGutters | null =
      documentEngine.viewGutterEnabled && rowPeers.length > 0
        ? buildRowGutters(rowPeers, normalizedDoc.outputMode)
        : null;

    const innerEdges: ('left' | 'right')[] = [];
    if (rowEntry && rowPeers.length > 1) {
      const idxInRow = rowPeers.findIndex((peer) => peer.pageNumber === rowEntry.pageNumber);
      if (idxInRow > 0) {
        const prevPeer = rowPeers[idxInRow - 1];
        if (prevPeer && rowEntry.pos - prevPeer.pos === 1) {
          innerEdges.push('left');
        }
      }
      if (idxInRow >= 0 && idxInRow < rowPeers.length - 1) {
        const nextPeer = rowPeers[idxInRow + 1];
        if (nextPeer && nextPeer.pos - rowEntry.pos === 1) {
          innerEdges.push('right');
        }
      }
    }

    const effectiveBleed = resolveEffectiveBleed(pageData, {
      spreadsMode: normalizedDoc.outputMode === 'spreads',
      innerEdges,
    });

    const pageEntry: PreflightPageEntry = {
      pageIndex,
      pageId,
      pageNumber,
      sectionName,
      pageData,
      pageEngine,
      rowEntry,
      rowPeers,
      rowGutters,
      innerEdges,
      effectiveBleed,
    };

    pages.push(pageEntry);
    collectPageFrames(pageEntry, pagesData, docMeta, frames);
  }

  const stylesByName = new Map<string, NamedStyleDefinition>();
  for (const style of normalizedDoc.styles ?? []) {
    stylesByName.set(style.name, style);
  }
  const storyByTextFrameId = new Map<string, StoryData>();
  for (const story of normalizedDoc.stories ?? []) {
    for (const tfId of story.textFrameIds ?? []) {
      storyByTextFrameId.set(tfId, story);
    }
  }

  return {
    rawDocumentData: documentData,
    documentData: normalizedDoc,
    documentEngine,
    profile,
    thresholds,
    registeredFontFamilies,
    registeredColors,
    failedImageUrls,
    stylesByName,
    storyByTextFrameId,
    pages,
    frames,
  };
};

/**
 * `TextFrameEngine.drawList.chars`의 각 가시 글자를 소유 면의 S-공간 및 회전 반영 P-공간
 * 쿼드 AABB(`CharacterBoxMm`)로 변환한다.
 *
 * @param frameEngine - 소유 프레임 엔진
 * @param textFrameEngine - 텍스트 프레임 엔진
 * @returns 가시 글자별 P-공간 바운딩 박스 목록
 */
export const extractFrameCharacterBoxes = (
  frameEngine: FrameEngine,
  textFrameEngine: TextFrameEngine,
): CharacterBoxMm[] => {
  const chars = textFrameEngine.drawList.chars;
  if (chars.length === 0) return [];

  const contentRect = frameEngine.contentAbsRect;
  const transformS = frameEngine.absTransformS;
  const translationOnly = isTranslationOnly(transformS);
  const result: CharacterBoxMm[] = [];

  for (const cmd of chars) {
    const verticalOffsetMm = cmd.lineMaxFontSizeMm - cmd.fontSizeMm;
    const sRect: AbsRect = {
      absLeft: contentRect.absLeft + cmd.lineLeftMm + cmd.charOffsetMm,
      absTop: contentRect.absTop + cmd.lineTopMm + verticalOffsetMm,
      absWidth: cmd.widthMm,
      absHeight: cmd.fontSizeMm,
    };

    const pAabb: AbsRect = translationOnly ? sRect : rotatedAabb(transformS, sRect);
    const inlineStyle = cmd.runStyle.inlineStyle;
    const tfStyle = cmd.runStyle.textFrame.textStyle;
    const inheritStyle = cmd.runStyle.textFrame.inheritStyle;

    const fontWeight =
      inlineStyle?.fontWeight ??
      tfStyle.fontWeight ??
      inheritStyle?.fontWeight ??
      400;
    const fontStyle =
      inlineStyle?.fontStyle ??
      tfStyle.fontStyle ??
      inheritStyle?.fontStyle ??
      DEFAULT_FONT_STYLE;
    const colorName = firstNonEmpty(
      inlineStyle?.color,
      tfStyle.color,
      inheritStyle?.color,
    );

    result.push({
      char: cmd.char,
      sRect,
      pAabb,
      minX: pAabb.absLeft,
      minY: pAabb.absTop,
      maxX: pAabb.absLeft + pAabb.absWidth,
      maxY: pAabb.absTop + pAabb.absHeight,
      fontSizeMm: cmd.fontSizeMm,
      fontWeight,
      fontStyle,
      colorName,
    });
  }

  return result;
};

/**
 * 프리플라이트 이슈에 표시할 프레임/객체 대상 라벨을 생성한다.
 *
 * @param entry - 프레임 엔트리
 * @returns 사용자 친화적 대상 라벨
 */
export const formatPreflightTargetLabel = (entry: PreflightFrameEntry): string => {
  if (entry.tableContext) {
    return `표 셀 (${entry.tableContext.cellLabel})`;
  }
  const kind = deriveContentType(entry.frameData);
  if (kind === 'text-frame') {
    const preview = extractTextPreview(entry.frameData, 16);
    if (preview) {
      return `텍스트 "${preview}"`;
    }
    const content = entry.frameEngine.contentElement;
    if (content instanceof TextFrameEngine) {
      const plain = content.plainText.replace(/\s+/g, ' ').trim();
      if (plain.length > 0) {
        const sliced = plain.length > 16 ? `${plain.slice(0, 16)}…` : plain;
        return `텍스트 "${sliced}"`;
      }
    }
    return '텍스트 프레임';
  }
  if (kind === 'image') return '화상 프레임';
  if (kind === 'table') return '표 프레임';
  if (kind === 'container') return '그룹 프레임';
  return '프레임';
};
