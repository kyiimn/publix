import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { fetchApi } from '@/lib/api';
import type { FontInfoListResponse, ColorInfoListResponse } from '@paper-gen/dto';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import { TextStylePanel } from '@/components/editor/text-style-panel';
import type { FontOption, ColorOption } from '@/components/editor/text-style-panel';

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

type TextTypingState = {
  fontSize: number | null;
  letterSpacing: number | null;
  widthRatio: number | null;
  spaceRatio: number | null;
  indent: number | null;
};

/**
 * prop에서 시드된 초기 필드값 맵. 확인(Confirm) 시 "사용자가 실제로 변경한
 * 필드만 patch에 담기 위한 비교 기준"으로 사용된다.
 *
 * 패널의 `undefined` emit은 "선택안함"(오버라이드 제거) 의미이므로 시드 시점에
 * 필드가 아예 없었던 경우와 구분해야 한다 — hasOwn 판정으로 구분한다.
 */
type SeededFieldMap = Record<string, unknown>;

const extractTextTypingState = (prop: PartialTextStyle | undefined, paragraphProp: PartialParagraphStyle | undefined): TextTypingState => ({
  fontSize: prop?.fontSize ?? null,
  letterSpacing: prop?.letterSpacing != null ? prop.letterSpacing * 100 : null,
  widthRatio: prop?.widthRatio != null ? prop.widthRatio * 100 : null,
  spaceRatio: prop?.spaceRatio != null ? prop.spaceRatio * 100 : null,
  indent: paragraphProp?.indent != null ? paragraphProp.indent * 100 : null,
});

/**
 * prop 스타일을 필드값 맵으로 평탄화한다. prop에 필드가 없으면 맵에 키 자체가
 * 없으므로 `Object.hasOwn`으로 "시드 안 됨"을 판정할 수 있다.
 */
const extractSeededFields = (prop: PartialTextStyle | ParagraphStyle | undefined): SeededFieldMap =>
  prop === undefined ? {} : { ...prop };

export type TextStyleDialogProps = {
  /** 선택된 단락 박스들의 병합된 텍스트 스타일. undefined면 텍스트 스타일 필드 비활성화. */
  textStyle: PartialTextStyle | undefined;
  /** 확인 시 텍스트 스타일 변경을 일괄 적용할 콜백. */
  onTextStyleChange: (style: PartialTextStyle) => void;
  /** 선택된 단락 박스들의 병합된 단락 스타일. undefined면 단락 스타일 필드 비활성화. */
  paragraphStyle: PartialParagraphStyle | undefined;
  /** 확인 시 단락 스타일 변경을 일괄 적용할 콜백. */
  onParagraphStyleChange: (style: PartialParagraphStyle) => void;
  /**
   * 현재 선택된 박스 중 paragraph를 포함한 박스 개수.
   * 1개일 때 "선택안함" 옵션을 숨긴다.
   */
  paragraphBoxCount: number;
  /** Dialog 열림 상태. */
  open: boolean;
  /** Dialog 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /**
   * 선택 대상의 고유 키. 선택 대상이 바뀌거나 다이얼로그가 열릴 때
   * 로컬 상태를 prop과 동기화하는 데 사용된다.
   */
  selectionKey: string;
};

/**
 * 글자/단락 스타일 편집 Dialog.
 *
 * 기존 TextStylePopover와 달리 즉시 반영하지 않고 확인 버튼을 통해 일괄 반영한다.
 * 멀티 선택 시 일치하지 않는 필드는 undefined로 표시되며,
 * 확인 시 undefined인 필드는 제외하고 적용한다.
 *
 * UnitInput 필드의 단위 변환(fontSize/lineGap/letterSpacing)은 TextStylePanel이
 * UnitContext로 내부 처리한다. 이 다이얼로그는 엔진 저장값만 다룬다 —
 * lineGap은 `localParagraphStyle`의 `{ lineGap, lineGapMode }` 쌍으로 보존되며
 * (크로스 도메인 설정 시 mode가 함께 변경된다), 확인 시 그대로 patch에 담는다.
 * widthRatio/spaceRatio/letterSpacing의 ×100 percent 표시는 종래 유지다. indent는
 * ParagraphStyle 소속으로 문단 prop에서 시드된다.
 *
 * @param props - {@link TextStyleDialogProps}
 * @returns Dialog React 요소
 */
export function TextStyleDialog({
  textStyle: textStyleProp,
  onTextStyleChange,
  paragraphStyle: paragraphStyleProp,
  onParagraphStyleChange,
  paragraphBoxCount,
  open,
  onOpenChange,
  selectionKey,
}: TextStyleDialogProps): React.ReactElement {
  const textStyleDisabled = textStyleProp === undefined;
  const paragraphStyleDisabled = paragraphStyleProp === undefined;

  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);

  // ── 로컬 편집 상태 (확인 전까지 반영되지 않음) ──
  const [textTypingState, setTextTypingState] = React.useState<TextTypingState>(() =>
    extractTextTypingState(textStyleProp, paragraphStyleProp),
  );
  // Select 컨트롤 상태 (fontFamily, fontWeight, fontStyle, color, textAlign, verticalAlign)
  // + lineGap/lineGapMode — 엔진 저장값 쌍으로 보존 (단위 변환은 패널이 담당)
  const [localTextStyle, setLocalTextStyle] = React.useState<PartialTextStyle>(() => ({ ...textStyleProp ?? {} }));
  const [localParagraphStyle, setLocalParagraphStyle] = React.useState<PartialParagraphStyle>(() => ({ ...paragraphStyleProp ?? {} }));

  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);
  const prevTextStyleRef = React.useRef(textStyleProp);
  const prevParagraphStyleRef = React.useRef(paragraphStyleProp);
  // 시드 시점의 prop 필드값. 확인 시 "변경된 필드만" 판정하는 비교 기준.
  const seededTextFieldsRef = React.useRef<SeededFieldMap>({});
  const seededParagraphFieldsRef = React.useRef<SeededFieldMap>({});

  // Dialog가 열리거나 선택 대상이 바뀌거나 prop 스타일이 바뀔 때 prop → local state 동기화
  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    const textStyleChanged = prevTextStyleRef.current !== textStyleProp;
    const paragraphStyleChanged = prevParagraphStyleRef.current !== paragraphStyleProp;
    if (!openChanged && !keyChanged && !textStyleChanged && !paragraphStyleChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    prevTextStyleRef.current = textStyleProp;
    prevParagraphStyleRef.current = paragraphStyleProp;
    seededTextFieldsRef.current = extractSeededFields(textStyleProp);
    seededParagraphFieldsRef.current = extractSeededFields(paragraphStyleProp);
    setTextTypingState(extractTextTypingState(textStyleProp, paragraphStyleProp));
    setLocalTextStyle({ ...textStyleProp ?? {} });
    setLocalParagraphStyle({ ...paragraphStyleProp ?? {} });
  }, [open, selectionKey, textStyleProp, paragraphStyleProp]);

  // Dialog가 열릴 때 폰트/컬러 옵션을 가져온다.
  React.useEffect(() => {
    if (!open) return;

    void fetchApi<FontInfoListResponse>('/code/font-info?isUse=true')
      .then((data) => {
        if (data) {
          setFontOptions(data.items.map((f) => ({ name: f.name })));
        }
      })
      .catch(() => { });

    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (data) {
          setColorOptions(data.items.map((c) => ({ name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black })));
        }
      })
      .catch(() => { });
  }, [open]);

  const textTypingValue: PartialTextStyle = {
    ...(textTypingState.fontSize !== null && { fontSize: textTypingState.fontSize }),
    ...(textTypingState.letterSpacing !== null && { letterSpacing: textTypingState.letterSpacing / 100 }),
    ...(textTypingState.widthRatio !== null && { widthRatio: textTypingState.widthRatio / 100 }),
    ...(textTypingState.spaceRatio !== null && { spaceRatio: textTypingState.spaceRatio / 100 }),
  };
  const indentTypingValue: PartialParagraphStyle = {
    ...(textTypingState.indent !== null && { indent: textTypingState.indent / 100 }),
  };

  // ── 확인: 사용자가 실제로 변경한 필드만 patch로 전송 ──
  // 시드된 전체 스타일을 patch로 보내면 엔진이 patch 필드를 모든 인라인 런에
  // 스탬프하여, 사용자가 건드리지 않은 인라인 오버라이드가 파괴된다.
  const handleConfirm = React.useCallback((): void => {
    const seeded = seededTextFieldsRef.current;
    const seededParagraph = seededParagraphFieldsRef.current;
    const textPatch: PartialTextStyle = {};
    const paragraphPatch: PartialParagraphStyle = {};

    const collectTextDelta = (field: string, next: string | number | boolean | undefined): void => {
      if (seeded[field] === next) return;
      (textPatch as Record<string, string | number | boolean | undefined>)[field] = next;
    };

    const collectParagraphDelta = (field: string, next: unknown): void => {
      if (seededParagraph[field] === next) return;
      (paragraphPatch as Record<string, unknown>)[field] = next;
    };
    // UnitInput 필드: null은 "편집 안 함" — 시드값이 있었는데 비워두면 오버라이드 제거(undefined)
    if (textTypingState.fontSize !== null) {
      collectTextDelta('fontSize', Math.max(1, textTypingState.fontSize));
    } else if (Object.hasOwn(seeded, 'fontSize')) {
      textPatch.fontSize = undefined;
    }
    if (textTypingState.letterSpacing !== null) {
      collectTextDelta('letterSpacing', textTypingState.letterSpacing / 100);
    } else if (Object.hasOwn(seeded, 'letterSpacing')) {
      textPatch.letterSpacing = undefined;
    }
    if (textTypingState.widthRatio !== null) {
      collectTextDelta('widthRatio', Math.max(10, Math.min(200, textTypingState.widthRatio)) / 100);
    } else if (Object.hasOwn(seeded, 'widthRatio')) {
      textPatch.widthRatio = undefined;
    }
    if (textTypingState.spaceRatio !== null) {
      collectTextDelta('spaceRatio', Math.max(5, Math.min(100, textTypingState.spaceRatio)) / 100);
    } else if (Object.hasOwn(seeded, 'spaceRatio')) {
      textPatch.spaceRatio = undefined;
    }
    if (textTypingState.indent !== null) {
      collectParagraphDelta('indent', Math.max(0, Math.min(100, textTypingState.indent)) / 100);
    } else if (Object.hasOwn(seededParagraph, 'indent')) {
      paragraphPatch.indent = undefined;
    }

    // Select/toggle 필드: 패널이 emit한 값 그대로 — undefined는 "선택안함"(오버라이드 제거)
    collectTextDelta('fontFamily', localTextStyle.fontFamily);
    collectTextDelta('fontWeight', localTextStyle.fontWeight);
    collectTextDelta('fontStyle', localTextStyle.fontStyle);
    collectTextDelta('color', localTextStyle.color);
    collectTextDelta('underline', localTextStyle.underline);
    collectTextDelta('underlineColor', localTextStyle.underlineColor);
    collectTextDelta('breakline', localTextStyle.breakline);
    collectTextDelta('breaklineColor', localTextStyle.breaklineColor);
    collectTextDelta('outline', localTextStyle.outline);
    collectTextDelta('outlineColor', localTextStyle.outlineColor);

    // lineGap/lineGapMode — 패널이 UnitContext로 변환해 엔진값 쌍으로 저장한 것을 그대로 적용
    collectParagraphDelta('lineGap', localParagraphStyle.lineGap);
    collectParagraphDelta('lineGapMode', localParagraphStyle.lineGapMode);
    collectParagraphDelta('textAlign', localParagraphStyle.textAlign);
    collectParagraphDelta('verticalAlign', localParagraphStyle.verticalAlign);
    collectParagraphDelta('hangingPunctuation', localParagraphStyle.hangingPunctuation);
    collectParagraphDelta('wordWrap', localParagraphStyle.wordWrap);

    if (Object.keys(textPatch).length > 0) {
      onTextStyleChange(textPatch);
    }
    if (Object.keys(paragraphPatch).length > 0) {
      onParagraphStyleChange(paragraphPatch);
    }

    onOpenChange(false);
  }, [textTypingState, localTextStyle, localParagraphStyle, indentTypingValue, onTextStyleChange, onParagraphStyleChange, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="max-w-80 max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            텍스트 속성
          </DialogTitle>
        </DialogHeader>
        <TextStylePanel
          textStyle={{ ...localTextStyle, ...textTypingValue }}
          paragraphStyle={{ ...localParagraphStyle, ...indentTypingValue }}
          decorationSeed={{
            underline: textStyleProp?.underline,
            breakline: textStyleProp?.breakline,
            outline: textStyleProp?.outline,
          }}
          onTextStyleChange={(patch) => {
            setLocalTextStyle((prev) => ({ ...prev, ...patch }));
            setTextTypingState((prev) => ({
              ...prev,
              // fontSize=엔진값 그대로, letterSpacing/widthRatio/spaceRatio=percent 저장
              ...(patch.fontSize !== undefined && { fontSize: patch.fontSize }),
              ...(patch.letterSpacing !== undefined && { letterSpacing: patch.letterSpacing * 100 }),
              ...(patch.widthRatio !== undefined && { widthRatio: patch.widthRatio * 100 }),
              ...(patch.spaceRatio !== undefined && { spaceRatio: patch.spaceRatio * 100 }),
            }));
          }}
          onParagraphStyleChange={(patch) => {
            setLocalParagraphStyle((prev) => ({ ...prev, ...patch }));
          }}
          fontOptions={fontOptions}
          colorOptions={colorOptions}
          disabled={textStyleDisabled}
          paragraphDisabled={paragraphStyleDisabled}
        />

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button onClick={handleConfirm}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}