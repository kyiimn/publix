import * as React from 'react';
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { UnitInput } from '@/components/ui/unit-input';
import { BringToFront, ImageIcon, Scaling } from 'lucide-react';
import type { ImageObjectFit, OverlapMode } from 'layout-element/react';

/**
 * 이미지 스타일 편집에 사용할 수 있는 objectFit 옵션.
 * @readonly
 */
const OBJECT_FIT_OPTIONS: ReadonlyArray<{ value: ImageObjectFit; label: string }> = [
  { value: 'cover', label: '채우기' },
  { value: 'contain', label: '맞추기' },
  { value: 'fill', label: '늘리기' },
  { value: 'none', label: '사용자정의' },
];

/**
 * 이미지 오버랩 모드 편집에 사용할 수 있는 overlapMode 옵션.
 * @readonly
 *
 * - `path`: 이미지 불투명 픽셀 윤곽을 따라 텍스트가 흐른다 (기본값).
 * - `box`: 이미지 박스 전체를 사각형으로 취급하여 텍스트가 그 주변을 흐른다.
 * - `none`: 오버랩 회피를 하지 않고 이미지가 텍스트 위를 덮는다.
 */
const OVERLAP_MODE_OPTIONS: ReadonlyArray<{ value: OverlapMode; label: string }> = [
  { value: 'path', label: '이미지 윤곽' },
  { value: 'box', label: '박스 기준' },
  { value: 'none', label: '없음' },
];

/**
 * `overlapPadding`이 숫자(균등) 또는 객체(비대칭)일 수 있으므로
 * 편집 UI에서는 항상 객체 형태로 다룬다.
 */
export type OverlapPadding = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export type ImageStyle = {
  objectFit: ImageObjectFit;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  overlapMode: OverlapMode;
  overlapPadding: OverlapPadding;
};

export type PartialImageStyle = {
  [K in keyof ImageStyle]?: ImageStyle[K];
};

const NULL_VALUE = '__null__';

/**
 * `overlapPadding` 값을 OverlapPadding 객체로 정규화한다.
 * 숫자(균등) 또는 undefined인 경우 기본값(0)으로 채운다.
 *
 * @param raw - ImageData.overlapPadding 원본 값
 * @returns 정규화된 OverlapPadding 객체
 *
 * @example
 * normalizeOverlapPadding(5)        // { top: 5, right: 5, bottom: 5, left: 5 }
 * normalizeOverlapPadding({ top: 2 }) // { top: 2, right: 0, bottom: 0, left: 0 }
 * normalizeOverlapPadding(undefined)  // { top: 0, right: 0, bottom: 0, left: 0 }
 */
export function normalizeOverlapPadding(
  raw: number | { top?: number; right?: number; bottom?: number; left?: number } | undefined,
): OverlapPadding {
  if (raw === undefined || raw === null) {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  if (typeof raw === 'number') {
    return { top: raw, right: raw, bottom: raw, left: raw };
  }
  return {
    top: raw.top ?? 0,
    right: raw.right ?? 0,
    bottom: raw.bottom ?? 0,
    left: raw.left ?? 0,
  };
}

/**
 * 단일 이미지 스타일 필드 변경만 담은 객체를 생성한다.
 *
 * @param field - 변경할 필드명
 * @param value - 새 값. `null`이면 필드를 undefined로 설정(선택안함)
 * @returns 변경된 필드만 담은 partial 객체
 *
 * @example
 * buildPartialImageStyle('objectFit', 'none') // { objectFit: 'none' }
 * buildPartialImageStyle('overlapMode', 'box') // { overlapMode: 'box' }
 * buildPartialImageStyle('x', null)             // { x: undefined }
 */
function buildPartialImageStyle(
  field: keyof ImageStyle,
  value: number | string | OverlapPadding | OverlapMode | null,
): PartialImageStyle {
  const partial: PartialImageStyle = {};
  (partial as Record<string, number | string | OverlapPadding | OverlapMode | undefined>)[field] =
    value === null ? undefined : value;
  return partial;
}

/**
 * Popover 트리거/Select 트리거/Button 클릭 시 포커스를 이동시키지 않는다.
 * 포커스가 이동하면 EditManager가 textEditMode를 비활성화시키기 때문이다.
 * @param e - 마우스/포커스 이벤트
 * @returns {void}
 */
const preventFocus = (e: React.MouseEvent | React.FocusEvent): void => {
  e.preventDefault();
  e.stopPropagation();
};

/**
 * 숫자 입력값의 null/빈문자열을 핸들러가 기대하는 number|null로 변환한다.
 *
 * @param handler - 변환된 값을 받을 콜백
 * @returns React 입력 onChange 핸들러
 *
 * @example
 * nullableUnitChange((v) => handleChange('x', v))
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

/** overlapPadding 숫자 입력 필드의 로컬 타이핑 상태. */
type OverlapPaddingTypingState = {
  top: number | null;
  right: number | null;
  bottom: number | null;
  left: number | null;
};

/** 이미지 스타일 숫자 입력 필드의 로컬 타이핑 상태. */
type ImageTypingState = {
  x: number | null;
  y: number | null;
  width: number | null;
  height: number | null;
  overlapPaddingTop: number | null;
  overlapPaddingRight: number | null;
  overlapPaddingBottom: number | null;
  overlapPaddingLeft: number | null;
};

const isTypingField = (field: keyof ImageTypingState): boolean =>
  field === 'x'
  || field === 'y'
  || field === 'width'
  || field === 'height'
  || field === 'overlapPaddingTop'
  || field === 'overlapPaddingRight'
  || field === 'overlapPaddingBottom'
  || field === 'overlapPaddingLeft';

/**
 * ImageStyle prop에서 로컬 타이핑 상태를 추출한다.
 *
 * @param prop - 부모로부터 받은 PartialImageStyle
 * @returns 타이핑 상태 초기값
 */
const extractImageTypingState = (prop: PartialImageStyle | undefined): ImageTypingState => ({
  x: prop?.x ?? null,
  y: prop?.y ?? null,
  width: prop?.width ?? null,
  height: prop?.height ?? null,
  overlapPaddingTop: prop?.overlapPadding?.top ?? null,
  overlapPaddingRight: prop?.overlapPadding?.right ?? null,
  overlapPaddingBottom: prop?.overlapPadding?.bottom ?? null,
  overlapPaddingLeft: prop?.overlapPadding?.left ?? null,
});

/**
 * overlapPadding 필드명을 ImageTypingState 키로 매핑.
 * @readonly
 */
const OVERLAP_PADDING_FIELD_MAP: Readonly<Record<'top' | 'right' | 'bottom' | 'left', keyof ImageTypingState>> = {
  top: 'overlapPaddingTop',
  right: 'overlapPaddingRight',
  bottom: 'overlapPaddingBottom',
  left: 'overlapPaddingLeft',
};

/**
 * Props for {@link ImageStylePopover}.
 *
 * 선택된 이미지 박스(들)의 objectFit, 위치, 크기, overlapPadding을 편집하는 Popover.
 * `imageStyle`가 `undefined`면 (선택된 이미지 박스가 없으면) 비활성화된다.
 */
export type ImageStylePopoverProps = {
  /**
   * 선택된 이미지 박스(들)에서 추출한 이미지 스타일. `undefined`면 비활성화.
   * 다중 선택에서 값이 충돌하면 해당 필드는 `undefined`로 표시된다.
   */
  imageStyle: PartialImageStyle | undefined;
  /**
   * 실시간 변경 콜백. 모든 컨트롤 편집마다 즉시 발생한다.
   * 확인 버튼은 없다.
   */
  onImageStyleChange: (style: PartialImageStyle) => void;
  /**
   * 현재 선택된 이미지 박스 개수. 1개일 때 "선택안함" 옵션을 숨긴다.
   */
  imageBoxCount: number;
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
 * 이미지 스타일 편집 Popover.
 *
 * objectFit 콤보, x/y/width/height (objectFit이 none일 때만),
 * overlapPadding (십자 배열)을 편집한다.
 *
 * @param props - {@link ImageStylePopoverProps}
 * @returns 이미지 스타일 Popover JSX
 *
 * @example
 * ```tsx
 * <ImageStylePopover
 *   imageStyle={selectionImageStyle}
 *   onImageStyleChange={handlePopoverImageStyleChange}
 *   imageBoxCount={imageBoxCount}
 *   open={activePopover === 'image-style'}
 *   selectionKey={buildSelectionKey(selectedLayouts)}
 *   onOpenChange={(nextOpen) => setActivePopover(nextOpen ? 'image-style' : null)}
 * />
 * ```
 */
export function ImageStylePopover({
  imageStyle: imageStyleProp,
  onImageStyleChange,
  imageBoxCount,
  open,
  onOpenChange,
  selectionKey,
  tooltip,
}: ImageStylePopoverProps): React.ReactElement {
  const disabled = imageStyleProp === undefined;
  const showNullOption = imageBoxCount !== 1;
  /** objectFit이 'none'일 때만 x/y/width/height 편집 가능. cover/contain/fill은 엔진이 자동 계산하므로 비활성화. */
  const positionEditable = imageStyleProp?.objectFit === 'none';

  const [typingState, setTypingState] = React.useState<ImageTypingState>(() =>
    extractImageTypingState(imageStyleProp),
  );
  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);
  const prevObjectFitRef = React.useRef(imageStyleProp?.objectFit);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    const objectFitChanged = prevObjectFitRef.current !== imageStyleProp?.objectFit;
    if (!openChanged && !keyChanged && !objectFitChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    prevObjectFitRef.current = imageStyleProp?.objectFit;
    setTypingState(extractImageTypingState(imageStyleProp));
  }, [open, selectionKey, imageStyleProp]);

  /**
   * 사용자가 특정 필드를 변경했을 때 부모로 emit한다.
   * 다른 필드는 현재 prop 그대로 유지되며, 변경된 필드만 전달한다.
   *
   * @param field - 변경된 필드명
   * @param value - 새 값
   * @returns {void}
   */
  const handleChange = React.useCallback(
    (field: keyof ImageStyle, value: number | string | OverlapPadding | OverlapMode | null): void => {
      if (isTypingField(field as keyof ImageTypingState)) {
        setTypingState((prev) => ({
          ...prev,
          [field]: value,
        }));
      }
      onImageStyleChange(buildPartialImageStyle(field, value));
    },
    [onImageStyleChange],
  );

  /**
   * overlapPadding의 특정 방향 값을 변경한다.
   * 변경 시 전체 overlapPadding 객체를 재구성하여 부모로 전달한다.
   *
   * @param direction - 변경할 방향 ('top' | 'right' | 'bottom' | 'left')
   * @param value - 새 값 (null이면 undefined로 전달)
   * @returns {void}
   */
  const handleOverlapPaddingChange = React.useCallback(
    (direction: 'top' | 'right' | 'bottom' | 'left', value: number | null): void => {
      setTypingState((prev) => ({
        ...prev,
        [OVERLAP_PADDING_FIELD_MAP[direction]]: value,
      }));
      const current = imageStyleProp?.overlapPadding ?? { top: 0, right: 0, bottom: 0, left: 0 };
      const next: OverlapPadding = {
        ...current,
        [direction]: value ?? 0,
      };
      onImageStyleChange({ overlapPadding: next });
    },
    [imageStyleProp, onImageStyleChange],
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
                  className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground data-popup-open:bg-accent data-popup-open:text-accent-foreground"
                  aria-label="이미지 스타일"
                />
              }
            >
              <ImageIcon className="size-4" />
            </PopoverTrigger>
          }
        />
        <TooltipContent>{tooltip ?? '이미지 스타일'}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" side="bottom" className="w-72 max-h-[80vh] overflow-y-auto">
        <PopoverHeader>
          <PopoverTitle className="flex flex-row gap-2 items-center">
            <ImageIcon fontSize="small" />
            이미지 스타일
          </PopoverTitle>
        </PopoverHeader>
        <div className="flex flex-col gap-3">
          {/* objectFit */}
          <div className="flex items-center gap-2">
            <Scaling className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">맞춤</span>
            <Select
              disabled={disabled}
              value={imageStyleProp?.objectFit ?? NULL_VALUE}
              onValueChange={(value): void => {
                handleChange('objectFit', value === NULL_VALUE ? null : (value as ImageObjectFit));
              }}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {imageStyleProp?.objectFit != null
                    ? (OBJECT_FIT_OPTIONS.find((o) => o.value === imageStyleProp.objectFit)?.label ?? '채우기 (cover)')
                    : '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {OBJECT_FIT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* X / Y / 너비 / 높이 — objectFit이 'none'일 때만 편집 가능 */}
          <div className="border-t" />
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground w-16 shrink-0">X</span>
            <UnitInput
              disabled={disabled || !positionEditable}
              value={typingState.x}
              onChange={nullableUnitChange((v) => handleChange('x', v))}
              unit="mm"
              step={0.1}
              showStepButtons
              className="flex-1"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground w-16 shrink-0">Y</span>
            <UnitInput
              disabled={disabled || !positionEditable}
              value={typingState.y}
              onChange={nullableUnitChange((v) => handleChange('y', v))}
              unit="mm"
              step={0.1}
              showStepButtons
              className="flex-1"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground w-16 shrink-0">너비</span>
            <UnitInput
              disabled={disabled || !positionEditable}
              value={typingState.width}
              onChange={nullableUnitChange((v) => handleChange('width', v))}
              unit="mm"
              step={0.1}
              showStepButtons
              className="flex-1"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground w-16 shrink-0">높이</span>
            <UnitInput
              disabled={disabled || !positionEditable}
              value={typingState.height}
              onChange={nullableUnitChange((v) => handleChange('height', v))}
              unit="mm"
              step={0.1}
              showStepButtons
              className="flex-1"
            />
          </div>

          <div className="border-t" />

          {/* overlapPadding — 상/하/좌/우 십자 배열 (BoxStylePopover padding과 동일 레이아웃) */}
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              오버랩
            </span>
            <div className="flex flex-col items-center gap-1.5">
              <UnitInput
                disabled={disabled}
                value={typingState.overlapPaddingTop}
                onChange={nullableUnitChange((v) => handleOverlapPaddingChange('top', v !== null ? Math.max(0, v) : null))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
              <div className="flex items-center justify-center gap-1.5 relative w-full h-16">
                <UnitInput
                  disabled={disabled}
                  value={typingState.overlapPaddingLeft}
                  onChange={nullableUnitChange((v) => handleOverlapPaddingChange('left', v !== null ? Math.max(0, v) : null))}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                  className="w-28 absolute top-1 left-1 bg-popover"
                />
                <div className="size-16 rounded-md border border-input bg-muted/40 flex items-center justify-center text-xs text-muted-foreground">
                  여백
                </div>
                <UnitInput
                  disabled={disabled}
                  value={typingState.overlapPaddingRight}
                  onChange={nullableUnitChange((v) => handleOverlapPaddingChange('right', v !== null ? Math.max(0, v) : null))}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                  className="w-28 absolute bottom-1 right-1 bg-popover"
                />
              </div>
              <UnitInput
                disabled={disabled}
                value={typingState.overlapPaddingBottom}
                onChange={nullableUnitChange((v) => handleOverlapPaddingChange('bottom', v !== null ? Math.max(0, v) : null))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
            </div>

            <div className="border-t" />
            {/* overlapMode — 오버랩 회피 방식 */}
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground w-16 shrink-0">모드</span>
              <Select
                disabled={disabled}
                value={imageStyleProp?.overlapMode ?? NULL_VALUE}
                onValueChange={(value): void => {
                  handleChange('overlapMode', value === NULL_VALUE ? null : (value as OverlapMode));
                }}
              >
                <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                  <SelectValue>
                    {imageStyleProp?.overlapMode != null
                      ? (OVERLAP_MODE_OPTIONS.find((o) => o.value === imageStyleProp.overlapMode)?.label ?? '이미지 윤곽')
                      : '선택안함'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                  {OVERLAP_MODE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}