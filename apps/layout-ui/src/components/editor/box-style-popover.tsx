import * as React from 'react';
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Label } from '@/components/ui/label';
import { UnitInput } from '@/components/ui/unit-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { fetchApi } from '@/lib/api';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import type { ColorInfoListResponse } from '@paper-gen/dto';
import type { BoxRole, BoxBorderStyle, BoxPosition } from 'layout-element/react';
import { Z_INDEX_MAX_LAYOUT } from 'layout-element';
import {
  Layers,
  AlignVerticalJustifyCenter,
  Palette,
  LineStyle,
  SquareDashedTopSolid,
  PanelLeftDashed,
  Tag,
  ShieldAlert,
} from 'lucide-react';

const NULL_VALUE = '__null__';

/**
 * 박스 테두리/배경/여백 관련 스타일 집합. `BoxData` 중 위치 독립적 속성만 모은다.
 * `position`/`zIndex`/`role`/`priority`는 박스 메타데이터 성격이라 함께 포함한다.
 */
export type BoxStyle = {
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  borderTopWidth: number;
  borderRightWidth: number;
  borderBottomWidth: number;
  borderLeftWidth: number;
  borderStyle: BoxBorderStyle;
  borderColor: string;
  backgroundColor: string;
  position: BoxPosition;
  zIndex: number;
  role: BoxRole;
  priority: number;
};

/** 다중 선택 시 충돌 필드는 `undefined`로 표기되는 부분 박스 스타일. */
export type PartialBoxStyle = {
  [K in keyof BoxStyle]?: BoxStyle[K];
};

type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

type LayoutEditorRole = 'layout' | 'template' | 'header' | 'ad' | 'viewer';

/**
 * contentType과 editorRole에 따라 선택 가능한 BoxRole을 필터링한다.
 *
 * - `null` (빈 박스): group-article, group-image + (header: editorRole이 'header'일 때)
 * - `'image'`: image + (ad: editorRole이 'ad'일 때)
 * - `'paragraph'`: title, body, caption, byline
 *
 * @param contentType - 박스의 content 타입
 * @param editorRole - LayoutEditor의 역할
 * @returns 필터링된 BoxRole 옵션 배열
 */
const getRoleOptions = (
  contentType: 'image' | 'paragraph' | null | undefined,
  editorRole: LayoutEditorRole | undefined,
): ReadonlyArray<{ value: BoxRole; label: string }> => {
  if (contentType === 'image') {
    return editorRole === 'ad'
      ? ROLE_OPTIONS_BY_CONTENT_TYPE.imageWithAd
      : ROLE_OPTIONS_BY_CONTENT_TYPE.image;
  }
  if (contentType === 'paragraph') {
    return ROLE_OPTIONS_BY_CONTENT_TYPE.paragraph;
  }
  return editorRole === 'header'
    ? ROLE_OPTIONS_BY_CONTENT_TYPE.boxWithHeader
    : ROLE_OPTIONS_BY_CONTENT_TYPE.box;
};

const ROLE_OPTIONS_BY_CONTENT_TYPE = {
  image: [
    { value: 'image', label: '이미지' },
  ] as const satisfies ReadonlyArray<{ value: BoxRole; label: string }>,
  imageWithAd: [
    { value: 'image', label: '이미지' },
    //    { value: 'ad', label: '광고' },
  ] as const satisfies ReadonlyArray<{ value: BoxRole; label: string }>,
  paragraph: [
    { value: 'title', label: '제목' },
    { value: 'body', label: '본문' },
    { value: 'caption', label: '캡션' },
    { value: 'byline', label: '바이라인' },
  ] as const satisfies ReadonlyArray<{ value: BoxRole; label: string }>,
  box: [
    { value: 'group-article', label: '기사 그룹' },
    { value: 'group-image', label: '이미지 그룹' },
  ] as const satisfies ReadonlyArray<{ value: BoxRole; label: string }>,
  boxWithHeader: [
    { value: 'group-article', label: '기사 그룹' },
    { value: 'group-image', label: '이미지 그룹' },
    //.    { value: 'header', label: '면머리' },
  ] as const satisfies ReadonlyArray<{ value: BoxRole; label: string }>,
};

const BOX_BORDER_STYLE_OPTIONS: ReadonlyArray<{ value: BoxBorderStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
];

const BOX_POSITION_OPTIONS: ReadonlyArray<{ value: BoxPosition; label: string }> = [
  { value: 'static', label: '정적 (컬럼 기반)' },
  { value: 'absolute', label: '절대 (mm 좌표)' },
];

/**
 * `nullableUnitChange` — `UnitInput`의 `onChange`를 number|null 핸들러로 변환.
 * @param handler - 값 변환 후 호출될 콜백
 * @returns React.ChangeEventHandler<HTMLInputElement>
 * @example
 * nullableUnitChange((v) => onBoxStyleChange(buildPartialBoxStyle('paddingTop', v)))
 */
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

/**
 * Popover 트리거/Select 트리거 클릭 시 포커스를 이동시키지 않는다.
 * 툴바 버튼 클릭 후 LayoutDocument의 편집 상태를 해치지 않기 위해 사용한다.
 * @param e - React 마우스 이벤트
 * @returns {void}
 */
const preventFocus = (e: React.MouseEvent): void => {
  e.preventDefault();
  e.stopPropagation();
};

/**
 * 단일 필드 변경만 담은 `PartialBoxStyle`을 생성한다.
 * 값이 `null`이면 해당 필드를 `undefined`로 표기하여 부모가 "값 제거/무시"로 해석하게 한다.
 * @param field - 변경할 박스 스타일 필드명
 * @param value - 새 값. `null`이면 필드가 제거됨을 의미
 * @returns 단일 필드만 포함하는 부분 스타일 객체
 * @example
 * buildPartialBoxStyle('borderStyle', 'dashed') // { borderStyle: 'dashed' }
 * buildPartialBoxStyle('borderColor', null)     // { borderColor: undefined }
 */
function buildPartialBoxStyle(field: keyof BoxStyle, value: number | string | null): PartialBoxStyle {
  const partial: PartialBoxStyle = {};
  (partial as Record<string, number | string | undefined>)[field] = value === null ? undefined : value;
  return partial;
}

/**
 * Props for {@link BoxStylePopover}.
 *
 * 박스 여백, 테두리(상/하/좌/우), 배경/테두리 색상, 테두리 스타일, position 전환,
 * z-index, role, priority를 편집하는 Popover.
 * `boxStyle`가 `undefined`면 (선택된 박스가 없거나 전부 비편집 가능 role) 비활성화된다.
 */
export type BoxStylePopoverProps = {
  /**
   * 선택된 박스들에서 추출한 박스 스타일. `undefined`면 비활성화.
   * 다중 선택에서 값이 충돌하면 해당 필드는 `undefined`로 표시된다.
   */
  boxStyle: PartialBoxStyle | undefined;
  /**
   * 실시간 변경 콜백. {@link TextStylePopover}과 동일하게 모든 컨트롤 편집마다 즉시 발생한다.
   * 확인 버튼은 없다.
   */
  onBoxStyleChange: (style: PartialBoxStyle) => void;
  /**
   * 선택된 박스의 content 타입. `null`이면 빈 박스(이미지/단락 포함하지 않음).
   * role 선택 옵션을 contentType에 따라 필터링한다.
   */
  contentType: 'image' | 'paragraph' | null | undefined;
  /**
   * LayoutEditor의 역할. role/priority 필드의 조건부 표시에 사용한다.
   * - 'header': box 역할에 면머리 옵션 표시
   * - 'ad': image 역할에 광고 옵션 표시
   * - 'template': priority 필드 표시
   */
  editorRole: LayoutEditorRole | undefined;
  /**
   * 현재 선택된 박스 개수. 1개일 때 "선택안함" 옵션을 숨긴다(단일 선택에서는
   * 값을 지우는 것보다 명시적 선택이 자연스럽기 때문).
   */
  boxCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * 선택 대상의 고유 키. 선택 대상이 바뀌거나 팝오버가 열릴 때
   * 숫자 입력 필드의 로컬 상태를 prop과 동기화하는 데 사용된다.
   */
  selectionKey: string;
  /** 트리거 버튼에 표시할 툴팁. */
  tooltip?: string;
};

/**
 * 박스 여백/테두리/색상/position/zIndex/role/priority 편집 Popover.
 *
 * `<Select>` 필드는 `boxStyle` prop에서 직접 읽어오고, 숫자를 직접 타이핑하는
 * `UnitInput` 필드는 로컬 state를 사용한다. 선택 대상이 바뀌거나 팝오버가 열릴 때만
 * 로컬 state를 prop과 동기화하여, 부모의 재렌더링 중에 타이핑 값이 덮어써지는
 * 현상을 방지한다. 사용자가 값을 변경하면 변경된 필드만 `onBoxStyleChange`로 emit한다.
 *
 * {@link TextStylePopover}, {@link ColumnSettingPopover}과 동일한 실시간 적용 패턴을 따른다:
 * 매 편집마다 부모(LayoutEditor)로 부분 스타일을 emit하고, 부모는 이를 선택된
 * `LayoutBoxElement`들의 setter에 직접 반영한다.
 *
 * @param props - {@link BoxStylePopoverProps}
 * @returns Popover trigger + content React 요소
 * @example
 * <BoxStylePopover
 *   boxStyle={selectionBoxStyle}
 *   onBoxStyleChange={handlePopoverBoxStyleChange}
 *   boxCount={selectedLayouts.length}
 *   open={activePopover === 'box-style'}
 *   onOpenChange={(nextOpen) => setActivePopover(nextOpen ? 'box-style' : null)}
 * />
 */
type BoxTypingState = {
  paddingTop: number | null;
  paddingRight: number | null;
  paddingBottom: number | null;
  paddingLeft: number | null;
  borderTopWidth: number | null;
  borderRightWidth: number | null;
  borderBottomWidth: number | null;
  borderLeftWidth: number | null;
  zIndex: number | null;
  priority: number | null;
};

const isBoxTypingField = (field: keyof BoxStyle): field is keyof BoxTypingState =>
  field === 'paddingTop'
  || field === 'paddingRight'
  || field === 'paddingBottom'
  || field === 'paddingLeft'
  || field === 'borderTopWidth'
  || field === 'borderRightWidth'
  || field === 'borderBottomWidth'
  || field === 'borderLeftWidth'
  || field === 'zIndex'
  || field === 'priority';

const setBoxTypingField = (
  prev: BoxTypingState,
  field: keyof BoxTypingState,
  value: number | string | null,
): BoxTypingState => ({
  ...prev,
  [field]: value,
});

const extractBoxTypingState = (prop: PartialBoxStyle | undefined): BoxTypingState => ({
  paddingTop: prop?.paddingTop ?? null,
  paddingRight: prop?.paddingRight ?? null,
  paddingBottom: prop?.paddingBottom ?? null,
  paddingLeft: prop?.paddingLeft ?? null,
  borderTopWidth: prop?.borderTopWidth ?? null,
  borderRightWidth: prop?.borderRightWidth ?? null,
  borderBottomWidth: prop?.borderBottomWidth ?? null,
  borderLeftWidth: prop?.borderLeftWidth ?? null,
  zIndex: prop?.zIndex ?? null,
  priority: prop?.priority ?? null,
});

export function BoxStylePopover({
  boxStyle: boxStyleProp,
  onBoxStyleChange,
  contentType,
  editorRole,
  boxCount,
  open,
  onOpenChange,
  selectionKey,
  tooltip,
}: BoxStylePopoverProps): React.ReactElement {
  const disabled = boxStyleProp === undefined;
  const showNullOption = boxCount !== 1;

  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);
  const [typingState, setTypingState] = React.useState<BoxTypingState>(() =>
    extractBoxTypingState(boxStyleProp),
  );
  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    if (!openChanged && !keyChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    setTypingState(extractBoxTypingState(boxStyleProp));
  }, [open, selectionKey, boxStyleProp]);


  // Popover가 열릴 때 컬러 옵션을 한 번 가져온다.
  React.useEffect(() => {
    if (!open) return;

    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (data) {
          setColorOptions(data.items.map((c) => ({ name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black })));
        }
      })
      .catch(() => { });
  }, [open]);

  /**
   * 사용자가 특정 필드를 변경했을 때 부모로 emit한다.
   * 다른 필드는 현재 prop 그대로 유지되며, 변경된 필드만 전달한다.
   * @param field - 변경된 필드명
   * @param value - 새 값
   * @returns {void}
   */
  const handleChange = React.useCallback(
    (field: keyof BoxStyle, value: number | string | null): void => {
      if (isBoxTypingField(field)) {
        setTypingState((prev) => setBoxTypingField(prev, field, value));
      }
      onBoxStyleChange(buildPartialBoxStyle(field, value));
    },
    [onBoxStyleChange],
  );


  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen, eventDetails): void => {
        if (!nextOpen && eventDetails.reason !== 'trigger-press') return;
        onOpenChange(nextOpen);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <button
                  type="button"
                  onMouseDown={preventFocus}
                  className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground data-[popup-open]:bg-accent data-[popup-open]:text-accent-foreground"
                  aria-label="박스 스타일"
                />
              }
            >
              <Layers className="size-4" />
            </PopoverTrigger>
          }
        />
        <TooltipContent>{tooltip ?? '박스 스타일'}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" side="bottom" className="w-72 max-h-[80vh] overflow-y-auto">
        <PopoverHeader>
          <PopoverTitle>박스 스타일</PopoverTitle>
        </PopoverHeader>
        <div className="flex flex-col gap-3">
          {/* 여백 (padding) — 상/하/좌/우 */}
          <div className="flex flex-col gap-1.5">
            <Label className="flex items-center gap-1.5 text-sm">
              <PanelLeftDashed fontSize="small" />
              여백
            </Label>
            <div className="flex flex-col items-center gap-1.5">
              <UnitInput
                disabled={disabled}
                value={typingState.paddingTop}
                onChange={nullableUnitChange((v) => handleChange('paddingTop', v !== null ? Math.max(0, v) : null))}
                unit="mm"
                step={1}
                min={0}
                className="w-20"
              />
              <div className="flex items-center gap-1.5">
                <UnitInput
                  disabled={disabled}
                  value={typingState.paddingLeft}
                  onChange={nullableUnitChange((v) => handleChange('paddingLeft', v !== null ? Math.max(0, v) : null))}
                  unit="mm"
                  step={1}
                  min={0}
                  className="w-20"
                />
                <div className="size-16 rounded-md border border-input bg-muted/40" />
                <UnitInput
                  disabled={disabled}
                  value={typingState.paddingRight}
                  onChange={nullableUnitChange((v) => handleChange('paddingRight', v !== null ? Math.max(0, v) : null))}
                  unit="mm"
                  step={1}
                  min={0}
                  className="w-20"
                />
              </div>
              <UnitInput
                disabled={disabled}
                value={typingState.paddingBottom}
                onChange={nullableUnitChange((v) => handleChange('paddingBottom', v !== null ? Math.max(0, v) : null))}
                unit="mm"
                step={1}
                min={0}
                className="w-20"
              />
            </div>
          </div>

          <div className="border-t" />

          {/* 테두리 두께 — 상/하/좌/우 */}
          <div className="flex flex-col gap-1.5">
            <Label className="flex items-center gap-1.5 text-sm">
              <SquareDashedTopSolid fontSize="small" />
              테두리
            </Label>
            <div className="flex flex-col items-center gap-1.5">
              <UnitInput
                disabled={disabled}
                value={typingState.borderTopWidth}
                onChange={nullableUnitChange((v) => handleChange('borderTopWidth', v !== null ? Math.max(0, v) : null))}
                unit="mm"
                step={1}
                min={0}
                className="w-20"
              />
              <div className="flex items-center gap-1.5">
                <UnitInput
                  disabled={disabled}
                  value={typingState.borderLeftWidth}
                  onChange={nullableUnitChange((v) => handleChange('borderLeftWidth', v !== null ? Math.max(0, v) : null))}
                  unit="mm"
                  step={1}
                  min={0}
                  className="w-20"
                />
                <div className="size-16 rounded-md border-2 border-dashed border-input bg-muted/40" />
                <UnitInput
                  disabled={disabled}
                  value={typingState.borderRightWidth}
                  onChange={nullableUnitChange((v) => handleChange('borderRightWidth', v !== null ? Math.max(0, v) : null))}
                  unit="mm"
                  step={1}
                  min={0}
                  className="w-20"
                />
              </div>
              <UnitInput
                disabled={disabled}
                value={typingState.borderBottomWidth}
                onChange={nullableUnitChange((v) => handleChange('borderBottomWidth', v !== null ? Math.max(0, v) : null))}
                unit="mm"
                step={1}
                min={0}
                className="w-20"
              />
            </div>
          </div>

          {/* 테두리 스타일 */}
          <div className="flex items-center gap-2">
            <LineStyle className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">스타일</span>
            <Select
              disabled={disabled}
              value={boxStyleProp?.borderStyle ?? NULL_VALUE}
              onValueChange={(value) => handleChange('borderStyle', value === NULL_VALUE ? null : (value as BoxBorderStyle))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {boxStyleProp?.borderStyle != null
                    ? (BOX_BORDER_STYLE_OPTIONS.find((o) => o.value === boxStyleProp.borderStyle)?.label ?? '실선')
                    : '없음'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>없음</SelectItem>
                {BOX_BORDER_STYLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 테두리 색상 */}
          <div className="flex items-center gap-2">
            <Palette className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">테두리</span>
            <Select
              disabled={disabled}
              value={boxStyleProp?.borderColor ?? NULL_VALUE}
              onValueChange={(value) => handleChange('borderColor', value === NULL_VALUE ? null : (value ?? null))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {boxStyleProp?.borderColor ?? '없음'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>없음</SelectItem>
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

          <div className="border-t" />

          {/* 배경색 */}
          <div className="flex items-center gap-2">
            <Palette className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">배경</span>
            <Select
              disabled={disabled}
              value={boxStyleProp?.backgroundColor ?? NULL_VALUE}
              onValueChange={(value) => handleChange('backgroundColor', value === NULL_VALUE ? null : (value ?? null))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {boxStyleProp?.backgroundColor ?? '없음'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>없음</SelectItem>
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

          <div className="border-t" />

          {/* position */}
          <div className="flex items-center gap-2">
            <AlignVerticalJustifyCenter className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">위치 모드</span>
            <Select
              disabled={disabled}
              value={boxStyleProp?.position ?? NULL_VALUE}
              onValueChange={(value) => handleChange('position', value === NULL_VALUE ? null : (value as BoxPosition))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {boxStyleProp?.position != null
                    ? (BOX_POSITION_OPTIONS.find((o) => o.value === boxStyleProp.position)?.label ?? '정적 (컬럼 기반)')
                    : '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {BOX_POSITION_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>


          {/* role — 항상 "선택안함" 표시. role='none'은 유효한 값이므로 단일 선택이어도 해제 가능 */}
          <div className="flex items-center gap-2">
            <Tag className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">역할</span>
            <Select
              disabled={disabled}
              value={boxStyleProp?.role ?? NULL_VALUE}
              onValueChange={(value) => handleChange('role', value === NULL_VALUE ? null : (value as BoxRole))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {boxStyleProp?.role != null
                    ? (getRoleOptions(contentType, editorRole).find((o) => o.value === boxStyleProp.role)?.label ?? '없음')
                    : '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>선택안함</SelectItem>
                {getRoleOptions(contentType, editorRole).map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* zIndex */}
          <div className="flex items-center gap-2">
            <Layers className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">겹침순서</span>
            <UnitInput
              disabled={disabled}
              value={typingState.zIndex}
              onChange={nullableUnitChange((v) => handleChange('zIndex', v !== null ? Math.max(0, Math.min(v, Z_INDEX_MAX_LAYOUT)) : null))}
              unit=""
              step={1}
              min={0}
              max={Z_INDEX_MAX_LAYOUT}
              className="flex-1"
            />
          </div>
          {editorRole === 'template' && (
            <div className="flex items-center gap-2">
              <ShieldAlert className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground w-16 shrink-0">우선순위</span>
              <UnitInput
                disabled={disabled}
                value={typingState.priority}
                onChange={nullableUnitChange((v) => handleChange('priority', v))}
                unit=""
                step={1}
                className="flex-1"
              />
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
