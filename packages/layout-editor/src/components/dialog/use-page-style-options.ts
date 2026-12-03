/**
 * 페이지 사양/스타일 다이얼로그가 공유하는 폰트·색상 옵션 로더.
 *
 * `PageAddDialog`·`TextStyleDialog`가 `EditorResourceRegistry`에 등록된
 * 호스트 글꼴·색상 로더를 통해 옵션을 조회하는 커스텀 훅이다.
 *
 * 옵션은 다이얼로그가 열릴 때만 로드하며, 다이얼로그가 닫히거나 언마운트되면
 * 늦게 도착한 응답을 무시한다. 로딩 실패는 조용히 무시한다 — 옵션이 비어 있으면
 * `TextStyleCategoryEditor`가 Select를 비활성 상태로 렌더링한다.
 */
import * as React from 'react';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import { useDocumentResources } from '../../contexts';
import type { ColorOption, FontOption } from '../text-style/text-style';

/** 페이지 스타일 다이얼로그가 소비하는 폰트/색상 옵션 묶음. */
export type PageStyleOptions = {
  /** 사용 중인 글꼴 목록. */
  fontOptions: FontOption[];
  /** 사용 중인 CMYK 색상 목록. */
  colorOptions: ColorOption[];
};

/**
 * 폰트/색상 옵션을 로드한다.
 *
 * @param open - 다이얼로그 열림 여부. `true`가 될 때 로드를 시작한다.
 * @returns 로드된 `fontOptions`·`colorOptions` (초기에는 빈 배열)
 * @throws 이 훅은 예외를 던지지 않는다 — 네트워크 실패는 무시된다.
 *
 * @example
 * const { fontOptions, colorOptions } = usePageStyleOptions(open);
 */
export const usePageStyleOptions = (open: boolean): PageStyleOptions => {
  const docResources = useDocumentResources();
  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [fallbackColorOptions, setFallbackColorOptions] = React.useState<ColorOption[]>([]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;

    void EditorResourceRegistry.loadFonts()
      .then((items) => {
        if (!cancelled) {
          setFontOptions(items);
        }
      })
      .catch(() => { /* 옵션 로드 실패는 무시 */ });

    if (!docResources.hasDocumentContext) {
      void EditorResourceRegistry.loadColors()
        .then((items) => {
          if (!cancelled) {
            setFallbackColorOptions(items);
          }
        })
        .catch(() => { /* 옵션 로드 실패는 무시 */ });
    }

    return () => { cancelled = true; };
  }, [open, docResources.hasDocumentContext]);

  return {
    fontOptions,
    colorOptions: docResources.hasDocumentContext ? docResources.colorOptions : fallbackColorOptions,
  };
};
