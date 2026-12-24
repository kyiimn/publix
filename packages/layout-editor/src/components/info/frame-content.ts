import { ImageEngine, TextFrameEngine, type LayoutFrameElement } from 'layout-element/react';
import { computeImageScaleMetrics, PERCENT_MULTIPLIER } from '../../lib/image-scale-metrics';

/** 정보 패널에 표시할 프레임 내용. 글자 수는 줄바꿈을 뺀 값이다. */
export type InfoFrameContent =
  | {
      kind: 'text';
      /** 이 프레임에 보이는 글자 수. */
      frameChars: number;
      /** 프레임 전체(스레드면 스토리 전체) 글자 수. */
      totalChars: number;
      /** 어디에도 보이지 않는 글자 수. 스레드 중간 프레임 또는 숨김 스레드 프레임이면 `null`. */
      oversetChars: number | null;
      isThreaded: boolean;
      /** 숨김 처리된 스레드 프레임 여부 — 마지막 프레임이어도 엔진이 `isThreadTail`을 `false`로 둔다. */
      isHiddenThreaded?: boolean;
    }
  | {
      kind: 'image';
      /** 원본 크기를 모르면 `null`. */
      scale: { effectiveDpi: number; scaleXPct: number; scaleYPct: number } | null;
      baseDpi: number;
    };

const countChars = (text: string): number => {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) if (text[i] !== '\n') count += 1;
  return count;
};

/**
 * 텍스트 프레임의 글자 수와 넘침을 읽는다.
 *
 * `TextFrameEngine.overflow`는 줄 단위 배치의 부산물이라 실제 글자 수와 다르고, 넘침이 문단
 * 경계에서 시작하면 0이 된다. 그래서 전체 − 앞 프레임까지 배치된 글자 − 보이는 글자로 구한다.
 */
const readTextContent = (engine: TextFrameEngine, isFrameHidden: boolean): InfoFrameContent => {
  const totalChars = engine.totalChars;
  const frameChars = engine.visibleChars;
  const isThreaded = engine.isThreadtextFrame;
  const isHiddenThreaded = isThreaded && !engine.isThreadTail && isFrameHidden;
  const oversetChars = engine.isThreadTail
    ? Math.max(0, totalChars - countChars(engine.plainText.slice(0, Math.max(0, engine.contentFrom))) - frameChars)
    : null;
  return {
    kind: 'text',
    frameChars,
    totalChars,
    oversetChars,
    isThreaded,
    ...(isHiddenThreaded && { isHiddenThreaded: true }),
  };
};

const readImageContent = (engine: ImageEngine): InfoFrameContent | null => {
  if ((engine.data.url ?? '').trim().length === 0) return null;
  const metrics = computeImageScaleMetrics(engine, engine.data);
  return {
    kind: 'image',
    baseDpi: Math.round(metrics.baseDpi),
    scale: metrics.isMeasurable
      ? {
          effectiveDpi: Math.max(1, Math.round(metrics.effectiveDpi)),
          scaleXPct: Math.round(metrics.scaleX * PERCENT_MULTIPLIER),
          scaleYPct: Math.round(metrics.scaleY * PERCENT_MULTIPLIER),
        }
      : null,
  };
};

/**
 * 프레임 하나의 내용 정보를 읽는다.
 *
 * @returns 프레임이 하나가 아니거나, 텍스트·이미지가 아니거나, 이미지가 비어 있으면 `null`.
 */
export const readInfoFrameContent = (frames: readonly LayoutFrameElement[]): InfoFrameContent | null => {
  const frameEngine = frames.length === 1 ? frames[0]?.engine : null;
  const content = frameEngine?.contentElement;
  if (content instanceof TextFrameEngine && frameEngine) {
    return readTextContent(content, frameEngine.visible === false);
  }
  if (content instanceof ImageEngine) return readImageContent(content);
  return null;
};
