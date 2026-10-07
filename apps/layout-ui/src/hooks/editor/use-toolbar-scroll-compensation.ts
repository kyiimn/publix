import * as React from 'react';

type UseToolbarScrollCompensationOptions = {
  /** 높이 변화를 감지할 상단 툴바 ref. */
  toolbarRef: React.RefObject<HTMLElement | null>;
  /** 보정할 편집 영역 스크롤 컨테이너 ref. */
  scrollRef: React.RefObject<HTMLElement | null>;
};

/**
 * 툴바 높이 변화에 따른 편집 영역 스크롤 보정.
 *
 * 상단 툴바의 조건부 그룹(frame/table/text/image)이 나타나거나 wrap되어
 * 툴바가 N줄로 늘어나면, 아래 편집 영역의 viewport 상단이 그만큼 아래로
 * 밀린다. 이 훅은 ResizeObserver로 툴바 높이 변화(Δ)를 감지하여
 * `scrollRef`의 scrollTop을 Δ만큼 증가시켜, 사용자가 보던 문서 지점이
 * 화면에서 점프하지 않고 그대로 머무르게 한다.
 *
 * 툴바가 줄어들면(Δ<0) 편집 영역이 위로 올라오므로 scrollTop을 그만큼
 * 감소시켜 문서 지점을 유지한다. 감소분이 scrollTop보다 크면 0으로
 * 클램핑된다 (브라우저 기본 동작과 동일).
 *
 * 최초 관찰 시작 시의 높이는 기준값으로만 저장하고 보정하지 않는다.
 * 편집 영역이 좌우 스크롤만 있고 세로 스크롤이 없으면 보정이 필요 없으므로
 * scrollHeight <= clientHeight인 경우 건너뛴다.
 *
 * @param options - {@link UseToolbarScrollCompensationOptions}
 * @returns void
 *
 * @example
 * ```tsx
 * const toolbarRef = React.useRef<HTMLDivElement>(null);
 * const scrollRef = React.useRef<HTMLDivElement>(null);
 * useToolbarScrollCompensation({ toolbarRef, scrollRef });
 * // 툴바가 32px → 64px로 늘어나면 scrollTop += 32 (문서 지점 유지)
 * ```
 */
export function useToolbarScrollCompensation({
  toolbarRef,
  scrollRef,
}: UseToolbarScrollCompensationOptions): void {
  const prevHeightRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    const toolbar = toolbarRef.current;
    const scroll = scrollRef.current;
    if (!toolbar || !scroll) return;
    if (typeof ResizeObserver === 'undefined') return;

    prevHeightRef.current = toolbar.getBoundingClientRect().height;

    const observer = new ResizeObserver((entries): void => {
      for (const entry of entries) {
        const nextHeight = entry.contentRect.height;
        const prev = prevHeightRef.current;
        prevHeightRef.current = nextHeight;
        if (prev == null) return;
        const delta = nextHeight - prev;
        if (delta === 0) return;
        if (scroll.scrollHeight <= scroll.clientHeight) return;
        scroll.scrollTop += delta;
      }
    });
    observer.observe(toolbar);
    return () => {
      observer.disconnect();
      prevHeightRef.current = null;
    };
  }, [toolbarRef, scrollRef]);
}