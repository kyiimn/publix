import { LayoutFrameElement } from 'layout-element';
import {
  screenPointToContainerMm,
  type EditManager,
  type FrameRole,
  type LayoutPreviewDetail,
} from 'layout-element/react';
import { resolveFocusedFrame, roundMm, type RulerExtentManager } from '../ruler';

/** 정보 패널에 표시할 프레임 크기. 여러 프레임의 값이 다르면 해당 값은 `null`. */
export type InfoFrameSize = {
  count: number;
  widthMm: number | null;
  heightMm: number | null;
  /** 정적 배치의 그리드 크기. 하나라도 절대 배치이거나 값이 다르면 `null`. */
  grid: { columns: number; lines: number } | null;
  /** 모두 직선이면 `true` — 너비가 곧 길이다. */
  isLine: boolean;
  /** 공통 역할. 여러 프레임의 역할이 다르면 `null`. */
  role: FrameRole | null;
  /** 회전 각도(도). 값이 다르면 `null`. */
  rotationDeg: number | null;
};

export type InfoPoint = { xMm: number; yMm: number };

/** 마우스 위치 — 면 원점과 포커스 프레임 원점 기준. */
export type InfoPointer = {
  pageId: string;
  page: InfoPoint;
  frame: InfoPoint | null;
};

type PointerManager = RulerExtentManager & Pick<EditManager, 'resolvePageAtPoint' | 'screenPxToMm'>;

const FULL_TURN_DEG = 360;

/** 각도를 표시 정밀도(0.01°)로 반올림하고 360° 배수·비유한 값은 0으로 정규화한다. */
const normalizeRotationDeg = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  const rounded = roundMm(value);
  return rounded % FULL_TURN_DEG === 0 ? 0 : rounded;
};

/** 편집 중이면 포커스 프레임, 아니면 선택된 모든 프레임을 반환한다. */
export const resolveInfoFrames = (manager: RulerExtentManager): LayoutFrameElement[] => {
  if (manager.textEditMode || manager.imageEditMode) {
    const focused = resolveFocusedFrame(manager);
    return focused !== null ? [focused] : [];
  }
  return manager.selectedLayouts.filter(
    (el): el is LayoutFrameElement => el instanceof LayoutFrameElement,
  );
};

const commonValue = <T,>(values: readonly T[]): T | null => {
  const first = values[0];
  return first !== undefined && values.every((value) => value === first) ? first : null;
};

/**
 * 프레임들의 실제 크기(mm)를 엔진에서 읽는다.
 *
 * 정적 프레임도 mm로 환산된 `absWidth`/`absHeight`를 쓰며, 회전 프레임은 회전 전 크기다.
 * 걸침 프레임 리사이즈처럼 미커밋 상태에서는 `layoutPreview`의 단·행 수를 우선 반영한다.
 */
export const readInfoFrameSize = (
  frames: readonly LayoutFrameElement[],
  layoutPreview?: LayoutPreviewDetail | null,
): InfoFrameSize | null => {
  if (frames.length === 0) return null;
  const previewFor = (frame: LayoutFrameElement): LayoutPreviewDetail | null =>
    layoutPreview && layoutPreview.target === frame ? layoutPreview : null;
  const allStatic = frames.every((frame) => (previewFor(frame)?.position ?? frame.position ?? 'static') === 'static');
  const columns = commonValue(
    frames.map((frame) => {
      const preview = previewFor(frame);
      if (preview?.position === 'static') return preview.width;
      return frame.engine?.crossPageSpan?.totalColumns ?? frame.width;
    }),
  );
  const lines = commonValue(
    frames.map((frame) => {
      const preview = previewFor(frame);
      if (preview?.position === 'static') return preview.height;
      return frame.height;
    }),
  );
  return {
    count: frames.length,
    widthMm: commonValue(frames.map((frame) => {
      const preview = previewFor(frame);
      return roundMm(preview?.position === 'absolute' ? preview.width : frame.absWidth);
    })),
    heightMm: commonValue(frames.map((frame) => {
      const preview = previewFor(frame);
      return roundMm(preview?.position === 'absolute' ? preview.height : frame.absHeight);
    })),
    grid: allStatic && columns !== null && lines !== null ? { columns, lines } : null,
    isLine: frames.every((frame) => frame.shape === 'line'),
    role: commonValue(frames.map((frame) => frame.role)),
    rotationDeg: commonValue(frames.map((frame) => normalizeRotationDeg(previewFor(frame)?.rotation ?? frame.rotation ?? 0))),
  };
};

/**
 * 화면 좌표를 면·포커스 프레임 기준 mm로 변환한다.
 *
 * 프레임 원점은 눈금자의 프레임 구간과 같은 바깥 모서리이고, 회전 프레임은 회전된 축을 따른다.
 * 프레임이 여러 개면 기준이 모호하므로 프레임 좌표를 내지 않는다.
 *
 * @returns 포인터가 면 위에 없으면 `null`.
 */
export const readInfoPointer = (
  manager: PointerManager,
  frames: readonly LayoutFrameElement[],
  clientX: number,
  clientY: number,
): InfoPointer | null => {
  const page = manager.resolvePageAtPoint(clientX, clientY);
  if (page === null) return null;
  const toPoint = (container: HTMLElement): InfoPoint => {
    const { left, top } = screenPointToContainerMm(
      container, clientX, clientY, (px) => manager.screenPxToMm(px), 0, 0,
    );
    return { xMm: left, yMm: top };
  };
  const frame = frames.length === 1 ? frames[0] : undefined;
  return {
    pageId: page.id,
    page: toPoint(page),
    frame: frame ? toPoint(frame) : null,
  };
};
