import { LayoutDocumentElement, LayoutTextFrameElement, type DocumentData } from 'layout-element';

/**
 * LayoutDocumentElement에서 일관 스냅샷으로 DocumentData를 읽는다 (flush-then-read).
 *
 * `element.data` getter는 `engine.extractData`에 위임되며, 엔진 트리에 개별 setter의
 * 커밋되지 않은 변경(dirty)이 남아 있으면 `DirtyPendingError`(`e.name ===
 * 'DirtyPendingError'`)를 throw한다 — 읽기는 자가 치유하지 않는다 (layout-element
 * dirty 계약, types.ts 계약 주석 참조). 따라서 소비자(저장/내보내기/스냅샷)는 읽기
 * 전에 flush를 수행해야 한다.
 *
 * flush 순서:
 * 1. `engine.ensureCommitted()` — 문서 전체의 개별 setter pending 변경을 타입별 커밋.
 * 2. 편집 중인 단락(ensureCommitted가 건너뛴 대상)은 `flushRender()`로 동기 커밋 후 읽는다.
 *
 * @param element - LayoutDocumentElement (engine이 연결되어 있어야 한다)
 * @returns element.data (flush 후 보장된 최신 DocumentData)
 * @throws {Error} flush 후에도 dirty가 남아 있으면 DirtyPendingError
 * @example
 * ```ts
 * const data = readPageDataFlushed(layoutDocumentRef.current);
 * ```
 */
export const readPageDataFlushed = (element: LayoutDocumentElement): DocumentData => {
  const engine = element.engine;
  if (engine) {
    engine.ensureCommitted();
  }
  const textFrames = element.querySelectorAll('x-layout-text-frame');
  for (const p of textFrames) {
    if (p instanceof LayoutTextFrameElement) p.flushRender();
  }
  return element.data;
};