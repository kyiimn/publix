import * as React from 'react';
import { LayoutBoxElement, LayoutDocumentElement, LayoutParagraphElement } from 'layout-element';
import { createLogger } from '@paper-gen/core';

const logger = createLogger('useBylinePosition');

const MAX_REENTRY_DEPTH = 3;

/**
 * `useBylinePosition` 훅의 입력 매개변수.
 */
export interface UseBylinePositionParams {
  /**
   * `LayoutDocumentElement`에 연결된 ref.
   * `render-complete` 이벤트 리스너를 문서 루트에 등록하는 데 사용한다.
   */
  layoutDocRef: React.RefObject<LayoutDocumentElement | null>;
}

/**
 * 주어진 박스에서 위로 순회하며 `role === 'group-article'`인 조상 박스를 찾는다.
 *
 * `LayoutBoxElement.parentElement`는 `LayoutDocumentElement | LayoutBoxElement`를
 * 반환하므로, `instanceof` 가드로 `LayoutBoxElement`만 순회한다.
 *
 * @param box - 탐색 시작 박스
 * @returns `group-article` role을 가진 가장 가까운 조상 박스. 없으면 `null`.
 */
const findGroupArticleAncestor = (box: LayoutBoxElement): LayoutBoxElement | null => {
  let current: LayoutBoxElement | LayoutDocumentElement | null = box.parentElement;
  while (current instanceof LayoutBoxElement) {
    if (current.role === 'group-article') return current;
    current = current.parentElement;
  }
  return null;
};

/**
 * `group-article` 박스의 자손 중에서 `role === 'byline'`인 박스를 찾는다.
 *
 * `items` getter는 직계 자식만 반환하므로, `querySelectorAll`로 전체 자손을 탐색한다.
 *
 * @param groupArticle - `group-article` role 박스
 * @returns `byline` role 박스. 없으면 `null`.
 */
const findBylineBox = (groupArticle: LayoutBoxElement): LayoutBoxElement | null => {
  const byline = groupArticle.querySelector<LayoutBoxElement>('x-layout-box[role="byline"]');
  return byline instanceof LayoutBoxElement ? byline : null;
};

/**
 * 다단 본문에서 텍스트가 실제 끝나는 단과 그 단의 보이는 라인 수를 구한다.
 *
 * 렌더된 DOM에서 직접 측정한다 — 각 컬럼 요소의 shadow DOM에서
 * `display: none`이 아닌 line div의 수를 센다.
 * 보이는 라인이 있는 가장 마지막 단이 텍스트의 끝이다.
 *
 * @param paragraph - 본문 단락 요소
 * @returns `{ columnIndex, visibleLineCount }` — 텍스트가 끝나는 단 인덱스(0부터)와
 *   그 단의 보이는 라인 수. 단이 없으면 `null`.
 */
const getLastTextPosition = (
  paragraph: LayoutParagraphElement,
): { columnIndex: number; visibleLineCount: number } | null => {
  const columns = paragraph.columnEl;
  if (columns.length === 0) return null;

  let result: { columnIndex: number; visibleLineCount: number } | null = null;

  for (let c = 0; c < columns.length; c++) {
    const column = columns[c];
    if (!column || !column.shadowRoot) continue;

    const lineDivs = Array.from(column.shadowRoot.children).filter(
      (child): child is HTMLDivElement => child.tagName === 'DIV',
    );
    let visibleCount = 0;
    for (const lineDiv of lineDivs) {
      if (lineDiv.style.display !== 'none') visibleCount++;
    }

    if (visibleCount > 0) {
      result = { columnIndex: c, visibleLineCount: visibleCount };
    }
  }

  return result;
};

/**
 * 기사 본문 단락의 `render-complete` 이벤트를 구독하여,
 * 동일 `group-article` 내의 `byline` 박스 `left`/`top`/`width`를 자동 보정하는 훅.
 *
 * ## 발동 조건 (모두 만족해야 동작)
 *
 * 1. `render-complete`를 발생시킨 paragraph의 부모 박스 `role`이 `'body'`일 것
 * 2. 해당 `body` 박스의 상위에 `role === 'group-article'` 박스가 존재할 것
 * 3. 동일 `group-article` 내에 `role === 'byline'` 박스가 존재할 것
 *
 * 조건을 만족하지 않으면 아무 동작도 하지 않는다.
 *
 * ## 좌표계 (mm 기반 absolute)
 *
 * byline 박스는 `position: 'absolute'`로 설정되어 mm 좌표계로 직접 배치된다.
 * 본문 단락의 paragraph 자체 `lineHeight`(mm)를 기준으로 텍스트가 차지하는 실제
 * 높이를 계산하여 byline의 `top`을 정한다. 본문 박스의 컬럼 그리드
 * (`parentModel.columnCoords`)를 기준으로 마지막 단의 mm 좌표/너비를 구해
 * byline의 `left`/`width`를 정한다.
 *
 * ## 보정 공식 (모든 단위는 mm)
 *
 * ```
 * paragraphLineHeight = paragraph.model.lineHeight
 * linesPerColumn = static ? bodyBox.height : floor(textAreaHeight / paragraphLineHeight)
 *
 * // 마지막 단이 꽉 찼고 마지막 단이 아니면 다음 단의 시작으로 밀기
 * effectiveColumnIndex = (isLastColumnFull && !isLastColumn)
 *   ? lastPos.columnIndex + 1 : lastPos.columnIndex
 * effectiveVisibleLineCount = (isLastColumnFull && !isLastColumn)
 *   ? 0 : lastPos.visibleLineCount
 *
 * textBottomMm = bodyBox.absTop + effectiveVisibleLineCount * paragraphLineHeight
 *
 * byline.left  = bodyColumnCoords[bodyBox.left + effectiveColumnIndex].x1
 * byline.top   = min(textBottomMm, bodyBox.absTop + bodyBox.absHeight - byline.absHeight)
 * byline.width = bodyColumnCoords[bodyBox.left + effectiveColumnIndex].x2 - .x1
 * ```
 *
 * - `visibleLineCount`: 마지막 단의 보이는 라인 수 (DOM에서 `display: none`이 아닌 라인)
 * - `paragraphLineHeight`: paragraph 자체 스타일의 `fontSize × lineGap` (mm).
 *   paragraph가 document 기본 스타일과 달라도 정확한 mm 높이로 환산된다.
 * - `linesPerColumn`: 단당 최대 라인 수. static 모드에서는 `bodyBox.height`(줄 수),
 *   absolute 모드에서는 `absHeight`에 `(lineHeight - fontSize)` 보정을 더한 텍스트 영역
 *   높이를 `paragraphLineHeight`로 나눈다.
 * - 마지막 단이 꽉 찼고 마지막 단이 아니면 byline을 다음 단의 시작으로 밀어
 *   body 텍스트와 겹치지 않게 한다. 마지막 단이 꽉 찼고 그게 마지막 단이면
 *   밀 곳이 없으므로 현재 단 맨 아래에 배치한다 (body 텍스트와 겹침).
 * - `bodyBox.absHeight`: 본문 박스의 실제 높이 (mm) — 마지노선 기준
 * - byline이 본문 박스를 벗어나지 않도록 `top`을 클램핑한다.
 *
 * ## 가드
 *
 * - byline 박스를 absolute 모드로 전환(`convertPosition('absolute')`)한 뒤 mm 좌표를 적용한다.
 *   이미 absolute 모드이면 전환을 생략한다.
 * - 계산된 `left`/`top`/`width`가 모두 현재 값과 같으면 갱신하지 않는다 (재배치 루프 방지).
 * - `paragraph.aiProcessing === true`이면 보정을 건너뛴다 (AI 맞춤 루프 중 충돌 방지).
 *
 * @example
 * ```tsx
 * function Editor(): React.ReactElement {
 *   const layoutDocRef = React.useRef<LayoutDocumentElement>(null);
 *   useBylinePosition({ layoutDocRef });
 *   return <LayoutDocument ref={layoutDocRef} />;
 * }
 * ```
 *
 * @param params - {@link UseBylinePositionParams}
 * @returns {void}
 */
export function useBylinePosition(params: UseBylinePositionParams): void {
  const { layoutDocRef } = params;

  React.useEffect(() => {
    let rafId: number | null = null;
    let docEl: LayoutDocumentElement | null = null;
    let reentryDepth = 0;

    const handleRenderComplete = (event: Event): void => {
      if (reentryDepth >= MAX_REENTRY_DEPTH) return;

      const target = event.target;
      if (!(target instanceof LayoutParagraphElement)) return;

      if (target.aiProcessing) return;

      const bodyBox = target.parentElement;
      if (!(bodyBox instanceof LayoutBoxElement) || bodyBox.role !== 'body') return;

      const groupArticle = findGroupArticleAncestor(bodyBox);
      if (!groupArticle) return;

      const bylineBox = findBylineBox(groupArticle);
      if (!bylineBox) return;

      const lastPos = getLastTextPosition(target);
      if (!lastPos) return;

      // paragraph 자체 lineHeight (mm). paragraph가 document 기본 스타일과
      // 달라도 이 값이 paragraph 텍스트의 실제 줄 높이이다.
      const paragraphModel = target.model;
      const paragraphLineHeight = paragraphModel?.lineHeight ?? 0;
      if (paragraphLineHeight <= 0) return;

      // 본문 박스의 컬럼 좌표(mm, body 박스 부모 기준).
      // byline을 마지막 단의 너비에 정렬하기 위해 사용.
      // bodyBox.parentModel은 body 박스가 static일 때 유효하다.
      const bodyParentModel = bodyBox.parentModel;
      if (!bodyParentModel) return;
      const bodyColumnCoords = bodyParentModel.columnCoords;

      // byline을 absolute 모드로 전환 (필요 시).
      // 전환 전에는 left/top/width가 static 단위이므로 mm 비교가 무의미하다.
      // 전환 후에 byline.absHeight가 mm 값으로 확정된다.
      if (bylineBox.position !== 'absolute') {
        bylineBox.convertPosition('absolute');
      }

      const bylineAbsHeight = bylineBox.absHeight;
      const bylineParent = bylineBox.parentElement;
      if (!bylineParent) return;

      // 모든 좌표를 byline 부모 기준 상대 mm로 변환한다.
      // byline.left/top은 byline 부모 기준 상대 좌표이기 때문이다.
      // body 박스와 byline 박스가 같은 부모를 공유하는 일반적인 경우에는
      // bodyColumnCoords 값과 bodyBox.absTop이 그대로 byline 부모 기준이 된다.
      // 부모가 다르거나 부모에 padding/offset이 있어도 절대 좌표끼리의 차로
      // 정확한 상대 좌표를 얻을 수 있다.
      // document는 절대 원점이 (0, 0)이므로 0을 사용한다.
      const bylineParentAbsLeft = bylineParent instanceof LayoutBoxElement ? bylineParent.absLeft : 0;
      const bylineParentAbsTop = bylineParent instanceof LayoutBoxElement ? bylineParent.absTop : 0;

      // byline left/width: body 마지막 단의 mm 좌표를 byline 부모 기준으로 변환.
      // bodyColumnCoords는 body 박스 부모 기준이므로, body 박스 부모의 절대 원점을
      // 더해 절대 좌표로 만든 뒤 byline 부모의 절대 원점을 뺀다.
      // document는 절대 원점이 (0, 0)이므로 0을 사용한다.
      const bodyParent = bodyBox.parentElement;
      const bodyParentAbsLeft = bodyParent instanceof LayoutBoxElement ? bodyParent.absLeft : 0;

      // paragraph 텍스트가 실제로 끝나는 y(mm, 절대 좌표).
      // 모든 단은 paragraph 상단(absTop)에서 y=0으로 시작하므로(각 단의 top=0),
      // 단 인덱스에 따른 y 오프셋은 0이다. 마지막 단의 보이는 라인 수만큼
      // paragraphLineHeight를 더하면 텍스트 끝의 y 좌표가 된다.
      const bodyAbsTop = bodyBox.absTop;

      // 단당 최대 라인 수.
      // static 모드에서 bodyBox.height는 줄 수(정수)이므로 그대로 사용한다.
      // absolute 모드에서는 mm 높이를 paragraphLineHeight로 나눈다.
      // box.absHeight는 lineHeight * height - (lineHeight - fontSize)로 계산되어
      // 마지막 라인의 lineHeight - fontSize 만큼이 빠져 있으므로, absolute 모드에서는
      // absHeight에 (lineHeight - fontSize)를 다시 더한 실제 텍스트 영역 높이로 나눈다
      // (GridCalculator.editableTextHeight와 동일한 보정).
      const bodyAbsHeight = bodyBox.absHeight;
      const linesPerColumn = bodyBox.position === 'static'
        ? bodyBox.height
        : (() => {
            const paragraphFontSize = paragraphModel?.textStyle?.fontSize ?? paragraphLineHeight;
            const textAreaHeight = bodyAbsHeight + (paragraphLineHeight - paragraphFontSize);
            return textAreaHeight > 0
              ? Math.floor(textAreaHeight / paragraphLineHeight)
              : 0;
          })();

      // 마지막 단이 꽉 찼고(= linesPerColumn과 visibleLineCount가 같고,
      // linesPerColumn이 0보다 크고), 마지막 단이 전체 단 중 마지막이 아니면
      // byline을 다음 단의 시작으로 밀어 body 텍스트와 겹치지 않게 한다.
      // 마지막 단이 꽉 찼고 그게 마지막 단이면 밀 곳이 없으므로 현재 단 맨 아래에
      // 배치한다(body 텍스트와 겹침).
      const columnCount = target.columnEl.length;
      const isLastColumnFull = linesPerColumn > 0 && lastPos.visibleLineCount >= linesPerColumn;
      const isLastColumn = lastPos.columnIndex >= columnCount - 1;
      const effectiveVisibleLineCount = (isLastColumnFull && !isLastColumn)
        ? 0
        : lastPos.visibleLineCount;
      const effectiveColumnIndex = (isLastColumnFull && !isLastColumn)
        ? lastPos.columnIndex + 1
        : lastPos.columnIndex;

      const textBottomMm = bodyAbsTop + effectiveVisibleLineCount * paragraphLineHeight;

      // byline left/width: effectiveColumnIndex 기준으로 다시 계산.
      // 마지막 단이 꽉 찼으면 다음 단의 좌표를 사용한다.
      const effectiveBodyLastColIdx = bodyBox.left + effectiveColumnIndex;
      const effectiveBodyLastColCoord = bodyColumnCoords[effectiveBodyLastColIdx];
      if (!effectiveBodyLastColCoord) return;
      const finalLeftMm = (bodyParentAbsLeft + effectiveBodyLastColCoord.x1) - bylineParentAbsLeft;
      const finalWidthMm = effectiveBodyLastColCoord.x2 - effectiveBodyLastColCoord.x1;

      // byline top: 텍스트 끝 바로 아래.
      // 최소 body 시작 위치 + 1줄 높이(텍스트 입력 공간 확보), 최대 body 박스 하단.
      // 모든 값을 byline 부모 기준 상대 mm로 변환한다.
      const bodyAbsBottom = bodyAbsTop + bodyAbsHeight;
      const desiredTopMm = textBottomMm - bylineParentAbsTop;
      const minTopMm = bodyAbsTop + paragraphLineHeight - bylineParentAbsTop;
      const maxTopMm = Math.max(
        minTopMm,
        bodyAbsBottom - bylineParentAbsTop - bylineAbsHeight,
      );
      const newTopMm = Math.min(Math.max(desiredTopMm, minTopMm), maxTopMm);

      if (
        bylineBox.left === finalLeftMm
        && bylineBox.top === newTopMm
        && bylineBox.width === finalWidthMm
      ) return;

      reentryDepth++;
      bylineBox.left = finalLeftMm;
      bylineBox.top = newTopMm;
      bylineBox.width = finalWidthMm;
      reentryDepth--;
      logger.debug('byline position adjusted', {
        bylineId: bylineBox.id,
        bodyAbsLeft: bodyBox.absLeft,
        bodyAbsTop,
        bodyAbsHeight,
        lastColumnIndex: lastPos.columnIndex,
        lastVisibleLineCount: lastPos.visibleLineCount,
        paragraphLineHeight,
        linesPerColumn,
        isLastColumnFull,
        isLastColumn,
        effectiveColumnIndex,
        effectiveVisibleLineCount,
        bylineAbsHeight,
        bylineParentAbsLeft,
        bylineParentAbsTop,
        desiredTopMm,
        maxTopMm,
        newTopMm,
        finalLeftMm,
        finalWidthMm,
        reentryDepth,
      });
    };

    const attach = (): void => {
      docEl = layoutDocRef.current;
      if (!docEl) {
        rafId = requestAnimationFrame(attach);
        return;
      }
      docEl.addEventListener('render-complete', handleRenderComplete);
    };

    attach();

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (docEl) docEl.removeEventListener('render-complete', handleRenderComplete);
    };
  }, [layoutDocRef]);
}