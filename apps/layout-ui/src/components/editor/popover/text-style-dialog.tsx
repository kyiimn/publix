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

type ParagraphTypingState = {
  lineGap: number | null;
};

const extractTextTypingState = (prop: PartialTextStyle | undefined): TextTypingState => ({
  fontSize: prop?.fontSize ?? null,
  letterSpacing: prop?.letterSpacing != null ? prop.letterSpacing * 100 : null,
  widthRatio: prop?.widthRatio != null ? prop.widthRatio * 100 : null,
  spaceRatio: prop?.spaceRatio != null ? prop.spaceRatio * 100 : null,
  indent: prop?.indent != null ? prop.indent * 100 : null,
});

const extractParagraphTypingState = (prop: PartialParagraphStyle | undefined): ParagraphTypingState => ({
  lineGap: prop?.lineGap != null ? prop.lineGap * 100 : null,
});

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
 * letterSpacing, widthRatio, spaceRatio, lineGap은 UI에서 퍼센트(×100)로 표시되며,
 * 적용 시 1/100로 환원한다.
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
    extractTextTypingState(textStyleProp),
  );
  const [paragraphTypingState, setParagraphTypingState] = React.useState<ParagraphTypingState>(() =>
    extractParagraphTypingState(paragraphStyleProp),
  );
  // Select 컨트롤 상태 (fontFamily, fontWeight, fontStyle, color, textAlign, verticalAlign)
  const [localTextStyle, setLocalTextStyle] = React.useState<PartialTextStyle>(() => ({ ...textStyleProp ?? {} }));
  const [localParagraphStyle, setLocalParagraphStyle] = React.useState<PartialParagraphStyle>(() => ({ ...paragraphStyleProp ?? {} }));

  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);
  const prevTextStyleRef = React.useRef(textStyleProp);
  const prevParagraphStyleRef = React.useRef(paragraphStyleProp);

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
    setTextTypingState(extractTextTypingState(textStyleProp));
    setParagraphTypingState(extractParagraphTypingState(paragraphStyleProp));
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
    ...(textTypingState.indent !== null && { indent: textTypingState.indent / 100 }),
  };
  const paragraphTypingValue: PartialParagraphStyle = {
    ...(paragraphTypingState.lineGap !== null && { lineGap: paragraphTypingState.lineGap / 100 }),
  };

  // ── 확인: 로컬 편집 상태를 부모에 일괄 반영 ──
  const handleConfirm = React.useCallback((): void => {
    // undefined 필드를 제거한 부분 스타일을 생성하여 적용
    const textPatch: PartialTextStyle = {};
    const paragraphPatch: PartialParagraphStyle = {};

    // UnitInput 필드: null이면 건너뛰고, 값이 있으면 변환하여 적용
    if (textTypingState.fontSize !== null) {
      textPatch.fontSize = Math.max(1, textTypingState.fontSize);
    }
    if (textTypingState.letterSpacing !== null) {
      textPatch.letterSpacing = textTypingState.letterSpacing / 100;
    }
    if (textTypingState.widthRatio !== null) {
      textPatch.widthRatio = Math.max(10, Math.min(200, textTypingState.widthRatio)) / 100;
    }
    if (textTypingState.spaceRatio !== null) {
      textPatch.spaceRatio = Math.max(5, Math.min(100, textTypingState.spaceRatio)) / 100;
    }
    if (textTypingState.indent !== null) {
      textPatch.indent = Math.max(0, Math.min(100, textTypingState.indent)) / 100;
    }
    if (paragraphTypingState.lineGap !== null) {
      paragraphPatch.lineGap = Math.max(50, Math.min(300, paragraphTypingState.lineGap)) / 100;
    }

    // Select/toggle 필드: undefined가 아니면 적용 (undefined는 "일치하지 않음"이므로 건너뛰기)
    if (localTextStyle.fontFamily !== undefined) textPatch.fontFamily = localTextStyle.fontFamily || undefined;
    if (localTextStyle.fontWeight !== undefined) textPatch.fontWeight = localTextStyle.fontWeight;
    if (localTextStyle.fontStyle !== undefined) textPatch.fontStyle = localTextStyle.fontStyle;
    if (localTextStyle.color !== undefined) textPatch.color = localTextStyle.color || undefined;

    if (localParagraphStyle.textAlign !== undefined) paragraphPatch.textAlign = localParagraphStyle.textAlign;
    if (localParagraphStyle.verticalAlign !== undefined) paragraphPatch.verticalAlign = localParagraphStyle.verticalAlign;
    if (localParagraphStyle.hangingPunctuation !== undefined) {
      paragraphPatch.hangingPunctuation = localParagraphStyle.hangingPunctuation;
    }

    // lineGap은 이미 위에서 처리됨

    if (Object.keys(textPatch).length > 0) {
      onTextStyleChange(textPatch);
    }
    if (Object.keys(paragraphPatch).length > 0) {
      onParagraphStyleChange(paragraphPatch);
    }

    onOpenChange(false);
  }, [textTypingState, paragraphTypingState, localTextStyle, localParagraphStyle, onTextStyleChange, onParagraphStyleChange, onOpenChange]);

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
          paragraphStyle={{ ...localParagraphStyle, ...paragraphTypingValue }}
          onTextStyleChange={(patch) => {
            setLocalTextStyle((prev) => ({ ...prev, ...patch }));
            setTextTypingState((prev) => ({
              ...prev,
              ...(patch.fontSize !== undefined && { fontSize: patch.fontSize }),
              ...(patch.letterSpacing !== undefined && { letterSpacing: patch.letterSpacing * 100 }),
              ...(patch.widthRatio !== undefined && { widthRatio: patch.widthRatio * 100 }),
              ...(patch.spaceRatio !== undefined && { spaceRatio: patch.spaceRatio * 100 }),
              ...(patch.indent !== undefined && { indent: patch.indent * 100 }),
            }));
          }}
          onParagraphStyleChange={(patch) => {
            setLocalParagraphStyle((prev) => ({ ...prev, ...patch }));
            setParagraphTypingState((prev) => ({
              ...prev,
              ...(patch.lineGap !== undefined && { lineGap: patch.lineGap * 100 }),
            }));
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