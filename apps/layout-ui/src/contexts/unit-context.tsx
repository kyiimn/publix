/**
 * UnitContext — 업체별 조판 단위 컨텍스트.
 *
 * 엔진(`layout-element`)과 UI 사이의 단위 변환 계층. UI는 이 컨텍스트가
 * 제공하는 레이블과 변환 함수만 사용하고, 엔진 저장값(mm·em·lineGap+mode)을
 * 직접 다루지 않는다.
 *
 * - `companyUid`를 prop으로 받아 업체별 단위 설정을 조회한다.
 *   현재는 하드코딩 스텁(`getCompanyUnitConfig`)이며, 추후 API 로딩으로 교체한다.
 * - 관리자/지면계획/지면편집/광고지면편집/dev-playground route에 마운트된다.
 * - 변환 수학은 `src/lib/units.ts`(순수 함수)가 단일 소스이고,
 *   이 컨텍스트는 업체 설정을 바인딩한 얇은 래퍼다.
 *
 * @example
 * ```tsx
 * function FontSizeField({ style }: { style: TextStyle }): React.ReactElement {
 *   const { labels, fontSizeToUi, fontSizeToStyle } = useUnits();
 *   return (
 *     <UnitInput
 *       value={style.fontSize != null ? fontSizeToUi(style.fontSize) : null}
 *       unit={labels.fontSize}
 *       onChange={(e) => {
 *         const v = e.target.value;
 *         if (v !== '') setStyle({ fontSize: fontSizeToStyle(Number(v)) });
 *       }}
 *     />
 *   );
 * }
 * ```
 */
import * as React from 'react';
import type { LineGapMode } from 'layout-element/react';
import { fetchApi, ApiError } from '@/lib/api';
import { createLogger } from '@paper-gen/core';
import type { CompanyUnitConfig, LineGapStyleValue } from '@/lib/units';
import type { UnitInfoResponse } from '@paper-gen/dto';
import {
  getUnitLabel,
  convertFontSizeToUi,
  convertFontSizeToStyle,
  convertLineGapToUi,
  convertLineGapToStyle,
  convertLetterSpacingToUi,
  convertLetterSpacingToStyle,
} from '@/lib/units';

const logger = createLogger('UnitContext');

export type UnitContextValue = {
  /** 업체별 단위 설정 */
  units: CompanyUnitConfig;
  /**
   * 업체 단위 설정을 다시 불러온다.
   * 관리자가 단위 설정을 변경한 후 호출해 변경값을 반영한다.
   * 404(최초 상태) 및 기타 오류는 기본값(mm/%/%)으로 폴백하며 throw하지 않는다.
   *
   * @returns 로딩 완료 시 resolve
   */
  reload: () => Promise<void>;
  /** UI 표시용 단위 레이블 — { fontSize: 'Q', lineGap: '%', letterSpacing: '%' } */
  labels: {
    fontSize: string;
    lineGap: string;
    letterSpacing: string;
  };

  // ── Style → UI (엔진 값 → 표시 값) ──

  /**
   * 글자크기 엔진값(mm)을 업체 표시 단위 값으로 변환한다.
   *
   * @param styleValueMm - 엔진 저장 글자크기 (mm)
   * @returns UI 표시 값
   */
  fontSizeToUi: (styleValueMm: number) => number;

  /**
   * 행간 엔진값을 업체 표시 단위 값으로 변환한다.
   * 크로스 도메인(스타일 ratio ↔ 업체 fixed 계열) 시 fontSizeMm을 경유해 환산한다.
   *
   * @param lineGap - 엔진 저장 행간 값
   * @param lineGapMode - 엔진 저장 행간 계산 모드
   * @param fontSizeMm - 기준 글자크기 (mm)
   * @returns UI 표시 값
   */
  lineGapToUi: (lineGap: number, lineGapMode: LineGapMode, fontSizeMm: number) => number;

  /**
   * 자간 엔진값(em)을 업체 표시 단위 값으로 변환한다.
   *
   * @param styleValueEm - 엔진 저장 자간
   * @returns UI 표시 값
   */
  letterSpacingToUi: (styleValueEm: number) => number;

  // ── UI → Style (표시 값 → 엔진 값) ──

  /**
   * UI 입력 글자크기를 엔진값(mm)으로 변환한다.
   *
   * @param uiValue - UI 입력 값
   * @returns 엔진 저장 글자크기 (mm)
   */
  fontSizeToStyle: (uiValue: number) => number;

  /**
   * UI 입력 행간 값을 엔진값으로 변환한다. 모드는 단위가 유일하게 결정한다
   * (H·pt·mm → fixed, % → ratio). ratio 스타일에 fixed 계열 단위를 입력하면
   * `'fixed'`로 전환되어 저장된다.
   *
   * @param uiValue - UI 입력 값
   * @returns 엔진 저장 행간 값 + 모드
   */
  lineGapToStyle: (uiValue: number) => LineGapStyleValue;

  /**
   * UI 입력 자간 값을 엔진값(em)으로 변환한다.
   *
   * @param uiValue - UI 입력 값
   * @returns 엔진 저장 자간
   */
  letterSpacingToStyle: (uiValue: number) => number;
};

/** @internal */
const UnitContext = React.createContext<UnitContextValue | null>(null);

/**
 * 기본 단위 설정 — `UnitInfo` DB 컬럼 기본값(mm/%/%)과 동일하다.
 * 설정이 없는 업체(404)나 로딩 실패 시 이 값으로 동작한다.
 */
const DEFAULT_COMPANY_UNIT_CONFIG: CompanyUnitConfig = {
  fontSize: 'mm',
  lineGap: 'percent',
  letterSpacing: 'percent',
};

type UnitProviderProps = {
  /** 업체 UID — 업체별 단위 설정 조회에 사용 */
  companyUid: string;
  children: React.ReactNode;
};

/**
 * 업체별 단위 설정을 바인딩해 하위 트리에 제공한다.
 *
 * 관리자/지면계획/지면편집/광고지면편집/dev-playground route layout에서
 * 최상단에 한 번 마운트한다. 라우트 컴포넌트는 `useAuth()`에서
 * `companyUid`를 꺼내 전달한다.
 *
 * 설정 로딩: `GET /admin/unit-info` — 관리자 페이지에서 저장한 업체별 단위.
 * 404(최초 상태)면 DB 컬럼 기본값(mm/%/%)으로 폴백한다. 그 외 네트워크 오류도
 * 기본값으로 폴백해 편집 화면이 막히지 않게 한다.
 *
 * @param props.companyUid - 업체 UID
 * @param props.children - 하위 라우트 트리
 * @returns context provider element
 *
 * @throws {Error} 내부 변환 함수가 유효하지 않은 단위를 받은 경우 (switch exhaustive)
 */
export function UnitProvider({ companyUid, children }: UnitProviderProps): React.ReactElement {
  const [units, setUnits] = React.useState<CompanyUnitConfig>(DEFAULT_COMPANY_UNIT_CONFIG);

  /**
   * 업체 단위 설정을 다시 불러온다.
   * 404(최초 상태) 및 기타 오류는 모두 기본값(mm/%/%)으로 폴백한다.
   *
   * @returns 로딩 완료 시 resolve
   */
  const reloadUnits = React.useCallback(async (): Promise<void> => {
    try {
      const result = await fetchApi<UnitInfoResponse>('/code/unit-info');
      if (!result) return;
      setUnits({
        fontSize: result.fontSize,
        lineGap: result.lineGap,
        letterSpacing: result.letterSpacing,
      });
    } catch (err) {
      // 404(최초 상태) 및 기타 오류 모두 기본값으로 폴백 — 편집 화면은 계속 동작한다.
      setUnits(DEFAULT_COMPANY_UNIT_CONFIG);
      if (!(err instanceof ApiError && err.status === 404)) {
        logger.warn('Failed to load unit info — falling back to defaults', { companyUid, error: err });
      }
    }
  }, [companyUid]);

  React.useEffect(() => {
    if (!companyUid) return;
    let cancelled = false;
    void (async (): Promise<void> => {
      try {
        const result = await fetchApi<UnitInfoResponse>('/code/unit-info');
        if (!cancelled && result) {
          setUnits({
            fontSize: result.fontSize,
            lineGap: result.lineGap,
            letterSpacing: result.letterSpacing,
          });
        }
      } catch (err) {
        // 404(최초 상태) 및 기타 오류 모두 기본값으로 폴백 — 편집 화면은 계속 동작한다.
        if (cancelled) return;
        setUnits(DEFAULT_COMPANY_UNIT_CONFIG);
        if (!(err instanceof ApiError && err.status === 404)) {
          logger.warn('Failed to load unit info — falling back to defaults', { companyUid, error: err });
        }
      }
    })();
    return () => { cancelled = true; };
  }, [companyUid]);

  const value = React.useMemo<UnitContextValue>(
    () => ({
      units,
      reload: reloadUnits,
      labels: {
        fontSize: getUnitLabel(units.fontSize),
        lineGap: getUnitLabel(units.lineGap),
        letterSpacing: getUnitLabel(units.letterSpacing),
      },
      fontSizeToUi: (styleValueMm: number): number => convertFontSizeToUi(styleValueMm, units.fontSize),
      lineGapToUi: (lineGap: number, lineGapMode: LineGapMode, fontSizeMm: number): number =>
        convertLineGapToUi(lineGap, lineGapMode, fontSizeMm, units.lineGap),
      letterSpacingToUi: (styleValueEm: number): number =>
        convertLetterSpacingToUi(styleValueEm, units.letterSpacing),
      fontSizeToStyle: (uiValue: number): number => convertFontSizeToStyle(uiValue, units.fontSize),
      lineGapToStyle: (uiValue: number): LineGapStyleValue => convertLineGapToStyle(uiValue, units.lineGap),
      letterSpacingToStyle: (uiValue: number): number =>
        convertLetterSpacingToStyle(uiValue, units.letterSpacing),
    }),
    [units, reloadUnits],
  );

  return <UnitContext.Provider value={value}>{children}</UnitContext.Provider>;
}

/**
 * 업체별 단위 설정과 변환 함수를 읽는다.
 *
 * @returns `{ units, labels, fontSizeToUi, lineGapToUi, letterSpacingToUi, fontSizeToStyle, lineGapToStyle, letterSpacingToStyle }`
 * @throws {Error} `<UnitProvider>` 외부에서 호출된 경우
 */
export function useUnits(): UnitContextValue {
  const ctx = React.useContext(UnitContext);
  if (!ctx) {
    throw new Error('useUnits must be used within a UnitProvider');
  }
  return ctx;
}