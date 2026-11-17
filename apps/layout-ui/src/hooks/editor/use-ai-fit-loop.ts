import * as React from 'react';
import type { EditManager, EditManagerEvent, RenderCompleteEventDetail } from 'layout-element/react';
import { LayoutDocumentElement, LayoutFrameElement, LayoutTextFrameElement } from 'layout-element';
import type { RenderStats } from '@publix/dto';
import { createLogger } from '@publix/core';
import { fitText } from '@/lib/editor-ai';
import { toast } from '@publix/ui';

const AI_FIT_MAX_RETRY = 3;
const RENDER_COMPLETE_TIMEOUT_MS = 5000;

const logger = createLogger('useAiFitLoop');

/**
 * 문서 상태·이벤트·undo를 건드리지 않는 일시 잠금을 적용한다.
 *
 * `lock` setter는 선택 프룬·`framePropertyChange`·문서 dirty를 유발하므로
 * AI 피팅의 임시 보호에는 쓰지 않는다. `lock` 어트리뷰트는
 * `attributeChangedCallback`이 `_lock`만 갱신하는 조용한 경로다
 * (`EDITING_LAYOUT.md` §2.4.2).
 *
 * @param frame - 잠글 프레임
 * @param locked - 잠금 여부
 * @returns 없음
 * @throws 없음
 */
const applyTransientLock = (frame: LayoutFrameElement, locked: boolean): void => {
  if (locked) frame.setAttribute('lock', '');
  else frame.removeAttribute('lock');
};

/**
 * 프레임 안에서 오버플로우 검사 대상 textFrame을 찾는다.
 *
 * 대상 프레임이 자체가 text-frame이면 그 안의 textFrame을, 아니면 자손을 찾는다.
 *
 * @param frame - 주입 대상 프레임
 * @returns 찾은 textFrame 또는 null
 */
const findTextFrameForFit = (frame: LayoutFrameElement): LayoutTextFrameElement | null => {
  if (frame.contentType === 'text-frame') {
    return (
      frame.items.find(
        (child): child is LayoutTextFrameElement => child instanceof LayoutTextFrameElement,
      ) ?? null
    );
  }
  return frame.querySelector<LayoutTextFrameElement>('x-layout-text-frame');
};

/** AI 자동 맞춤 모드. `undefined`면 AI 기능이 비활성화된다. */
export type AiFitMode = 'auto' | 'manual' | undefined;

/** `useAiFitLoop` 훅의 입력 매개변수. */
export interface UseAiFitLoopParams {
  /** `EditManager` 인스턴스를 보유한 ref. `placeGunBefore` 이벤트를 구독한다. */
  editManager: React.RefObject<EditManager | null>;
  /** 현재 AI 맞춤 모드. `'auto'`일 때만 오버플로우 시 자동 압축 루프가 실행된다. */
  aiFitMode: AiFitMode;
  /** 매체 UID. AI 호출에 필요하며 falsy면 루프를 시작하지 않는다. */
  mediaUid: string | undefined;
}

/**
 * PlaceGun으로 기사를 배치했을 때 단락이 오버플로우하면, AI로 본문 길이를
 * 줄여 오버플로우를 해소하는 자동 맞춤 루프를 관리하는 훅.
 *
 * ## 동작 흐름
 *
 * 1. `placeGunBefore` 이벤트를 구독하여 텍스트 주입 대상 textFrame를 식별한다.
 * 2. 주입 후 `render-complete` 이벤트로 오버플로우 통계를 수집한다.
 * 3. `aiFitMode === 'auto'`이고 오버플로우가 감지되면 `runAiFitLoop`를 시작한다.
 *    - 부모 프레임에 `lock` 어트리뷰트를 일시 적용하고 `textFrame.aiProcessing
 *      = true`를 설정하여 사용자에게 AI 처리 중임을 시각적으로 알린다. 이 잠금은
 *      문서 데이터·undo·선택을 건드리지 않는다.
 * 4. 루프는 최대 `AI_FIT_MAX_RETRY`(3)회 반복한다.
 *    - 각 회차에서 `fitText` API 호출 → AI 응답 텍스트로 재주입 →
 *      `render-complete` 대기 → 여전히 오버플로우면 재시도한다.
 * 5. 3회 재시도 후에도 오버플로우가 남아 있으면, 재시도 버튼이 있는
 *    toast를 노출한다. 사용자가 "재시도"를 선택하면 추가로 3회 재시도한다.
 * 6. 루프 종료 시 `textFrame.aiProcessing = false` + 일시 잠금 해제로 원복한다.
 *
 * ## 반환값
 *
 * - `retry()` — toast의 "재시도" 버튼이 아닌 프로그래밍 경로에서 추가 재시도를
 *   트리거할 때 사용. 현재 대기 중인 오버플로우 textFrame에 대해 3회 추가
 *   재시도를 실행한다. 대기 중인 오버플로우가 없으면 아무 일도 일어나지 않는다.
 * - `armFitCheck(frames)` — `placeGunBefore`를 발행하지 않는 headless 배치
 *   (에이전트 `placeGun.place`)에서 주입 직후 호출한다. 각 프레임의 textFrame에
 *   일회성 `render-complete` 검사를 등록해 클릭 경로와 동일한 자동 맞춤 조건을 적용한다.
 *
 * @example
 * ```tsx
 * function Editor({ mediaUid }: { mediaUid?: string }): React.ReactElement {
 *   const editManager = layoutPageRef.current?.editManager ?? null;
 *   const [aiFitMode, setAiFitMode] = React.useState<AiFitMode>('manual');
 *   const { armFitCheck } = useAiFitLoop({ editManager, aiFitMode, mediaUid });
 *   // ...
 * }
 * ```
 *
 * @param params - {@link UseAiFitLoopParams}
 * @returns `{ retry, armFitCheck }`
 * @throws 이 훅 자체는 예외를 던지지 않는다. AI 호출 실패는 내부적으로 로깅된다.
 */
export function useAiFitLoop(params: UseAiFitLoopParams): {
  retry: () => void;
  armFitCheck: (frames: readonly LayoutFrameElement[]) => void;
} {
  const { editManager, aiFitMode, mediaUid } = params;

  // 최신 값을 읽기 위한 ref 미러링 — effect 의존성을 늘리지 않고 핸들러에서 최신값 사용.
  const aiFitModeRef = React.useRef(aiFitMode);
  React.useEffect(() => {
    aiFitModeRef.current = aiFitMode;
  }, [aiFitMode]);
  const mediaUidRef = React.useRef(mediaUid);
  React.useEffect(() => {
    mediaUidRef.current = mediaUid;
  }, [mediaUid]);

  // 루프 실행 상태 및 원복에 필요한 참조.
  const aiFitRunningRef = React.useRef(false);
  const aiFitOriginalTextRef = React.useRef<string | null>(null);
  const aiFitLockedFrameRef = React.useRef<{ frame: LayoutFrameElement; wasLocked: boolean } | null>(null);
  const textFrameLastRenderDetailRef = React.useRef<RenderCompleteEventDetail | null>(null);
  // 재시도 toast의 "재시도" 버튼이 호출할 수 있도록 마지막 오버플로우 textFrame 보관.
  const retryTextFrameRef = React.useRef<LayoutTextFrameElement | null>(null);
  const retryToastIdRef = React.useRef<string | null>(null);

  /**
   * AI 맞춤 루프의 핵심. `attempt`는 0부터 시작하며, 3회(`AI_FIT_MAX_RETRY`)
   * 초과 시 재시도 toast를 노출하고 종료한다. `attempt === 0`일 때만
   * lock/aiProcessing을 설정·해제한다(재귀 호출에서는 상태를 유지).
   *
   * @param textFrame - 오버플로우가 발생한 단락 요소
   * @param prevDetail - 직전 `render-complete` 통계
   * @param attempt - 현재 재시도 회차(0 기준)
   * @returns 완료 시 resolve, 오류/타임아웃 시 조기 종료
   */
  const runAiFitLoop = React.useCallback(
    async (
      textFrame: LayoutTextFrameElement,
      prevDetail: RenderCompleteEventDetail,
      attempt: number,
    ): Promise<void> => {
      if (attempt === 0 && aiFitRunningRef.current) return;
      const media = mediaUidRef.current;
      if (!media) return;
      if (attempt >= AI_FIT_MAX_RETRY) {
        logger.warn('ai-fit retry limit reached', {
          id: prevDetail.id,
          attempt,
          overflowChars: prevDetail.overflow.chars,
        });
        // 3회 재시도 후에도 오버플로우가 남아 있으면 재시도 버튼이 있는 toast 노출.
        // 동일 textFrame에 대해 추가 재시도를 트리거할 수 있도록 보관.
        retryTextFrameRef.current = textFrame;
        const toastId = toast.add({
          type: 'warning',
          title: 'AI 틀넘침 조정 실패',
          description: '3회 재시도 후에도 틀넘침이 남아 있습니다. 다시 시도하시겠어요?',
          timeout: 0, // 사용자가 직접 닫거나 재시도할 때까지 유지
          actionProps: {
            children: '재시도',
            onClick: () => {
              const p = retryTextFrameRef.current;
              const detail = textFrameLastRenderDetailRef.current;
              if (!p || !detail) return;
              toast.close(toastId);
              retryToastIdRef.current = null;
              void runAiFitLoop(p, detail, 0);
            },
          },
        });
        retryToastIdRef.current = toastId;
        return;
      }

      const model = textFrame.model;
      if (attempt === 0) {
        const initialText = model?.textContent;
        if (typeof initialText !== 'string' || initialText.length === 0) return;
        aiFitOriginalTextRef.current = initialText;
      }
      const originalText = aiFitOriginalTextRef.current;
      if (!originalText) return;

      const stats: RenderStats = {
        placed: { chars: prevDetail.placed.chars, lines: prevDetail.placed.lines },
        overflow: {
          hasOverflow: prevDetail.overflow.hasOverflow,
          chars: prevDetail.overflow.chars,
          lines: prevDetail.overflow.lines,
        },
        columnCount: prevDetail.columnCount,
      };

      aiFitRunningRef.current = true;
      if (attempt === 0) {
        const parentFrame = textFrame.parentElement;
        if (parentFrame instanceof LayoutFrameElement) {
          aiFitLockedFrameRef.current = { frame: parentFrame, wasLocked: parentFrame.lock };
          // 문서 상태/undo를 건드리지 않는 일시 잠금 — AI 피팅 중 편집만 차단한다.
          applyTransientLock(parentFrame, true);
        }
        textFrame.aiProcessing = true;
      }
      try {
        const res = await fitText({ mediaUid: media, originalText, stats });

        const nextText = res.content;
        if (nextText.length === 0) {
          logger.warn('ai-fit empty response', { id: prevDetail.id, attempt });
          return;
        }

        const renderDetail = await new Promise<RenderCompleteEventDetail | null>((resolve) => {
          let settled = false;
          const finish = (detail: RenderCompleteEventDetail | null): void => {
            if (settled) return;
            settled = true;
            textFrame.removeEventListener('render-complete', onRender);
            clearTimeout(timer);
            textFrameLastRenderDetailRef.current = detail;
            resolve(detail);
          };
          const onRender = (e: Event): void => {
            const detail = (e as CustomEvent).detail as RenderCompleteEventDetail;
            finish(detail);
          };
          const timer = setTimeout(() => {
            logger.warn('ai-fit render-complete timeout', { id: prevDetail.id, attempt });
            finish(null);
          }, RENDER_COMPLETE_TIMEOUT_MS);
          textFrame.addEventListener('render-complete', onRender);
          textFrame.content = nextText;
        });

        editManager.current?.notifyTextChange(textFrame);

        if (!renderDetail) return;
        logger.log('ai-fit retry render-complete', {
          id: renderDetail.id,
          attempt: attempt + 1,
          overflow: renderDetail.overflow,
          outputChars: nextText.length,
        });
        if (renderDetail.overflow.hasOverflow) {
          await runAiFitLoop(textFrame, renderDetail, attempt + 1);
        } else {
          logger.log('ai-fit resolved', { id: renderDetail.id, attempts: attempt + 1 });
        }
      } catch (err) {
        logger.error('ai-fit fitText failed', { id: prevDetail.id, attempt, error: err });
      } finally {
        if (attempt === 0) {
          const lockedFrame = aiFitLockedFrameRef.current;
          if (lockedFrame && !lockedFrame.wasLocked) {
            applyTransientLock(lockedFrame.frame, false);
            // transient 구간에 문서 레이아웃이 실행됐다면 `_lock`(일시)이 엔진
            // 데이터에 실렸을 수 있다. 종료 시 1회 레이아웃으로 실제 잠금 상태를
            // 재동기화해 이후 저장/스냅샷이 일시 잠금을 물고 가지 않게 한다.
            const doc = lockedFrame.frame.closest('x-layout-document');
            if (doc instanceof LayoutDocumentElement) doc.layout();
          }
          aiFitLockedFrameRef.current = null;
          aiFitRunningRef.current = false;
          aiFitOriginalTextRef.current = null;
          textFrame.aiProcessing = false;
        }
      }
    },
    [],
  );

  /**
   * 주입된 프레임들에 일회성 오버플로우 검사를 등록한다.
   *
   * 클릭 경로는 `placeGunBefore`에서 동일한 등록을 수행한다. headless 배치
   * (`placeGunItem`)는 그 이벤트를 발행하지 않으므로 호스트가 이 함수를 호출한다.
   *
   * @param frames - 방금 텍스트가 주입된 프레임 목록
   * @returns 없음
   */
  const armFitCheck = React.useCallback(
    (frames: readonly LayoutFrameElement[]): void => {
      for (const frame of frames) {
        const textFrame = findTextFrameForFit(frame);
        if (textFrame === null) continue;

        const handleRenderComplete = (e: Event): void => {
          const renderDetail = (e as CustomEvent).detail as RenderCompleteEventDetail;
          logger.log('render-complete', renderDetail);
          textFrame.removeEventListener('render-complete', handleRenderComplete);

          const shouldAutoFit =
            renderDetail.overflow.hasOverflow &&
            aiFitModeRef.current === 'auto' &&
            Boolean(mediaUidRef.current) &&
            !aiFitRunningRef.current;
          if (!shouldAutoFit) return;

          void runAiFitLoop(textFrame, renderDetail, 0);
        };
        textFrame.addEventListener('render-complete', handleRenderComplete);
      }
    },
    [runAiFitLoop],
  );

  /**
   * `placeGunBefore` 이벤트를 구독하여 텍스트 주입 대상 textFrame을 식별하고,
   * 주입 완료 후 `render-complete`에서 오버플로우 + 자동 모드 조건을 검사해
   * `runAiFitLoop`를 트리거하는 일회성 리스너를 등록한다.
   *
   * 의존성이 없는 정적 핸들러이므로 마운트 시 1회만 등록된다.
   */
  React.useEffect(() => {
    const manager = editManager.current;
    if (!manager) return;

    const handlePlaceGunBefore = (event: EditManagerEvent): void => {
      const detail = event.placeGunBeforeDetail;
      if (!detail) return;
      if (detail.item.contentType !== 'text') return;
      armFitCheck([detail.frame as LayoutFrameElement]);
    };
    manager.addEventListener('placeGunBefore', handlePlaceGunBefore);
    return () => {
      manager.removeEventListener('placeGunBefore', handlePlaceGunBefore);
    };
  }, [editManager, armFitCheck]);

  /**
   * 보관된 마지막 오버플로우 textFrame에 대해 3회 추가 재시도를 트리거한다.
   * 대기 중인 오버플로우가 없으면 아무 일도 일어나지 않는다.
   */
  const retry = React.useCallback((): void => {
    const textFrame = retryTextFrameRef.current;
    const detail = textFrameLastRenderDetailRef.current;
    if (!textFrame || !detail) return;
    if (aiFitRunningRef.current) return;
    const toastId = retryToastIdRef.current;
    if (toastId) {
      toast.close(toastId);
      retryToastIdRef.current = null;
    }
    void runAiFitLoop(textFrame, detail, 0);
  }, [runAiFitLoop]);

  return { retry, armFitCheck };
}