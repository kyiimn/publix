import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { UnitInput } from '@/components/ui/unit-input';
import { fetchApi } from '@/lib/api';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import type { FontInfoListResponse, ColorInfoListResponse } from '@paper-gen/dto';
import type { TextStyle, ParagraphStyle, TextAlign, VerticalAlign } from 'layout-element/react';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  FormatBold,
  FormatIndentIncrease,
  FormatItalic,
  FormatLineSpacing,
  FormatSize,
  Palette,
  SpaceBar,
  Title,
  VerticalAlignBottom,
  VerticalAlignCenter,
  VerticalAlignTop,
  WidthWide,
} from '@mui/icons-material';
import { FONT_WEIGHT_OPTIONS } from '../text-style';
import { LetterSpacingIcon } from '@/icons';

type FontOption = { name: string };
type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

const NULL_VALUE = '__null__';

const TEXT_ALIGN_OPTIONS: { value: TextAlign; icon: React.ReactElement }[] = [
  { value: 'justify', icon: <FormatAlignJustify fontSize="small" /> },
  { value: 'left', icon: <FormatAlignLeft fontSize="small" /> },
  { value: 'center', icon: <FormatAlignCenter fontSize="small" /> },
  { value: 'right', icon: <FormatAlignRight fontSize="small" /> },
];

const VERTICAL_ALIGN_OPTIONS: { value: VerticalAlign; icon: React.ReactElement }[] = [
  { value: 'top', icon: <VerticalAlignTop fontSize="small" /> },
  { value: 'center', icon: <VerticalAlignCenter fontSize="small" /> },
  { value: 'bottom', icon: <VerticalAlignBottom fontSize="small" /> },
];

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

/**
 * 단일 텍스트 스타일 필드 변경만 담은 객체를 생성한다.
 * 값이 `null`이면 해당 필드를 `undefined`로 표기하여 부모가 "값 제거/무시"로 해석하게 한다.
 *
 * @param field - 변경할 텍스트 스타일 필드명
 * @param value - 새 값. `null`이면 필드가 제거됨을 의미
 * @returns 단일 필드만 포함하는 부분 텍스트 스타일 객체
 * @example
 * buildPartialTextStyle('fontSize', 4.5) // { fontSize: 4.5 }
 * buildPartialTextStyle('color', null)    // { color: undefined }
 */
function buildPartialTextStyle(field: keyof TextStyle, value: number | string | null): PartialTextStyle {
  const partial: PartialTextStyle = {};
  (partial as Record<string, number | string | undefined>)[field] = value === null ? undefined : value;
  return partial;
}

/**
 * 단일 단락 스타일 필드 변경만 담은 객체를 생성한다.
 * 값이 `null`이면 해당 필드를 `undefined`로 표기하여 부모가 "값 제거/무시"로 해석하게 한다.
 *
 * @param field - 변경할 단락 스타일 필드명
 * @param value - 새 값. `null`이면 필드가 제거됨을 의미
 * @returns 단일 필드만 포함하는 부분 단락 스타일 객체
 * @example
 * buildPartialParagraphStyle('textAlign', 'center') // { textAlign: 'center' }
 * buildPartialParagraphStyle('lineGap', null)     // { lineGap: undefined }
 */
function buildPartialParagraphStyle(
  field: keyof ParagraphStyle,
  value: number | string | null,
): PartialParagraphStyle {
  const partial: PartialParagraphStyle = {};
  (partial as Record<string, number | string | undefined>)[field] = value === null ? undefined : value;
  return partial;
}

/** UnitInput의 onChange를 number|null 핸들러로 변환한다. */
function nullableUnitChange(handler: (value: number | null) => void): React.ChangeEventHandler<HTMLInputElement> {
  return (e) => {
    const raw = e.target.value;
    if (raw === '' || raw === undefined || raw === null) {
      handler(null);
    } else {
      handler(Number(raw));
    }
  };
}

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

const setTextTypingField = (
  prev: TextTypingState,
  field: keyof TextTypingState,
  value: number | null,
): TextTypingState => ({
  ...prev,
  [field]: value,
});

const setParagraphTypingField = (
  prev: ParagraphTypingState,
  field: keyof ParagraphTypingState,
  value: number | null,
): ParagraphTypingState => ({
  ...prev,
  [field]: value,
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
  const showNullOption = paragraphBoxCount !== 1;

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

    // lineGap은 이미 위에서 처리됨

    if (Object.keys(textPatch).length > 0) {
      onTextStyleChange(textPatch);
    }
    if (Object.keys(paragraphPatch).length > 0) {
      onParagraphStyleChange(paragraphPatch);
    }

    onOpenChange(false);
  }, [textTypingState, paragraphTypingState, localTextStyle, localParagraphStyle, onTextStyleChange, onParagraphStyleChange, onOpenChange]);

  const isTextTypingField = (field: keyof TextStyle): field is keyof TextTypingState =>
    field === 'fontSize' || field === 'letterSpacing' || field === 'widthRatio' || field === 'spaceRatio' || field === 'indent';

  const isParagraphTypingField = (field: keyof ParagraphStyle): field is keyof ParagraphTypingState =>
    field === 'lineGap';

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="max-w-80 max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            텍스트 속성
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {/* fontFamily */}
          <div className="flex items-center gap-2">
            <Title fontSize="small" className="shrink-0 text-muted-foreground" />
            <Select
              disabled={textStyleDisabled}
              value={localTextStyle.fontFamily ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalTextStyle((prev) => ({ ...prev, fontFamily: value === NULL_VALUE ? undefined : value as string | undefined }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localTextStyle.fontFamily ?? '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {fontOptions.map((opt) => (
                  <SelectItem key={opt.name} value={opt.name}>
                    {opt.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* fontWeight */}
          <div className="flex items-center gap-2">
            <FormatBold fontSize="small" className="shrink-0 text-muted-foreground" />
            <Select
              disabled={textStyleDisabled}
              value={localTextStyle.fontWeight !== undefined ? String(localTextStyle.fontWeight) : NULL_VALUE}
              onValueChange={(value) => {
                setLocalTextStyle((prev) => ({ ...prev, fontWeight: value === NULL_VALUE ? undefined : Number(value) }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localTextStyle.fontWeight !== undefined
                    ? (FONT_WEIGHT_OPTIONS.find((o) => o.value === String(localTextStyle.fontWeight))?.label ?? '400 (Regular)')
                    : '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {FONT_WEIGHT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* fontSize | lineGap */}
          <div className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-2">
              <FormatSize fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={textTypingState.fontSize}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'fontSize', v !== null ? Math.max(1, v) : null));
                })}
                unit="mm"
                step={0.1}
                min={1}
                max={72}
                showStepButtons2
                className="flex-1"
              />
            </div>
            <div className="flex items-center gap-2">
              <FormatLineSpacing fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={paragraphStyleDisabled}
                value={paragraphTypingState.lineGap}
                onChange={nullableUnitChange((v) => {
                  setParagraphTypingState((prev) => setParagraphTypingField(prev, 'lineGap', v));
                })}
                unit="%"
                step={1}
                min={50}
                max={300}
                showStepButtons2
                className="flex-1"
              />
            </div>
          </div>

          {/* letterSpacing | widthRatio */}
          <div className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-2">
              <LetterSpacingIcon size={20} className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={textTypingState.letterSpacing}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'letterSpacing', v));
                })}
                unit="%"
                step={1}
                showStepButtons2
                className="flex-1"
              />
            </div>
            <div className="flex items-center gap-2">
              <WidthWide fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={textTypingState.widthRatio}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'widthRatio', v !== null ? Math.max(10, Math.min(200, v)) : null));
                })}
                unit="%"
                step={1}
                min={10}
                max={200}
                showStepButtons2
                className="flex-1"
              />
            </div>
          </div>

          {/* Separator */}
          <div className="border-t" />

          {/* fontStyle / textAlign / verticalAlign */}
          <ButtonGroup className="border rounded-lg grid grid-cols-8">
            <Button
              className="py-4 border-0"
              type="button"
              disabled={textStyleDisabled}
              variant={localTextStyle.fontStyle === undefined ? 'secondary' : localTextStyle.fontStyle === 'italic' ? 'default' : 'outline'}
              size="sm"
              onClick={() => {
                if (localTextStyle.fontStyle === undefined) {
                  setLocalTextStyle((prev) => ({ ...prev, fontStyle: 'normal' }));
                } else if (localTextStyle.fontStyle === 'normal') {
                  setLocalTextStyle((prev) => ({ ...prev, fontStyle: 'italic' }));
                } else {
                  setLocalTextStyle((prev) => ({ ...prev, fontStyle: undefined }));
                }
              }}
              aria-label={localTextStyle.fontStyle === undefined ? '이탤릭 (선택안함)' : localTextStyle.fontStyle === 'normal' ? '보통' : '이탤릭'}
            >
              <FormatItalic fontSize="small" />
            </Button>
            {TEXT_ALIGN_OPTIONS.map((opt) => (
              <Button
                key={opt.value}
                className="py-4 border-0"
                type="button"
                disabled={paragraphStyleDisabled}
                variant={localParagraphStyle.textAlign === undefined ? 'secondary' : localParagraphStyle.textAlign === opt.value ? 'default' : 'outline'}
                size="sm"
                onClick={() => {
                  setLocalParagraphStyle((prev) => ({
                    ...prev,
                    textAlign: prev.textAlign === opt.value ? undefined : opt.value,
                  }));
                }}
                aria-label={opt.value}
              >
                {opt.icon}
              </Button>
            ))}
            {VERTICAL_ALIGN_OPTIONS.map((opt) => (
              <Button
                key={opt.value}
                className="py-4 border-0"
                type="button"
                disabled={paragraphStyleDisabled}
                variant={localParagraphStyle.verticalAlign === undefined ? 'secondary' : localParagraphStyle.verticalAlign === opt.value ? 'default' : 'outline'}
                size="sm"
                onClick={() => {
                  setLocalParagraphStyle((prev) => ({
                    ...prev,
                    verticalAlign: prev.verticalAlign === opt.value ? undefined : opt.value,
                  }));
                }}
                aria-label={opt.value}
              >
                {opt.icon}
              </Button>
            ))}
          </ButtonGroup>

          {/* color */}
          <div className="flex items-center gap-2">
            <Palette fontSize="small" className="shrink-0 text-muted-foreground" />
            <Select
              disabled={textStyleDisabled}
              value={localTextStyle.color ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalTextStyle((prev) => ({ ...prev, color: value === NULL_VALUE ? undefined : value as string | undefined }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localTextStyle.color ?? '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {colorOptions.map((opt) => (
                  <SelectItem key={opt.name} value={opt.name}>
                    <span className="flex items-center gap-2">
                      <span
                        className="inline-block size-3 rounded-sm border border-border"
                        style={{ backgroundColor: cmykToHex(opt.cyan, opt.magenta, opt.yellow, opt.black) }}
                      />
                      {opt.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Separator */}
          <div className="border-t" />

          {/* indent | spaceRatio */}
          <div className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-2">
              <FormatIndentIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={textTypingState.indent}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'indent', v !== null ? Math.max(0, Math.min(100, v)) : null));
                })}
                unit="%"
                step={1}
                min={0}
                max={100}
                showStepButtons2
                className="flex-1"
              />
            </div>
            <div className="flex items-center gap-2">
              <SpaceBar fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={textTypingState.spaceRatio}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'spaceRatio', v !== null ? Math.max(5, Math.min(100, v)) : null));
                })}
                unit="%"
                step={1}
                min={5}
                max={100}
                showStepButtons2
                className="flex-1"
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button onClick={handleConfirm}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}