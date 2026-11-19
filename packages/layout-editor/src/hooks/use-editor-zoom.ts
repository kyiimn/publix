import * as React from 'react';
import { ZOOM_SLIDER_MIN, ZOOM_SLIDER_MAX, ZOOM_WHEEL_STEP, type ZoomMode } from '../components/index';

const INITIAL_CONTAINER_SIZE = { width: 0, height: 0 };
const PADDING = 32;
/** CSS mm→px 환산 상수 (96dpi 기준). 문서 콘텐츠 크기(px→mm) 측정에도 사용한다. */
export const MM_TO_PX = 3.7795275591;
/** `previewScrollRef` 컨테이너의 Tailwind `p-4` 패딩(픽셀). 스크롤 보정 계산에 사용. */
const SCROLL_CONTAINER_PAD = 16;

type UseEditorZoomOptions = {
  /** 외부에서 지정한 시작 줌 모드. 마운트 시점에만 참조한다. */
  initialZoomMode: ZoomMode;
  /** `initialZoomMode: 'custom'`일 때 사용할 시작 배율(%). */
  initialCustomZoom: number;
  /** 문서 너비(mm). autoFit/widthFit 계산용. */
  width: number;
  /** 문서 높이(mm). autoFit 계산용. */
  height: number;
  /** 줌 앵커 보정에 사용할 스크롤 컨테이너 ref. */
  previewScrollRef: React.RefObject<HTMLDivElement | null>;
  /** Ctrl+휠 줌 리스너를 등록할 루트 ref. */
  rootRef: React.RefObject<HTMLDivElement | null>;
  /** 리소스 로딩 완료 여부. true 전까지는 휠 리스너를 붙이지 않는다. */
  resourcesReady: boolean;
  /** 프리뷰 컨테이너 ref (ResizeObserver로 크기를 측정할 대상). */
  previewRef: React.RefObject<HTMLDivElement | null>;
};

export type UseEditorZoomResult = {
  /** 현재 줌 모드. */
  zoomMode: ZoomMode;
  /** 줌 모드 setter. */
  setZoomMode: React.Dispatch<React.SetStateAction<ZoomMode>>;
  /** 사용자 지정 배율(%). `zoomMode === 'custom'`일 때 사용. */
  customZoom: number;
  /** customZoom setter. */
  setCustomZoom: React.Dispatch<React.SetStateAction<number>>;
  /** 실제 렌더에 적용되는 스케일 비율 (1.0 = 100%). */
  previewScale: number;
  /** UI에 표시할 배율(%). autoFit/widthFit 계산 결과를 반영한다. */
  displayZoomPercent: number;
  /** autoFit 스케일. */
  autoFitScale: number;
  /** widthFit 스케일. */
  widthFitScale: number;
  /** 마우스 휠 드래그(panning) 시작 핸들러. */
  handlePanMouseDown: (e: React.MouseEvent) => void;
  /** panning 진행 여부. */
  isPanning: boolean;
};

/**
 * LayoutEditor의 줌/팬 상태와 핸들러를 관리하는 훅.
 *
 * - `zoomMode`: `'auto'` | `'width'` | `'custom'`
 * - Ctrl+휠 줌: 마우스 커서를 줌 앵커로 사용해 스크롤을 보정한다.
 * - 중간 마우스 드래그: 문서를 pan한다.
 * - `pendingZoomScale` + `useLayoutEffect`로 paint 전 스크롤 보정 (깜빡임 없음).
 *
 * @param options - {@link UseEditorZoomOptions}
 * @returns 줌/팬 제어 인터페이스
 *
 * @example
 * ```tsx
 * const zoom = useEditorZoom({
 *   initialZoomMode: 'width',
 *   initialCustomZoom: 100,
 *   width: page.width,
 *   height: page.height,
 *   previewScrollRef,
 *   rootRef,
 *   resourcesReady,
 *   previewRef,
 * });
 * // zoom.previewScale를 transform: scale()에 적용
 * ```
 */
export const useEditorZoom = ({
  initialZoomMode,
  initialCustomZoom,
  width,
  height,
  previewScrollRef,
  rootRef,
  resourcesReady,
  previewRef,
}: UseEditorZoomOptions): UseEditorZoomResult => {
  const [previewContainerSize, setPreviewContainerSize] = React.useState(INITIAL_CONTAINER_SIZE);
  const [zoomMode, setZoomMode] = React.useState<ZoomMode>(initialZoomMode);
  const [customZoom, setCustomZoom] = React.useState(initialCustomZoom);

  /**
   * Ctrl+휠 줌 시 마우스 커서를 줌 앵커로 사용하기 위한 보조 상태.
   * `zoomAnchor`: 줌 직전 마우스가 가리키던 문서 픽셀 좌표(스케일 보정된 wrapper 기준).
   * `pendingZoomScale`: 다음 렌더에서 적용될 새 스케일. `useLayoutEffect`에서
   *   `previewScale`과 비교해 스크롤을 보정한 뒤 null로 초기화된다.
   * 렌더 전(paint 전)에 보정되므로 사용자에게 깜빡임이 보이지 않는다.
   */
  const [pendingZoomScale, setPendingZoomScale] = React.useState<number | null>(null);
  const zoomAnchorRef = React.useRef<{ docPxX: number; docPxY: number; mouseX: number; mouseY: number } | null>(null);

  const [isPanning, setIsPanning] = React.useState(false);
  const panStartRef = React.useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);

  const autoFitScale = React.useMemo(() => {
    if (width === undefined || height === undefined || previewContainerSize.width === 0 || previewContainerSize.height === 0) {
      return 1;
    }
    const maxW = previewContainerSize.width - PADDING * 2;
    const maxH = previewContainerSize.height - PADDING * 2;
    const docPxW = width * MM_TO_PX;
    const docPxH = height * MM_TO_PX;
    const scaleX = maxW / docPxW;
    const scaleY = maxH / docPxH;
    return Math.max(0.05, Math.min(scaleX, scaleY));
  }, [width, height, previewContainerSize]);

  const widthFitScale = React.useMemo(() => {
    if (width === undefined || previewContainerSize.width === 0) {
      return 1;
    }
    const maxW = previewContainerSize.width - PADDING * 2;
    const docPxW = width * MM_TO_PX;
    return Math.max(0.05, maxW / docPxW);
  }, [width, previewContainerSize]);

  const previewScale = zoomMode === 'auto' ? autoFitScale : zoomMode === 'width' ? widthFitScale : customZoom / 100;

  const displayZoomPercent = React.useMemo(() => {
    if (zoomMode === 'auto') return Math.round(autoFitScale * 100);
    if (zoomMode === 'width') return Math.round(widthFitScale * 100);
    return customZoom;
  }, [zoomMode, autoFitScale, widthFitScale, customZoom]);

  /**
   * 네이티브 wheel 이벤트 핸들러에서 최신 표시 배율을 참조하기 위한 ref.
   * 이벤트 리스너 재등록 없이 항상 최신 상태를 읽기 위한 패턴이다.
   */
  const displayZoomPercentRef = React.useRef(displayZoomPercent);
  displayZoomPercentRef.current = displayZoomPercent;

  const handleCtrlWheel = React.useCallback((e: WheelEvent): void => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();

    const scrollContainer = previewScrollRef.current;
    if (!scrollContainer) return;

    const oldScale = displayZoomPercentRef.current / 100;
    if (oldScale <= 0) return;

    const delta = e.deltaY > 0 ? -ZOOM_WHEEL_STEP : ZOOM_WHEEL_STEP;
    const nextZoom = Math.max(ZOOM_SLIDER_MIN, Math.min(ZOOM_SLIDER_MAX, displayZoomPercentRef.current + delta));
    const nextScale = nextZoom / 100;
    if (nextScale === oldScale) return;

    const scrollRect = scrollContainer.getBoundingClientRect();
    const mouseX = e.clientX - scrollRect.left;
    const mouseY = e.clientY - scrollRect.top;

    const docPxX = (scrollContainer.scrollLeft + mouseX - SCROLL_CONTAINER_PAD) / oldScale;
    const docPxY = (scrollContainer.scrollTop + mouseY - SCROLL_CONTAINER_PAD) / oldScale;

    zoomAnchorRef.current = { docPxX, docPxY, mouseX, mouseY };
    setCustomZoom(nextZoom);
    setZoomMode('custom');
    setPendingZoomScale(nextScale);
  }, [previewScrollRef]);

  React.useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.addEventListener('wheel', handleCtrlWheel, { passive: false });
    return () => {
      root.removeEventListener('wheel', handleCtrlWheel);
    };
  }, [resourcesReady, handleCtrlWheel, rootRef]);

  React.useEffect(() => {
    if (!resourcesReady) return;
    const element = previewRef.current;
    if (!element) return;

    const updateSize = (): void => {
      const rect = element.getBoundingClientRect();
      setPreviewContainerSize({ width: rect.width, height: rect.height });
    };

    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => { observer.disconnect(); };
  }, [resourcesReady, previewRef]);

  /**
   * Ctrl+휠 줌 직후 마우스 커서가 가리키던 문서 픽셀 좌표가 동일한 화면 위치에
   * 머무르도록 스크롤을 보정한다. `handleCtrlWheel`에서 `pendingZoomScale`와
   * `zoomAnchorRef`를 세팅하면, 다음 렌더(paint 전 `useLayoutEffect`)에서
   * `previewScale`이 반영된 스크롤 컨테이너 크기 기준으로 scrollLeft/scrollTop을
   * 재계산한다. 깜빡임 없이 한 프레임에 보정이 완료된다.
   */
  React.useLayoutEffect(() => {
    const scrollContainer = previewScrollRef.current;
    const anchor = zoomAnchorRef.current;
    if (scrollContainer === null || anchor === null || pendingZoomScale === null) {
      setPendingZoomScale(null);
      return;
    }
    const newScale = pendingZoomScale;
    scrollContainer.scrollLeft = anchor.docPxX * newScale + SCROLL_CONTAINER_PAD - anchor.mouseX;
    scrollContainer.scrollTop = anchor.docPxY * newScale + SCROLL_CONTAINER_PAD - anchor.mouseY;
    zoomAnchorRef.current = null;
    setPendingZoomScale(null);
  }, [pendingZoomScale, previewScale, previewScrollRef]);

  const handlePanMouseDown = React.useCallback((e: React.MouseEvent): void => {
    if (e.button !== 1) return;
    const container = previewScrollRef.current;
    if (!container) return;
    e.preventDefault();
    setIsPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      scrollLeft: container.scrollLeft,
      scrollTop: container.scrollTop,
    };
    const onMove = (ev: MouseEvent): void => {
      if (!panStartRef.current) return;
      container.scrollLeft = panStartRef.current.scrollLeft - (ev.clientX - panStartRef.current.x);
      container.scrollTop = panStartRef.current.scrollTop - (ev.clientY - panStartRef.current.y);
    };
    const onUp = (): void => {
      setIsPanning(false);
      panStartRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [previewScrollRef]);

  return {
    zoomMode,
    setZoomMode,
    customZoom,
    setCustomZoom,
    previewScale,
    displayZoomPercent,
    autoFitScale,
    widthFitScale,
    handlePanMouseDown,
    isPanning,
  };
};