import * as React from 'react';
import {
  DEFAULT_PARAGRAPH_STYLE_SETTING,
  DEFAULT_TEXT_STYLE_SETTING,
  type PartialParagraphStyle,
  type PartialTextStyle,
  type ParagraphStyleSetting,
  type TextStyleSetting,
} from './text-style';
import { sanitizePartialStyle } from '../util/layout-editor-utils';

export type StyleDraftInitial = {
  styleName?: string | undefined;
  textStyle: PartialTextStyle;
  paragraphStyle: PartialParagraphStyle;
};

export type UseStyleDraftStateOptions = {
  /** 초기 스타일 (다이얼로그 열림 시 reset으로 갱신) */
  initial: StyleDraftInitial;
};

export type SubmittedStyleResult = {
  styleName: string | null;
  textStyle: TextStyleSetting;
  paragraphStyle: ParagraphStyleSetting;
};

export type UseStyleDraftStateResult = {
  styleName: string | undefined;
  textStyle: PartialTextStyle;
  paragraphStyle: PartialParagraphStyle;
  /** 명명 스타일이 지정된 상태에서 로컬 오버라이드가 존재하는지 여부 */
  hasOverrides: boolean;
  setStyleName: (name: string | undefined) => void;
  patchTextStyle: (patch: PartialTextStyle) => void;
  patchParagraphStyle: (patch: PartialParagraphStyle) => void;
  clearOverrides: () => void;
  reset: (next: StyleDraftInitial) => void;
  /** 확정/저장용 정규화 결과 반환 (styleName 지정 시 기본값 25키 덮어쓰기 방지) */
  toSubmittedStyles: () => SubmittedStyleResult;
};

export const applyStylePatch = <T extends Record<string, unknown>>(
  prev: T,
  patch: Partial<T>,
): T => {
  const next: Record<string, unknown> = { ...prev };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }
  return next as T;
};

/**
 * 페이지 설정·지면구조 등 다이얼로그에서 25개 개별 useState를 대체하는 스타일 드래프트 상태 훅.
 * 명명 스타일(`styleName`) 선택 시 기본값 25키가 스타일을 가리지 않도록 오버라이드만 유지한다.
 */
export const useStyleDraftState = ({
  initial,
}: UseStyleDraftStateOptions): UseStyleDraftStateResult => {
  const [styleName, setStyleNameState] = React.useState<string | undefined>(initial.styleName);
  const [textStyle, setTextStyle] = React.useState<PartialTextStyle>(() => ({ ...initial.textStyle }));
  const [paragraphStyle, setParagraphStyle] = React.useState<PartialParagraphStyle>(() => ({ ...initial.paragraphStyle }));

  const hasOverrides = React.useMemo((): boolean => {
    if (!styleName) return false;
    const cleanTs = sanitizePartialStyle(textStyle as Record<string, unknown>);
    const cleanPs = sanitizePartialStyle(paragraphStyle as Record<string, unknown>);
    return (
      (cleanTs !== undefined && Object.keys(cleanTs).length > 0) ||
      (cleanPs !== undefined && Object.keys(cleanPs).length > 0)
    );
  }, [styleName, textStyle, paragraphStyle]);

  const setStyleName = React.useCallback((nextName: string | undefined): void => {
    const normalized = nextName && nextName.trim().length > 0 ? nextName.trim() : undefined;
    if (normalized !== undefined && styleName === undefined) {
      // [스타일없음] → 명명 스타일 전환 시 기존 기본값 25키를 비워 명명 스타일이 즉시 반영되게 한다.
      setTextStyle({});
      setParagraphStyle({});
    } else if (normalized === undefined && styleName !== undefined) {
      // 명명 스타일 → [스타일없음] 복귀 시 빈 필드를 기본값으로 채운다.
      setTextStyle((prevTs) => ({ ...DEFAULT_TEXT_STYLE_SETTING, ...sanitizePartialStyle(prevTs as Record<string, unknown>) }));
      setParagraphStyle((prevPs) => ({ ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...sanitizePartialStyle(prevPs as Record<string, unknown>) }));
    }
    setStyleNameState(normalized);
  }, [styleName]);

  const patchTextStyle = React.useCallback((patch: PartialTextStyle): void => {
    setTextStyle((prev) => applyStylePatch(prev as Record<string, unknown>, patch as Record<string, unknown>) as PartialTextStyle);
  }, []);

  const patchParagraphStyle = React.useCallback((patch: PartialParagraphStyle): void => {
    setParagraphStyle((prev) => applyStylePatch(prev as Record<string, unknown>, patch as Record<string, unknown>) as PartialParagraphStyle);
  }, []);

  const clearOverrides = React.useCallback((): void => {
    setTextStyle({});
    setParagraphStyle({});
  }, []);

  const reset = React.useCallback((next: StyleDraftInitial): void => {
    const normalized = next.styleName && next.styleName.trim().length > 0 ? next.styleName.trim() : undefined;
    setStyleNameState(normalized);
    setTextStyle({ ...next.textStyle });
    setParagraphStyle({ ...next.paragraphStyle });
  }, []);

  const toSubmittedStyles = React.useCallback((): SubmittedStyleResult => {
    const cleanTs = sanitizePartialStyle(textStyle as Record<string, unknown>) as PartialTextStyle | undefined;
    const cleanPs = sanitizePartialStyle(paragraphStyle as Record<string, unknown>) as PartialParagraphStyle | undefined;
    if (styleName !== undefined) {
      return {
        styleName,
        textStyle: (cleanTs ?? {}) as TextStyleSetting,
        paragraphStyle: (cleanPs ?? {}) as ParagraphStyleSetting,
      };
    }
    return {
      styleName: null,
      textStyle: { ...DEFAULT_TEXT_STYLE_SETTING, ...cleanTs } as TextStyleSetting,
      paragraphStyle: { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...cleanPs } as ParagraphStyleSetting,
    };
  }, [styleName, textStyle, paragraphStyle]);

  return {
    styleName,
    textStyle,
    paragraphStyle,
    hasOverrides,
    setStyleName,
    patchTextStyle,
    patchParagraphStyle,
    clearOverrides,
    reset,
    toSubmittedStyles,
  };
};
