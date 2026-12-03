import * as React from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Kbd,
  KbdGroup,
  cmykToHex,
  Button,
  Input,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  RibbonGroup,
  RibbonRow,
  RibbonStack,
  RibbonSeparator,
  RibbonLargeButton,
  RibbonLargeComboBox,
  RibbonToggleButton,
  RibbonUnitInput,
  RibbonComboBox,
  RibbonStyleToggleButton,
  type RibbonStyleToggleColorOption,
} from '@publix/ui';
import { useUnits } from '../../contexts/unit-context';
import { getShortcutMetricSteps } from '../../lib/units';
import { styleNamesEqual } from '../util/layout-editor-utils';
import { LIST_MARKER_OPTIONS, getActiveListStyle, isNumberedListStyle, updateListStartAt } from '../text-style/text-style';
import { DEFAULT_FONT_SIZE, MAX_LIST_LEVEL, type TextStyle, type ParagraphStyle, type TextAlign, type VerticalAlign, type TextVariableKind } from 'layout-element/react';
import { useEditorFeatures } from '../features/features-context';
import { useDocumentResources } from '../../contexts';
import { RibbonColorMenuItems } from './ribbon-color-menu-items';
import { MoreHorizontal } from 'lucide-react';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  FormatItalic,
  FormatLineSpacing,
  FormatSize,
  SpaceBar,
  VerticalAlignBottom,
  VerticalAlignCenter,
  VerticalAlignTop,
  WidthWide,
} from '@mui/icons-material';
import { FONT_WEIGHT_OPTIONS, extractHangingState, mergeHangingState } from '../text-style/text-style';
import { getColorHex, type RibbonColorOption, type RibbonFontOption } from './shared';
import {
  FirstLineIndentIcon,
  HangLineEndForcedIcon,
  HangLineEndNoneIcon,
  HangLineEndStandardIcon,
  HangLineStartOffIcon,
  HangLineStartOnIcon,
  LeftIndentIcon,
  LetterSpacingIcon,
  RightIndentIcon,
  SpaceAfterIcon,
  SpaceBeforeIcon,
  WordWrapIcon,
  WordWrapOffIcon,
} from '../../icons';
import { AlignVerticalSpaceAround, BoldIcon, Check, ChevronDown, Hash, IndentDecrease, IndentIncrease, List, ListOrdered, Strikethrough, TypeOutline, Underline, X } from 'lucide-react';

const TEXT_ALIGN_OPTIONS: { value: TextAlign; label: string; icon: React.ReactElement; }[] = [
  { value: 'justify', label: '양쪽정렬', icon: <FormatAlignJustify fontSize="small" /> },
  { value: 'left', label: '왼쪽정렬', icon: <FormatAlignLeft fontSize="small" /> },
  { value: 'center', label: '가운데정렬', icon: <FormatAlignCenter fontSize="small" /> },
  { value: 'right', label: '오른쪽정렬', icon: <FormatAlignRight fontSize="small" /> },
];

const VERTICAL_ALIGN_OPTIONS: { value: VerticalAlign; label: string; icon: React.ReactElement; }[] = [
  { value: 'top', label: '위쪽정렬', icon: <VerticalAlignTop fontSize="small" /> },
  { value: 'center', label: '가운데정렬', icon: <VerticalAlignCenter fontSize="small" /> },
  { value: 'bottom', label: '아래쪽정렬', icon: <VerticalAlignBottom fontSize="small" /> },
  { value: 'justify', label: '수직 균등배치', icon: <AlignVerticalSpaceAround className="size-4" /> },
];

const LINE_END_OPTIONS: ReadonlyArray<{ value: 'none' | 'standard' | 'always'; label: string; icon: React.ReactElement }> = [
  { value: 'none', label: '없음', icon: <HangLineEndNoneIcon /> },
  { value: 'standard', label: '표준', icon: <HangLineEndStandardIcon /> },
  { value: 'always', label: '강제', icon: <HangLineEndForcedIcon /> },
];

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

/**
 * 리본 UnitInput 필드의 로컬 타이핑 상태.
 * 값은 업체 표시 단위값(변환 후)으로 저장한다 — 타이핑 중 원시 문자열을
 * 보존하기 위한 typing state이며, 커밋 시 UnitContext 변환을 거쳐 엔진값이 된다.
 */
type TextTypingState = {
  fontSize: number | null;
  letterSpacing: number | null;
  widthRatio: number | null;
  spaceRatio: number | null;
};

type ParagraphTypingState = {
  lineGap: number | null;
  spaceBefore: number | null;
  spaceAfter: number | null;
  leftIndent: number | null;
  rightIndent: number | null;
  firstLineIndent: number | null;
};

/**
 * 스타일 prop(엔진 저장값)을 타이핑 상태(업체 표시 단위값)로 추출한다.
 *
 * fontSize/letterSpacing은 UnitContext 변환을 적용하고,
 * widthRatio/spaceRatio는 종래처럼 ×100 percent로 유지한다
 * (이 필드들은 UnitContext 관리 단위가 아니다).
 *
 * @param prop - 스타일 부분 객체 (엔진 저장값)
 * @param units - UnitContext 값 (변환 함수 바인딩)
 * @returns 타이핑 상태
 */
const extractTextTypingState = (
  prop: PartialTextStyle | undefined,
  units: ReturnType<typeof useUnits>,
): TextTypingState => ({
  fontSize: prop?.fontSize != null ? units.fontSizeToUi(prop.fontSize) : null,
  letterSpacing: prop?.letterSpacing != null ? units.letterSpacingToUi(prop.letterSpacing) : null,
  widthRatio: prop?.widthRatio != null ? prop.widthRatio * 100 : null,
  spaceRatio: prop?.spaceRatio != null ? prop.spaceRatio * 100 : null,
});

/**
 * 문단 스타일 prop(엔진 저장값)을 타이핑 상태(업체 표시 단위값)로 추출한다.
 * 크로스 도메인 표시를 위해 기준 fontSize(mm)가 필요하다.
 *
 * @param prop - 문단 스타일 부분 객체 (엔진 저장값)
 * @param fontSizeMm - 기준 글자크기 (mm)
 * @param units - UnitContext 값 (변환 함수 바인딩)
 * @returns 타이핑 상태
 */
const extractParagraphTypingState = (
  prop: PartialParagraphStyle | undefined,
  fontSizeMm: number,
  units: ReturnType<typeof useUnits>,
): ParagraphTypingState => ({
  lineGap: prop?.lineGap != null
    ? units.lineGapToUi(prop.lineGap, prop.lineGapMode ?? 'ratio', fontSizeMm)
    : null,
  spaceBefore: prop !== undefined ? (prop.spaceBefore ?? 0) : null,
  spaceAfter: prop !== undefined ? (prop.spaceAfter ?? 0) : null,
  leftIndent: prop !== undefined ? (prop.leftIndent ?? 0) : null,
  rightIndent: prop !== undefined ? (prop.rightIndent ?? 0) : null,
  firstLineIndent: prop !== undefined ? (prop.firstLineIndent ?? 0) : null,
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

function buildPartialTextStyle(field: keyof TextStyle, value: number | string | boolean | null | undefined): PartialTextStyle {
  const partial: PartialTextStyle = {};
  (partial as Record<string, number | string | boolean | undefined>)[field] = value ?? undefined;
  return partial;
}

function buildPartialParagraphStyle(
  field: keyof ParagraphStyle,
  value: number | string | null,
): PartialParagraphStyle {
  const partial: PartialParagraphStyle = {};
  (partial as Record<string, number | string | undefined>)[field] = value === null ? undefined : value;
  return partial;
}

function preventFocus(e: React.MouseEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

/**
 * 증감 단축키 툴팁 내용 — 라벨 + 공통 키 + 차이 키 두 개를 한 줄로 렌더링한다.
 *
 * 증감 계열 단축키는 공통 수정자(Ctrl/Alt/Shift) 뒤에 증가/감소 키만 달라지므로,
 * 공통 키는 한 번만 keycap으로 표시하고 차이 키만 `/`로 구분한다.
 *
 * @example
 * ```tsx
 * <AdjustableTooltipContent label="크기" commonKeys={['Ctrl', 'Shift']} variantKeys={[',', '.']} />
 * ```
 *
 * @param props.label - 항목 라벨 (예: "크기")
 * @param props.commonKeys - 공통 키 조합 (예: ['Ctrl', 'Shift'])
 * @param props.variantKeys - 증감 차이 키 2개, 물리 키 왼쪽→오른쪽 순서 (예: [',', '.'])
 * @returns 라벨 + 키 조합 한 줄 구조의 툴팁 콘텐츠 요소
 */
function AdjustableTooltipContent({
  label,
  commonKeys,
  variantKeys,
}: {
  label: string;
  commonKeys: readonly string[];
  variantKeys: readonly [string, string];
}): React.ReactElement {
  return (
    <div className="flex items-center gap-1.5">
      <span>{label}</span>
      <KbdGroup>
        {commonKeys.map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
        <Kbd>{variantKeys[0]}</Kbd>
        <span className="text-background/70 text-sm">/</span>
        <Kbd>{variantKeys[1]}</Kbd>
      </KbdGroup>
    </div>
  );
}

type TextStyleRibbonGroupProps = {
  textStyle: PartialTextStyle | undefined;
  onTextStyleChange: (style: PartialTextStyle) => void;
  paragraphStyle: PartialParagraphStyle | undefined;
  onParagraphStyleChange: (style: PartialParagraphStyle) => void;
  /** 선택된 textFrame 프레임 수. 1이면 "선택안함" 옵션 숨김. */
  textFrameFrameCount: number;
  selectionKey: string;
  /** 공유 글꼴 옵션 (EditorRibbon에서 로드). */
  fontOptions: RibbonFontOption[];
  /** 공유 색상 옵션 (EditorRibbon에서 로드). */
  colorOptions: RibbonColorOption[];
  /** 스타일 옵션 (문서 임베드 `styles`에서 파생 — 단일 소스 §6.1). 이름이 참조 토큰이다. */
  styleOptions: { value: string; label: string }[];
  /** 선택된 단락의 명명 스타일 참조 (4상태: undefined=선택없음, null=참조없음, string=동일 참조). */
  styleName: string | null | undefined;
  /** 선택 단락의 참조가 서로 다른지 여부 (혼합 — 공백 placeholder). */
  styleNameMixed: boolean;
  /** 참조된 프레임에 로컬 오버라이드(textStyle/paragraphStyle 필드)가 있는지 ("+" 표시). */
  styleNameOverride: boolean;
  /** 명명 스타일 참조를 기록/소거한다 (값 복사 금지 — T2). null이면 [스타일없음]. */
  onStyleNameChange: (name: string | null) => void;
  /** 문자 스타일 옵션 (`type === 'character'`). */
  characterStyleOptions: { value: string; label: string }[];
  characterStyleName: string | null | undefined;
  characterStyleNameMixed: boolean;
  characterStyleNameOverride: boolean;
  characterStyleDisabled: boolean;
  onCharacterStyleNameChange: (name: string | null) => void;
  onClearParagraphOverrides?: () => void;
  onRedefineParagraphStyle?: () => void;
  /** 선택된 문단들에 현재 스타일을 시작으로 `nextStyle` 체인을 일괄 적용한다. */
  onApplyStyleThenNext?: (name: string) => void;
  onClearCharacterOverrides?: () => void;
  onRedefineCharacterStyle?: () => void;
  /** Select 드롭다운 닫힘 시 편집 포커스 복원 콜백. 미지정 시 복원하지 않는다. */
  onSelectClose?: () => void;
  /** 동적 텍스트 변수 토큰 삽입 콜백 (`masterPages` 피처 활성 시 노출). */
  onInsertTextVariable?: (kind: TextVariableKind) => void;
  /** 목록 수준 개별 증감 콜백 (텍스트 편집 중 다중 블록 혼합 레벨 대응). */
  onIndentList?: (delta: 1 | -1) => boolean;
};

const TextStyleRibbonGroupImpl = ({
  textStyle: textStyleProp,
  onTextStyleChange,
  paragraphStyle: paragraphStyleProp,
  onParagraphStyleChange,
  textFrameFrameCount,
  selectionKey,
  fontOptions,
  colorOptions,
  styleOptions,
  styleName,
  styleNameMixed,
  styleNameOverride,
  onStyleNameChange,
  characterStyleOptions,
  characterStyleName,
  characterStyleNameMixed,
  characterStyleNameOverride,
  characterStyleDisabled,
  onCharacterStyleNameChange,
  onClearParagraphOverrides,
  onRedefineParagraphStyle,
  onApplyStyleThenNext,
  onClearCharacterOverrides,
  onRedefineCharacterStyle,
  onSelectClose,
  onInsertTextVariable,
  onIndentList,
}: TextStyleRibbonGroupProps): React.ReactElement => {
  const { masterPages: masterPagesEnabled, styleAndColorEditing: styleAndColorEditingFlag, lists: listsFeatureEnabled } = useEditorFeatures();
  const docResources = useDocumentResources();
  const styleAndColorEditing = styleAndColorEditingFlag !== false;
  const unitContext = useUnits();
  const textStyleDisabled = textStyleProp === undefined;
  const paragraphStyleDisabled = paragraphStyleProp === undefined;
  const showNullOption = textFrameFrameCount !== 1;

  /** StyleToggleButton 색상 항목 — swatch는 CMYK→hex 변환 */
  const styleToggleColors: readonly RibbonStyleToggleColorOption[] = React.useMemo(
    () => colorOptions.map((c) => ({
      value: c.name,
      label: c.name,
      swatch: cmykToHex(c.cyan, c.magenta, c.yellow, c.black),
    })),
    [colorOptions],
  );

  /** 행간 크로스 도메인 표시 기준 글자크기 (mm) — 스타일에 없으면 엔진 기본값 */
  const lineGapBaseFontSizeMm = textStyleProp?.fontSize ?? DEFAULT_FONT_SIZE;

  /** ±버튼/휠 증감량(표시 단위) — 단축키 스텝과 동일하게 표시값 1씩 움직인다 */
  const shortcutSteps = getShortcutMetricSteps(unitContext.units);
  const fontSizeUiStep = unitContext.fontSizeToUi(shortcutSteps.fontSize);
  const letterSpacingUiStep = unitContext.letterSpacingToUi(shortcutSteps.letterSpacing);

  /**
   * 콤보 표시 옵션 — 참조 이름에 오버라이드 시 "+"를 붙인다.
   * D′(dangling): 참조 이름이 레지스트리에 없으면 원 이름을 유지하며
   * 경고 라벨로 표시한다 (§4.4·§6.1 — placeholder 치환 금지).
   * "+"·매칭은 §7.5 정규화(`styleNamesEqual`)를 써서 "Body" ≡ "body"가 일관된다.
   */
  const buildStyleComboModel = (
    options: { value: string; label: string }[],
    name: string | null | undefined,
    mixed: boolean,
    override: boolean,
  ): { displayOptions: { value: string; label: string }[]; value: string | null } => {
    const displayOptions = options.map((o) => ({
      value: o.value,
      label: (override && name !== undefined && name !== null && styleNamesEqual(o.value, name))
        ? `${o.label}+`
        : o.label,
    }));
    if (
      name !== undefined &&
      name !== null &&
      !mixed &&
      !options.some((o) => styleNamesEqual(o.value, name))
    ) {
      displayOptions.push({ value: name, label: `${name} ⚠ (찾을 수 없음)` });
    }
    let value: string | null = null;
    if (mixed) {
      value = '';
    } else if (name !== undefined && name !== null) {
      const matched = options.find((o) => styleNamesEqual(o.value, name));
      value = matched?.value ?? name;
    }
    return { displayOptions, value };
  };

  const { displayOptions: displayStyleOptions, value: comboStyleValue } = React.useMemo(
    () => buildStyleComboModel(styleOptions, styleName, styleNameMixed, styleNameOverride),
    [styleOptions, styleName, styleNameMixed, styleNameOverride],
  );

  const { displayOptions: displayCharStyleOptions, value: comboCharStyleValue } = React.useMemo(
    () => buildStyleComboModel(characterStyleOptions, characterStyleName, characterStyleNameMixed, characterStyleNameOverride),
    [characterStyleOptions, characterStyleName, characterStyleNameMixed, characterStyleNameOverride],
  );

  const [textTypingState, setTextTypingState] = React.useState<TextTypingState>(() =>
    extractTextTypingState(textStyleProp, unitContext),
  );
  const [paragraphTypingState, setParagraphTypingState] = React.useState<ParagraphTypingState>(() =>
    extractParagraphTypingState(paragraphStyleProp, lineGapBaseFontSizeMm, unitContext),
  );

  const prevKeyRef = React.useRef(selectionKey);
  const prevTextStyleRef = React.useRef(textStyleProp);
  const prevParagraphStyleRef = React.useRef(paragraphStyleProp);

  React.useEffect(() => {
    const keyChanged = prevKeyRef.current !== selectionKey;
    const textStyleChanged = prevTextStyleRef.current !== textStyleProp;
    const paragraphStyleChanged = prevParagraphStyleRef.current !== paragraphStyleProp;
    if (!keyChanged && !textStyleChanged && !paragraphStyleChanged) return;

    prevKeyRef.current = selectionKey;
    prevTextStyleRef.current = textStyleProp;
    prevParagraphStyleRef.current = paragraphStyleProp;
    setTextTypingState(extractTextTypingState(textStyleProp, unitContext));
    setParagraphTypingState(extractParagraphTypingState(paragraphStyleProp, lineGapBaseFontSizeMm, unitContext));
  }, [selectionKey, textStyleProp, paragraphStyleProp, unitContext, lineGapBaseFontSizeMm]);

  const handleTextStyleChange = React.useCallback(
    (field: keyof TextStyle, value: number | string | boolean | null | undefined): void => {
      onTextStyleChange(buildPartialTextStyle(field, value));
    },
    [onTextStyleChange],
  );

  const handleParagraphStyleChange = React.useCallback(
    (field: keyof ParagraphStyle, value: number | string | null): void => {
      onParagraphStyleChange(buildPartialParagraphStyle(field, value));
    },
    [onParagraphStyleChange],
  );

  /** Select 닫힘 시 편집 포커스를 원래 textFrame로 복원한다 (호스트 콜백 위임). */
  const handleSelectOpenChange = React.useCallback(
    (open: boolean): void => {
      if (!open) onSelectClose?.();
    },
    [onSelectClose],
  );

  const hangingState = extractHangingState(paragraphStyleProp?.hangingPunctuation);
  const lineEndValue: 'none' | 'standard' | 'always' | null =
    paragraphStyleDisabled ? 'none'
      : hangingState.lineEnd === 'always' ? 'always'
        : hangingState.lineEnd === true ? 'standard'
          : hangingState.lineEnd === false ? 'none'
            : null;

  /** 행말걸침 값(combo 선택)을 반영한다. lineStart는 보존한다. */
  const handleLineEndChange = React.useCallback(
    (value: 'none' | 'standard' | 'always'): void => {
      const current = extractHangingState(paragraphStyleProp?.hangingPunctuation);
      const newLineEnd = value === 'none' ? false : value === 'standard' ? true : 'always';
      const newLineStart = current.lineStart === undefined ? false : current.lineStart;
      onParagraphStyleChange({ hangingPunctuation: mergeHangingState(newLineEnd, newLineStart) ?? false });
    },
    [paragraphStyleProp, onParagraphStyleChange],
  );

  /** 행두걸침을 켬/끔 토글한다. lineEnd는 보존한다. */
  const handleLineStartToggle = React.useCallback((): void => {
    const current = extractHangingState(paragraphStyleProp?.hangingPunctuation);
    const newLineEnd = current.lineEnd === undefined ? false : current.lineEnd;
    const newLineStart = current.lineStart === true ? false : true;
    onParagraphStyleChange({ hangingPunctuation: mergeHangingState(newLineEnd, newLineStart) ?? false });
  }, [paragraphStyleProp, onParagraphStyleChange]);

  /** 워드랩을 켬/끔 토글한다. */
  const handleWordWrapToggle = React.useCallback((): void => {
    onParagraphStyleChange({ wordWrap: !(paragraphStyleProp?.wordWrap === true) });
  }, [paragraphStyleProp, onParagraphStyleChange]);

  return (
    <>
      <RibbonGroup label="스타일">
        <RibbonStack>
          <RibbonRow>
            {/* 스타일 참조 콤보 — 문서 임베드 styles에서 파생(§6.1). [스타일없음]은
                단일 선택이든 다중 선택이든 항상 선택 가능해야 한다 (S7). */}
            <RibbonComboBox
              value={comboStyleValue}
              onValueChange={(v) => onStyleNameChange(v)}
              options={displayStyleOptions}
              nullable={true}
              nullLabel="[스타일없음]"
              placeholder={styleNameMixed ? '' : styleName === null ? '[스타일없음]' : '문단 스타일'}
              disabled={textStyleDisabled}
              onOpenChange={handleSelectOpenChange}
              onMouseDown={preventFocus}
              widthClass="w-28"
            />
            {styleAndColorEditing && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={(props) => (
                    <Button
                      {...props}
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-6 w-5 shrink-0 -ml-1.5"
                      data-testid="paragraph-style-actions-trigger"
                      aria-label="문단 스타일 옵션"
                    >
                      <MoreHorizontal className="size-3.5" />
                    </Button>
                  )}
                />
                <DropdownMenuContent align="start" side="bottom" className="w-48">
                  <DropdownMenuItem
                    data-testid="clear-paragraph-overrides-item"
                    disabled={textStyleDisabled || !styleNameOverride}
                    onClick={() => onClearParagraphOverrides?.()}
                  >
                    오버라이드 지우기
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="redefine-paragraph-style-item"
                    disabled={textStyleDisabled || !styleNameOverride || !styleName || styleNameMixed}
                    onClick={() => onRedefineParagraphStyle?.()}
                  >
                    현재 서식으로 스타일 재정의
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="apply-style-then-next-item"
                    disabled={
                      textStyleDisabled ||
                      !styleName ||
                      styleNameMixed ||
                      !docResources.styles.some((s) => s.type !== 'character' && s.name === styleName && Boolean(s.nextStyle))
                    }
                    onClick={() => {
                      if (styleName) onApplyStyleThenNext?.(styleName);
                    }}
                  >
                    다음 스타일과 함께 적용
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    data-testid="open-paragraph-style-manager-item"
                    onClick={() => docResources.openNamedStyleDialog?.('paragraph', styleName ?? undefined)}
                  >
                    문단 스타일 관리...
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="open-cmyk-swatch-from-style-item"
                    onClick={() => docResources.openCmykSwatchDialog?.()}
                  >
                    색상 관리...
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {/* 글꼴 */}
            <RibbonComboBox
              value={textStyleProp?.fontFamily ?? null}
              onValueChange={(v) => handleTextStyleChange('fontFamily', v)}
              nullable={showNullOption}
              nullLabel="선택안함"
              options={fontOptions.map((f) => ({ value: f.name, label: f.name }))}
              placeholder="글꼴"
              disabled={textStyleDisabled}
              onOpenChange={handleSelectOpenChange}
              onMouseDown={preventFocus}
              widthClass="w-24"
            />
          </RibbonRow>
          <RibbonRow>
            <RibbonComboBox
              value={comboCharStyleValue}
              onValueChange={(v) => onCharacterStyleNameChange(v)}
              options={displayCharStyleOptions}
              nullable={true}
              nullLabel="[스타일없음]"
              placeholder={characterStyleNameMixed ? '' : characterStyleName === null ? '[스타일없음]' : '문자 스타일'}
              disabled={characterStyleDisabled}
              onOpenChange={handleSelectOpenChange}
              onMouseDown={preventFocus}
              widthClass="w-28"
            />
            {styleAndColorEditing && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={(props) => (
                    <Button
                      {...props}
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-6 w-5 shrink-0 -ml-1.5"
                      data-testid="character-style-actions-trigger"
                      aria-label="문자 스타일 옵션"
                    >
                      <MoreHorizontal className="size-3.5" />
                    </Button>
                  )}
                />
                <DropdownMenuContent align="start" side="bottom" className="w-48">
                  <DropdownMenuItem
                    data-testid="clear-character-overrides-item"
                    disabled={characterStyleDisabled || !characterStyleNameOverride}
                    onClick={() => onClearCharacterOverrides?.()}
                  >
                    문자 오버라이드 지우기
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="redefine-character-style-item"
                    disabled={characterStyleDisabled || !characterStyleNameOverride || !characterStyleName || characterStyleNameMixed}
                    onClick={() => onRedefineCharacterStyle?.()}
                  >
                    현재 서식으로 문자 스타일 재정의
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    data-testid="open-character-style-manager-item"
                    onClick={() => docResources.openNamedStyleDialog?.('character', characterStyleName ?? undefined)}
                  >
                    문자 스타일 관리...
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {/* 크기 */}
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <RibbonUnitInput
                      disabled={textStyleDisabled}
                      value={textTypingState.fontSize}
                      onValueChange={(v) => {
                        const engineValue = v !== null ? Math.max(1, unitContext.fontSizeToStyle(v)) : null;
                        setTextTypingState((prev) => setTextTypingField(prev, 'fontSize', v));
                        handleTextStyleChange('fontSize', engineValue);
                      }}
                      unit={unitContext.labels.fontSize}
                      step={fontSizeUiStep}
                      min={1}
                      max={72}
                      maxDecimalDigits={2}
                      className="w-16"
                    />
                  </div>
                )}
              />
              <TooltipContent>
                <AdjustableTooltipContent
                  label="크기"
                  commonKeys={['Ctrl', 'Shift']}
                  variantKeys={[',', '.']}
                />
              </TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
        <RibbonSeparator />
        <RibbonStack>
          <RibbonRow>
            {/* 굵기 */}
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <BoldIcon className="size-4 shrink-0 text-muted-foreground" />
                    <RibbonComboBox
                      value={textStyleProp?.fontWeight !== undefined ? String(textStyleProp.fontWeight) : null}
                      onValueChange={(v) => handleTextStyleChange('fontWeight', v === null ? null : Number(v))}
                      nullable={showNullOption}
                      nullLabel="선택안함"
                      placeholder="굵기"
                      options={FONT_WEIGHT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                      disabled={textStyleDisabled}
                      onOpenChange={handleSelectOpenChange}
                      onMouseDown={preventFocus}
                      widthClass="w-16"
                    />
                  </div>
                )}
              />
              <TooltipContent>
                <div className="flex items-center gap-1.5">
                  <span>굵기</span>
                  <KbdGroup>
                    <Kbd>Ctrl</Kbd>
                    <Kbd>B</Kbd>
                  </KbdGroup>
                </div>
              </TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            {/* 외곽선 두께 — 엔진 outline 필드는 em 단위(0=끔, >0=켬)다.
                직접 입력하며 비우면 오버라이드 제거(null→undefined)된다. */}
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <TypeOutline className="size-4 shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      disabled={textStyleDisabled}
                      value={textStyleProp?.outline ?? null}
                      onValueChange={(v) => handleTextStyleChange('outline', v)}
                      unit="em"
                      step={0.01}
                      min={0}
                      max={0.1}
                      maxDecimalDigits={3}
                      className="w-16"
                    />
                  </div>
                )}
              />
              <TooltipContent>외곽선 두께</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
        <RibbonStack>
          <RibbonRow>
            {/* 기울임 */}
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonToggleButton
                    {...props}
                    active={textStyleProp?.fontStyle === undefined ? undefined : textStyleProp.fontStyle === 'italic'}
                    onClick={() => {
                      if (textStyleProp?.fontStyle === undefined) {
                        handleTextStyleChange('fontStyle', 'normal');
                      } else if (textStyleProp.fontStyle === 'normal') {
                        handleTextStyleChange('fontStyle', 'italic');
                      } else {
                        handleTextStyleChange('fontStyle', null);
                      }
                    }}
                    disabled={textStyleDisabled}
                    onMouseDown={preventFocus}
                    aria-label={textStyleProp?.fontStyle === undefined ? '기울임 (선택안함)' : textStyleProp.fontStyle === 'normal' ? '보통' : '기울임'}
                  >
                    <FormatItalic fontSize="small" />
                  </RibbonToggleButton>
                )}
              />
              <TooltipContent>
                <div className="flex items-center gap-1.5">
                  <span>기울임</span>
                  <KbdGroup>
                    <Kbd>Ctrl</Kbd>
                    <Kbd>I</Kbd>
                  </KbdGroup>
                </div>
              </TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <RibbonStyleToggleButton
              icon={<Strikethrough className="size-4" />}
              label="취소선"
              shortcutKeys={['Ctrl', 'Shift', 'X']}
              active={textStyleProp?.breakline}
              disabled={textStyleDisabled}
              colorValue={textStyleProp?.breaklineColor}
              colorOptions={styleToggleColors}
              onToggle={() => {
                if (textStyleProp?.breakline === undefined) {
                  handleTextStyleChange('breakline', false);
                } else if (!textStyleProp.breakline) {
                  handleTextStyleChange('breakline', true);
                } else {
                  handleTextStyleChange('breakline', null);
                }
              }}
              onColorChange={(v) => handleTextStyleChange('breaklineColor', v)}
            />
          </RibbonRow>
        </RibbonStack>
        <RibbonStack>
          <RibbonRow>
            <RibbonStyleToggleButton
              icon={<Underline className="size-4" />}
              label="밑줄"
              shortcutKeys={['Ctrl', 'U']}
              active={textStyleProp?.underline}
              disabled={textStyleDisabled}
              colorValue={textStyleProp?.underlineColor}
              colorOptions={styleToggleColors}
              onToggle={() => {
                if (textStyleProp?.underline === undefined) {
                  handleTextStyleChange('underline', false);
                } else if (!textStyleProp.underline) {
                  handleTextStyleChange('underline', true);
                } else {
                  handleTextStyleChange('underline', null);
                }
              }}
              onColorChange={(v) => handleTextStyleChange('underlineColor', v)}
            />
          </RibbonRow>
          {/* 밑줄을 1행(굵기/이탤릭 행)에 고정하기 위한 빈 행(더미) */}
          <RibbonRow />
        </RibbonStack>
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={textStyleDisabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={
                  textStyleProp?.color ? (
                    <span
                      className="inline-block size-6 border border-border"
                      style={{ backgroundColor: getColorHex(colorOptions, textStyleProp.color) }}
                    />
                  ) : (
                    <span className="inline-flex size-6 items-center justify-center text-muted-foreground"><X className="size-4" /></span>
                  )
                }
                label="글자색"
                chevron
                disabled={textStyleDisabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <RibbonColorMenuItems
              colorOptions={colorOptions}
              {...(showNullOption && { onClearColor: () => handleTextStyleChange('color', null) })}
              onSelectColor={(name) => handleTextStyleChange('color', name)}
              managerTestId="open-cmyk-swatch-manager-item"
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </RibbonGroup>
      <RibbonGroup label="정렬">
        <RibbonStack>
          <RibbonRow>
            {/* 가로정렬 */}
            {TEXT_ALIGN_OPTIONS.map((opt) => (
              <Tooltip key={opt.value}>
                <TooltipTrigger
                  render={(props) => (
                    <RibbonToggleButton
                      {...props}
                      active={paragraphStyleProp?.textAlign === undefined ? undefined : paragraphStyleProp.textAlign === opt.value}
                      onClick={() => handleParagraphStyleChange('textAlign', paragraphStyleProp?.textAlign === opt.value ? null : opt.value)}
                      disabled={paragraphStyleDisabled}
                      onMouseDown={preventFocus}
                      aria-label={opt.label}
                    >
                      {opt.icon}
                    </RibbonToggleButton>
                  )}
                />
                <TooltipContent>좌우정렬: {opt.label}</TooltipContent>
              </Tooltip>
            ))}
          </RibbonRow>
          <RibbonRow>
            {/* 상하정렬 */}
            {VERTICAL_ALIGN_OPTIONS.map((opt) => (
              <Tooltip key={opt.value}>
                <TooltipTrigger
                  render={(props) => (
                    <RibbonToggleButton
                      {...props}
                      active={paragraphStyleProp?.verticalAlign === undefined ? undefined : paragraphStyleProp.verticalAlign === opt.value}
                      onClick={() => handleParagraphStyleChange('verticalAlign', paragraphStyleProp?.verticalAlign === opt.value ? null : opt.value)}
                      disabled={paragraphStyleDisabled}
                      onMouseDown={preventFocus}
                      aria-label={opt.label}
                    >
                      {opt.icon}
                    </RibbonToggleButton>
                  )}
                />
                <TooltipContent>상하정렬: {opt.label}</TooltipContent>
              </Tooltip>
            ))}
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="자간·행간">
        <RibbonStack>
          <RibbonRow>
            {/* 행간 */}
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <FormatLineSpacing fontSize="small" className="shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      disabled={paragraphStyleDisabled}
                      value={paragraphTypingState.lineGap}
                      onValueChange={(v) => {
                        setParagraphTypingState((prev) => setParagraphTypingField(prev, 'lineGap', v));
                        if (v === null) {
                          handleParagraphStyleChange('lineGap', null);
                          return;
                        }
                        const { lineGap, lineGapMode } = unitContext.lineGapToStyle(v);
                        handleParagraphStyleChange('lineGap', lineGap);
                        handleParagraphStyleChange('lineGapMode', lineGapMode);
                      }}
                      unit={unitContext.labels.lineGap}
                      step={1}
                      maxDecimalDigits={2}
                      className="w-16"
                    />
                  </div>
                )}
              />
              <TooltipContent>행간</TooltipContent>
            </Tooltip>
            {/* 자간 */}
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <LetterSpacingIcon size={20} className="shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      disabled={textStyleDisabled}
                      value={textTypingState.letterSpacing}
                      onValueChange={(v) => {
                        setTextTypingState((prev) => setTextTypingField(prev, 'letterSpacing', v));
                        handleTextStyleChange('letterSpacing', v !== null ? unitContext.letterSpacingToStyle(v) : null);
                      }}
                      unit={unitContext.labels.letterSpacing}
                      step={letterSpacingUiStep}
                      maxDecimalDigits={2}
                      className="w-16"
                    />
                  </div>
                )}
              />
              <TooltipContent>
                <AdjustableTooltipContent
                  label="자간"
                  commonKeys={['Ctrl', 'Alt', 'Shift']}
                  variantKeys={['[', ']']}
                />
              </TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            {/* 장평 */}
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <WidthWide fontSize="small" className="shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      disabled={textStyleDisabled}
                      value={textTypingState.widthRatio}
                      onValueChange={(v) => {
                        setTextTypingState((prev) => setTextTypingField(prev, 'widthRatio', v !== null ? Math.max(10, Math.min(200, v)) : null));
                        handleTextStyleChange('widthRatio', v !== null ? Math.max(10, Math.min(200, v)) / 100 : null);
                      }}
                      unit="%"
                      step={1}
                      min={10}
                      max={200}
                      className="w-16"
                    />
                  </div>
                )}
              />
              <TooltipContent>
                <AdjustableTooltipContent
                  label="장평"
                  commonKeys={['Ctrl', 'Alt']}
                  variantKeys={['[', ']']}
                />
              </TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="문단">
        <RibbonStack>
          <RibbonRow>
            {/* 첫 줄 들여쓰기 / 내어쓰기 */}
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <FirstLineIndentIcon size={20} className="shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      disabled={paragraphStyleDisabled}
                      value={paragraphTypingState.firstLineIndent}
                      onValueChange={(v) => {
                        const clamped = v !== null ? Math.max(-100, v) : null;
                        setParagraphTypingState((prev) => setParagraphTypingField(prev, 'firstLineIndent', clamped));
                        handleParagraphStyleChange('firstLineIndent', clamped);
                      }}
                      unit="mm"
                      step={0.5}
                      min={-100}
                      className="w-16"
                    />
                  </div>
                )}
              />
              <TooltipContent>첫 줄 들여쓰기 / 내어쓰기(음수) (mm)</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            {/* 스페이스 */}
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <SpaceBar fontSize="small" className="shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      disabled={textStyleDisabled}
                      value={textTypingState.spaceRatio}
                      onValueChange={(v) => {
                        setTextTypingState((prev) => setTextTypingField(prev, 'spaceRatio', v !== null ? Math.max(5, Math.min(100, v)) : null));
                        handleTextStyleChange('spaceRatio', v !== null ? Math.max(5, Math.min(100, v)) / 100 : null);
                      }}
                      unit="%"
                      step={1}
                      min={5}
                      max={100}
                      className="w-16"
                    />
                  </div>
                )}
              />
              <TooltipContent>
                <AdjustableTooltipContent
                  label="스페이스"
                  commonKeys={['Ctrl', 'Alt', 'Shift']}
                  variantKeys={[',', '.']}
                />
              </TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
        <RibbonStack>
          {(
            [
              [
                { key: 'spaceBefore', Icon: SpaceBeforeIcon, tip: '문단 앞 간격 (mm)', min: 0 },
                { key: 'leftIndent', Icon: LeftIndentIcon, tip: '좌측 들여쓰기 (mm)', min: 0 },
              ],
              [
                { key: 'spaceAfter', Icon: SpaceAfterIcon, tip: '문단 뒤 간격 (mm)', min: 0 },
                { key: 'rightIndent', Icon: RightIndentIcon, tip: '우측 들여쓰기 (mm)', min: 0 },
              ],
            ] as const
          ).map((row, rIdx) => (
            <RibbonRow key={rIdx}>
              {row.map((ctrl) => (
                <Tooltip key={ctrl.key}>
                  <TooltipTrigger
                    render={(props) => (
                      <div {...props} className="flex items-center gap-0.5">
                        <ctrl.Icon size={16} className="shrink-0 text-muted-foreground" />
                        <RibbonUnitInput
                          disabled={paragraphStyleDisabled}
                          value={paragraphTypingState[ctrl.key]}
                          onValueChange={(v) => {
                            const clamped = v !== null ? Math.max(ctrl.min, v) : null;
                            setParagraphTypingState((prev) => setParagraphTypingField(prev, ctrl.key, clamped));
                            handleParagraphStyleChange(ctrl.key, clamped);
                          }}
                          unit="mm"
                          step={0.5}
                          min={ctrl.min}
                          className="w-16"
                        />
                      </div>
                    )}
                  />
                  <TooltipContent>{ctrl.tip}</TooltipContent>
                </Tooltip>
              ))}
            </RibbonRow>
          ))}
        </RibbonStack>
        {listsFeatureEnabled && (() => {
          const activeListStyle = getActiveListStyle(paragraphStyleProp?.listStyle);
          const isNumbered = isNumberedListStyle(activeListStyle);
          return (
            <RibbonStack>
              <RibbonRow>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <RibbonToggleButton
                        {...props}
                        active={activeListStyle?.type === 'bullet'}
                        disabled={paragraphStyleDisabled}
                        onMouseDown={preventFocus}
                        onClick={() => {
                          const isBullet = activeListStyle?.type === 'bullet';
                          onParagraphStyleChange({ listStyle: isBullet ? { type: 'none' } : { type: 'bullet' } });
                        }}
                        aria-label="글머리 기호"
                      >
                        <List className="size-4" />
                      </RibbonToggleButton>
                    )}
                  />
                  <TooltipContent>글머리 기호</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <RibbonToggleButton
                        {...props}
                        active={isNumbered}
                        disabled={paragraphStyleDisabled}
                        onMouseDown={preventFocus}
                        onClick={() => {
                          onParagraphStyleChange({ listStyle: isNumbered ? { type: 'none' } : { type: 'decimal' } });
                        }}
                        aria-label="번호 매기기"
                      >
                        <ListOrdered className="size-4" />
                      </RibbonToggleButton>
                    )}
                  />
                  <TooltipContent>번호 매기기</TooltipContent>
                </Tooltip>
                <DropdownMenu onOpenChange={handleSelectOpenChange}>
                  <DropdownMenuTrigger
                    disabled={paragraphStyleDisabled}
                    render={(props) => (
                      <Button
                        {...props}
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-6 w-4 shrink-0 -ml-0.5"
                        disabled={paragraphStyleDisabled}
                        aria-label="목록 유형 옵션"
                      >
                        <ChevronDown className="size-3" />
                      </Button>
                    )}
                  />
                  <DropdownMenuContent align="start" side="bottom" className="w-48">
                    {LIST_MARKER_OPTIONS.map((opt) => {
                      const isSelected = activeListStyle?.type === opt.value;
                      return (
                        <DropdownMenuItem
                          key={opt.value}
                          onClick={() => {
                            const next = activeListStyle
                              ? { ...activeListStyle, type: opt.value }
                              : { type: opt.value };
                            onParagraphStyleChange({ listStyle: next });
                          }}
                        >
                          <span className="inline-flex w-4 items-center justify-center mr-1">
                            {isSelected && <Check className="size-3.5" />}
                          </span>
                          {opt.shortLabel}
                        </DropdownMenuItem>
                      );
                    })}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={!isNumbered}
                      onClick={() => {
                        if (!isNumbered) return;
                        onParagraphStyleChange({
                          listStyle: { ...activeListStyle, hierarchical: !activeListStyle.hierarchical },
                        });
                      }}
                    >
                      <span className="inline-flex w-4 items-center justify-center mr-1">
                        {activeListStyle?.hierarchical && <Check className="size-3.5" />}
                      </span>
                      계층형 번호 (1.1.)
                    </DropdownMenuItem>
                    {isNumbered && (
                      <div
                        className="flex items-center justify-between gap-2 px-2 py-1.5 text-xs"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <label htmlFor="ribbon-list-start-at" className="text-muted-foreground whitespace-nowrap">
                          시작 번호
                        </label>
                        <Input
                          id="ribbon-list-start-at"
                          type="number"
                          min={1}
                          step={1}
                          aria-label="리본 시작 번호"
                          className="w-16 h-6 px-1.5 text-xs text-right"
                          value={activeListStyle.startAt ?? ''}
                          placeholder="1"
                          onChange={(e) => {
                            const next = updateListStartAt(activeListStyle, e.target.value);
                            if (next) onParagraphStyleChange({ listStyle: next });
                          }}
                        />
                      </div>
                    )}
                    {activeListStyle && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => onParagraphStyleChange({ listStyle: { type: 'none' } })}
                        >
                          목록 해제
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </RibbonRow>
              <RibbonRow>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <RibbonToggleButton
                        {...props}
                        active={false}
                        disabled={paragraphStyleDisabled || !activeListStyle || (activeListStyle.level ?? 0) <= 0}
                        onMouseDown={preventFocus}
                        onClick={() => {
                          if (onIndentList?.(-1)) return;
                          if (!activeListStyle) return;
                          onParagraphStyleChange({ listStyle: { ...activeListStyle, level: Math.max(0, (activeListStyle.level ?? 0) - 1) } });
                        }}
                        aria-label="목록 수준 감소"
                      >
                        <IndentDecrease className="size-4" />
                      </RibbonToggleButton>
                    )}
                  />
                  <TooltipContent>목록 수준 감소</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <RibbonToggleButton
                        {...props}
                        active={false}
                        disabled={paragraphStyleDisabled || !activeListStyle || (activeListStyle.level ?? 0) >= MAX_LIST_LEVEL}
                        onMouseDown={preventFocus}
                        onClick={() => {
                          if (onIndentList?.(1)) return;
                          if (!activeListStyle) return;
                          onParagraphStyleChange({ listStyle: { ...activeListStyle, level: Math.min(MAX_LIST_LEVEL, (activeListStyle.level ?? 0) + 1) } });
                        }}
                        aria-label="목록 수준 증가"
                      >
                        <IndentIncrease className="size-4" />
                      </RibbonToggleButton>
                    )}
                  />
                  <TooltipContent>목록 수준 증가</TooltipContent>
                </Tooltip>
              </RibbonRow>
            </RibbonStack>
          );
        })()}
      </RibbonGroup>
      <RibbonGroup label="금칙처리">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={
                  hangingState.lineStart === true
                    ? <HangLineStartOnIcon className="size-6" />
                    : <HangLineStartOffIcon className="size-6" />
                }
                label="행두걸침"
                active={hangingState.lineStart === true}
                onClick={handleLineStartToggle}
                disabled={paragraphStyleDisabled}
              />
            )}
          />
          <TooltipContent>행두걸침 (행 시작 문장부호 걸침)</TooltipContent>
        </Tooltip>
        <RibbonLargeComboBox
          value={lineEndValue}
          onValueChange={(v) => {
            if (v !== null) handleLineEndChange(v);
          }}
          options={LINE_END_OPTIONS}
          placeholder="행말걸침"
          labelPrefix="행말걸침"
          disabled={paragraphStyleDisabled}
          onMouseDown={preventFocus}
        />
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={
                  paragraphStyleProp?.wordWrap === true
                    ? <WordWrapIcon className="size-6" />
                    : <WordWrapOffIcon className="size-6" />
                }
                label="워드랩"
                active={paragraphStyleProp?.wordWrap === true}
                onClick={handleWordWrapToggle}
                disabled={paragraphStyleDisabled}
              />
            )}
          />
          <TooltipContent>워드랩 (영문·숫자 단위 줄바꿈)</TooltipContent>
        </Tooltip>
        {masterPagesEnabled && onInsertTextVariable && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={(props) => (
                <RibbonLargeButton
                  {...props}
                  icon={<Hash className="size-5" />}
                  label="변수 삽입"
                  onMouseDown={preventFocus}
                />
              )}
            />
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => onInsertTextVariable('pageNumber')}>
                현재 페이지 번호 (#)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onInsertTextVariable('pageCount')}>
                전체 페이지 수 (##)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onInsertTextVariable('sectionName')}>
                챕터/섹션 이름 (§)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </RibbonGroup>
    </>
  );
};

export const TextStyleRibbonGroup = React.memo(TextStyleRibbonGroupImpl);