/**
 * 페이지 사양/스타일 다이얼로그가 공유하는 폰트·색상 옵션 로더.
 *
 * `PageAddDialog`·`TextStyleDialog`의 `fetchApi('/code/font-info?isUse=true')` ·
 * `fetchApi('/code/color-info?isUse=true')` 로딩 로직을 한 곳으로 모은 커스텀
 * 훅이다. PageSettingDialog·PageStructDialog는 기본값 선정 등 추가 로직을
 * 가지므로 자체 로딩을 유지한다.
 *
 * 옵션은 다이얼로그가 열릴 때만 로드하며, 다이얼로그가 닫히거나 언마운트되면
 * 늦게 도착한 응답을 무시한다. 로딩 실패는 조용히 무시한다 — 옵션이 비어 있으면
 * `TextStylePanel`이 Select를 비활성 상태로 렌더링한다.
 */
import * as React from 'react';
import { fetchApi } from '@publix/core';
import type { FontInfoListResponse, ColorInfoListResponse } from '@publix/dto';
import type { ColorOption, FontOption } from '@/components/editor/text-style-panel';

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
  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;

    void fetchApi<FontInfoListResponse>('/code/font-info?isUse=true')
      .then((data) => {
        if (!cancelled && data) {
          setFontOptions(data.items.map((font) => ({ name: font.name })));
        }
      })
      .catch(() => { /* 옵션 로드 실패는 무시 */ });

    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (!cancelled && data) {
          setColorOptions(data.items.map((color) => ({
            name: color.name,
            cyan: color.cyan,
            magenta: color.magenta,
            yellow: color.yellow,
            black: color.black,
          })));
        }
      })
      .catch(() => { /* 옵션 로드 실패는 무시 */ });

    return () => { cancelled = true; };
  }, [open]);

  return { fontOptions, colorOptions };
};
