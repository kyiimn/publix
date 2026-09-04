import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { UnitInput } from '@/components/ui/unit-input';
import { ImageIcon, Scaling } from 'lucide-react';
import type { ImageObjectFit, OverlapMode } from 'layout-element/react';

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

const NULL_VALUE = '__null__';

const OBJECT_FIT_OPTIONS: ReadonlyArray<{ value: ImageObjectFit; label: string }> = [
  { value: 'cover', label: '채우기' },
  { value: 'contain', label: '맞추기' },
  { value: 'fill', label: '늘리기' },
  { value: 'none', label: '사용자정의' },
];

const OVERLAP_MODE_OPTIONS: ReadonlyArray<{ value: OverlapMode; label: string }> = [
  { value: 'path', label: '이미지 윤곽' },
  { value: 'box', label: '박스 기준' },
  { value: 'none', label: '없음' },
];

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

function buildPartialImageStyle(
  field: keyof ImageStyle,
  value: number | string | OverlapPadding | OverlapMode | null,
): PartialImageStyle {
  const partial: PartialImageStyle = {};
  (partial as Record<string, number | string | OverlapPadding | OverlapMode | undefined>)[field] =
    value === null ? undefined : value;
  return partial;
}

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

const OVERLAP_PADDING_FIELD_MAP: Readonly<Record<'top' | 'right' | 'bottom' | 'left', keyof ImageTypingState>> = {
  top: 'overlapPaddingTop',
  right: 'overlapPaddingRight',
  bottom: 'overlapPaddingBottom',
  left: 'overlapPaddingLeft',
};

export type ImageStyleDialogProps = {
  /** 선택된 이미지 박스(들)의 병합된 이미지 스타일. undefined면 비활성화. */
  imageStyle: PartialImageStyle | undefined;
  /** 확인 시 이미지 스타일 변경을 일괄 적용할 콜백. */
  onImageStyleChange: (style: PartialImageStyle) => void;
  /** 현재 선택된 이미지 박스 개수. 1개일 때 "선택안함" 옵션을 숨긴다. */
  imageBoxCount: number;
  /** Dialog 열림 상태. */
  open: boolean;
  /** Dialog 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /** 선택 대상의 고유 키. */
  selectionKey: string;
};

/**
 * 이미지 스타일 편집 Dialog.
 *
 * 기존 ImageStylePopover와 달리 즉시 반영하지 않고 확인 버튼을 통해 일괄 반영한다.
 * objectFit이 'none'(사용자정의)일 때만 x/y/너비/높이 필드를 표시하고,
 * 다른 objectFit에서는 위치를 엔진이 자동 계산하므로 숨긴다.
 */
export function ImageStyleDialog({
  imageStyle: imageStyleProp,
  onImageStyleChange,
  imageBoxCount,
  open,
  onOpenChange,
  selectionKey,
}: ImageStyleDialogProps): React.ReactElement {
  const disabled = imageStyleProp === undefined;
  const showNullOption = imageBoxCount !== 1;

  const [typingState, setTypingState] = React.useState<ImageTypingState>(() =>
    extractImageTypingState(imageStyleProp),
  );
  // Select 필드 상태 (localImageStyle)
  const [localImageStyle, setLocalImageStyle] = React.useState<PartialImageStyle>(() => ({ ...imageStyleProp ?? {} }));

  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);
  const prevImageStyleRef = React.useRef(imageStyleProp);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    const imageStyleChanged = prevImageStyleRef.current !== imageStyleProp;
    if (!openChanged && !keyChanged && !imageStyleChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    prevImageStyleRef.current = imageStyleProp;
    setTypingState(extractImageTypingState(imageStyleProp));
    setLocalImageStyle({ ...imageStyleProp ?? {} });
  }, [open, selectionKey, imageStyleProp]);

  const positionEditable = localImageStyle.objectFit === 'none';

  const handleConfirm = React.useCallback((): void => {
    const patch: PartialImageStyle = {};

    // Select/Slider 필드: undefined가 아니면 적용
    if (localImageStyle.objectFit !== undefined) patch.objectFit = localImageStyle.objectFit;
    if (localImageStyle.overlapMode !== undefined) patch.overlapMode = localImageStyle.overlapMode;

    // objectFit이 'none'일 때만 x/y/width/height 적용
    if (positionEditable) {
      if (typingState.x !== null) patch.x = typingState.x;
      if (typingState.y !== null) patch.y = typingState.y;
      if (typingState.width !== null) patch.width = typingState.width;
      if (typingState.height !== null) patch.height = typingState.height;
    }

    // overlapPadding 항상 적용
    const overlapPadding: OverlapPadding = {
      top: typingState.overlapPaddingTop ?? 0,
      right: typingState.overlapPaddingRight ?? 0,
      bottom: typingState.overlapPaddingBottom ?? 0,
      left: typingState.overlapPaddingLeft ?? 0,
    };
    patch.overlapPadding = overlapPadding;

    if (Object.keys(patch).length > 0) {
      onImageStyleChange(patch);
    }

    onOpenChange(false);
  }, [localImageStyle, typingState, positionEditable, onImageStyleChange, onOpenChange]);

  const handleOverlapPaddingChange = React.useCallback(
    (direction: 'top' | 'right' | 'bottom' | 'left', value: number | null): void => {
      setTypingState((prev) => ({
        ...prev,
        [OVERLAP_PADDING_FIELD_MAP[direction]]: value,
      }));
    },
    [],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="max-w-72 max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            이미지 속성
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {/* objectFit */}
          <div className="flex items-center gap-2">
            <Scaling className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">맞춤</span>
            <Select
              disabled={disabled}
              value={localImageStyle.objectFit ?? NULL_VALUE}
              onValueChange={(value): void => {
                const fit = value === NULL_VALUE ? undefined : (value as ImageObjectFit | undefined);
                setLocalImageStyle((prev) => ({ ...prev, objectFit: fit }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localImageStyle.objectFit != null
                    ? (OBJECT_FIT_OPTIONS.find((o) => o.value === localImageStyle.objectFit)?.label ?? '채우기 (cover)')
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

          {/* X / Y / 너비 / 높이 — objectFit이 'none'일 때만 표시 */}
          {positionEditable && (
            <>
              <div className="border-t" />
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground w-16 shrink-0">X</span>
                <UnitInput
                  disabled={disabled}
                  value={typingState.x}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => ({ ...prev, x: v })))}
                  unit="mm"
                  step={0.1}
                  showStepButtons
                  className="flex-1"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground w-16 shrink-0">Y</span>
                <UnitInput
                  disabled={disabled}
                  value={typingState.y}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => ({ ...prev, y: v })))}
                  unit="mm"
                  step={0.1}
                  showStepButtons
                  className="flex-1"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground w-16 shrink-0">너비</span>
                <UnitInput
                  disabled={disabled}
                  value={typingState.width}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => ({ ...prev, width: v })))}
                  unit="mm"
                  step={0.1}
                  showStepButtons
                  className="flex-1"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground w-16 shrink-0">높이</span>
                <UnitInput
                  disabled={disabled}
                  value={typingState.height}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => ({ ...prev, height: v })))}
                  unit="mm"
                  step={0.1}
                  showStepButtons
                  className="flex-1"
                />
              </div>
            </>
          )}

          <div className="border-t" />

          {/* overlapPadding — 상/하/좌/우 십자 배열 */}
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
            {/* overlapMode */}
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground w-16 shrink-0">모드</span>
              <Select
                disabled={disabled}
                value={localImageStyle.overlapMode ?? NULL_VALUE}
                onValueChange={(value): void => {
                  const mode = value === NULL_VALUE ? undefined : (value as OverlapMode | undefined);
                  setLocalImageStyle((prev) => ({ ...prev, overlapMode: mode }));
                }}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue>
                    {localImageStyle.overlapMode != null
                      ? (OVERLAP_MODE_OPTIONS.find((o) => o.value === localImageStyle.overlapMode)?.label ?? '이미지 윤곽')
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
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button onClick={handleConfirm}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}