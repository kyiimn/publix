import * as React from 'react';
import type { EditManager } from 'layout-element/react';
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
  /**
   * `EditManager` 인스턴스를 보유한 ref.
   * AI 맞춤 루프 실행 중(`aiProcessing`)인 paragraph를 건너뛰기 위해 사용한다.
   */
  editManager: React.RefObject<EditManager | null>;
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
 * ## 보정 공식
 *
 * ```
 * columnsPerSpan = floor(bodyBox.width / columnCount)
 * byline.left  = bodyBox.left + lastColumnIndex * columnsPerSpan
 * byline.top   = min(bodyBox.top + visibleLineCount, bodyBox.top + bodyBox.height - byline.height)
 * byline.width = columnsPerSpan
 * ```
 *
 * - `visibleLineCount`: 마지막 단의 보이는 라인 수 (DOM에서 `display: none`이 아닌 라인)
 * - `bodyBox.height`: 본문 박스의 높이 (라인 수) — 마지노선 기준
 * - byline이 본문 박스를 벗어나지 않도록 `top`을 클램핑한다.
 *
 * ## 가드
 *
 * - 계산된 `left`/`top`/`width`가 모두 현재 값과 같으면 갱신하지 않는다 (재배치 루프 방지).
 * - `paragraph.aiProcessing === true`이면 보정을 건너뛴다 (AI 맞춤 루프 중 충돌 방지).
 *
 * @example
 * ```tsx
 * function Editor(): React.ReactElement {
 *   const layoutDocRef = React.useRef<LayoutDocumentElement>(null);
 *   const editManager = layoutDocRef.current?.editManager ?? null;
 *   useBylinePosition({ layoutDocRef, editManager });
 *   return <LayoutDocument ref={layoutDocRef} />;
 * }
 * ```
 *
 * @param params - {@link UseBylinePositionParams}
 * @returns {void}
 */
export function useBylinePosition(params: UseBylinePositionParams): void {
  const { layoutDocRef, editManager } = params;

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

      const columnCount = target.columnEl.length;
      const columnsPerSpan = Math.floor(bodyBox.width / columnCount);

      const newLeft = bodyBox.left + lastPos.columnIndex * columnsPerSpan;
      const newWidth = columnsPerSpan;

      const desiredTop = bodyBox.top + lastPos.visibleLineCount;
      const maxTop = bodyBox.top + bodyBox.height - bylineBox.height;
      const newTop = Math.min(desiredTop, maxTop);

      if (bylineBox.left === newLeft && bylineBox.top === newTop && bylineBox.width === newWidth) return;

      reentryDepth++;
      bylineBox.left = newLeft;
      bylineBox.top = newTop;
      bylineBox.width = newWidth;
      reentryDepth--;
      logger.debug('byline position adjusted', {
        bylineId: bylineBox.id,
        bodyLeft: bodyBox.left,
        bodyTop: bodyBox.top,
        bodyHeight: bodyBox.height,
        lastColumnIndex: lastPos.columnIndex,
        lastVisibleLineCount: lastPos.visibleLineCount,
        bylineHeight: bylineBox.height,
        desiredTop,
        maxTop,
        newTop,
        newLeft,
        newWidth,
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
  }, [layoutDocRef, editManager]);
}