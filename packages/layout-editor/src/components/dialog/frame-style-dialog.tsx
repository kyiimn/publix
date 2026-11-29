import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  Button,
  UnitInput,
  Slider,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cmykToHex,
  Separator,
} from '@publix/ui';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import { useDocumentResources } from '../../contexts';
import type { FrameRole, FrameBorderStyle, FrameBorderRadius, FramePosition } from 'layout-element/react';
import { BOX_POSITION_OPTIONS } from '../frame/frame-position';
import { Z_INDEX_MAX_LAYOUT, normalizeBorderRadius, unpackBorderRadius } from 'layout-element';
import { type LayoutEditorRole, getRoleOptions } from '../frame/frame-role';
import {
  Layers,
  AlignVerticalJustifyCenter,
  Palette,
  LineStyle,
  Tag,
  ShieldAlert,
  Droplet,
  Link2,
  Unlink2,
} from 'lucide-react';

const NULL_VALUE = '__null__';

/**
 * 프레임 테두리/배경/여백 관련 스타일 집합.
 * `position`/`zIndex`/`role`/`priority`는 프레임 메타데이터 성격이라 함께 포함한다.
 */
export type FrameStyle = {
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  borderTopWidth: number;
  borderRightWidth: number;
  borderBottomWidth: number;
  borderLeftWidth: number;
  borderStyle: FrameBorderStyle;
  borderColor: string;
  /** 모서리 둥글기 (단위: mm) — 단일 숫자(일괄) 또는 모서리별 객체. */
  borderRadius?: FrameBorderRadius;
  backgroundColor: string;
  backgroundOpacity: number;
  position: FramePosition;
  zIndex: number;
  role: FrameRole;
  priority: number;
  rotation: number;
  /** 건넌 면 수 (0 = 걸침 없음). 페이지 직속 프레임 전용. */
  crossPageCount?: number;
  /** `position: 'static'` 전용 — 건넌 단 수. */
  crossPageDestWidth?: number;
  /** `position: 'absolute'` 전용 — 건넌 폭(mm). */
  crossPageDestWidthMm?: number;
  /** 마스터 프레임 스태킹 레이어 (`'underlay'` 기본값 / `'overlay'` 전면). */
  masterLayer?: 'underlay' | 'overlay';
  /** 일반 페이지에서 마스터 항목 잠금 해제(Override) 허용 여부 (기본 `true`). */
  allowMasterOverride?: boolean;
  /** 기본 텍스트/이미지 프레임 지정 (`'text' | 'image' | undefined`). */
  primaryFlow?: 'text' | 'image';
};

/** 다중 선택 시 충돌 필드는 `undefined`로 표기되는 부분 프레임 스타일. */
export type PartialFrameStyle = {
  [K in keyof FrameStyle]?: FrameStyle[K];
};

type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

const BOX_BORDER_STYLE_OPTIONS: ReadonlyArray<{ value: FrameBorderStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
];

/**
 * `UnitInput`의 `onChange`를 number|null 핸들러로 변환한다.
 * @param handler - 값 변환 후 호출될 콜백
 * @returns React.ChangeEventHandler<HTMLInputElement>
 * @example
 * nullableUnitChange((v) => onFrameStyleChange(buildPartialFrameStyle('paddingTop', v)))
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
 * 특정 모서리 반경을 변경한 모서리 둥글기 객체를 반환한다.
 * @param value - 기존 모서리 둥글기 값
 * @param corner - 변경할 모서리
 * @param next - 새 반경 (mm)
 * @returns 네 모서리가 모두 채워진 객체
 */
export const setCornerRadius = (
  value: FrameBorderRadius | undefined,
  corner: 'tl' | 'tr' | 'br' | 'bl',
  next: number,
): FrameBorderRadius => {
  const obj = unpackBorderRadius(value);
  return {
    tl: corner === 'tl' ? next : (obj.tl ?? 0),
    tr: corner === 'tr' ? next : (obj.tr ?? 0),
    br: corner === 'br' ? next : (obj.br ?? 0),
    bl: corner === 'bl' ? next : (obj.bl ?? 0),
  };
};

/**
 * 모서리 둥글기 값을 일괄 입력 값으로 축약한다.
 *
 * `normalizeBorderRadius`가 네 모서리가 동일한 양수일 때만 단일 숫자로
 * 정규화하므로, 그 결과가 `number`일 때만 일괄 값을 반환한다. 부분 모서리
 * (`{ tl: 5 }` 등)는 객체로 정규화되므로 `null`(불균일)이 된다.
 *
 * @param value - 모서리 둥글기 값
 * @returns 네 모서리가 균일하면 그 값, 그 외에는 null
 */
export const toBulkRadius = (
  value: FrameBorderRadius | undefined,
): number | null => {
  const normalized = normalizeBorderRadius(value);
  return typeof normalized === 'number' ? normalized : null;
};

type FrameTypingState = {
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



const setFrameTypingField = (
  prev: FrameTypingState,
  field: keyof FrameTypingState,
  value: number | string | null,
): FrameTypingState => ({
  ...prev,
  [field]: value,
});

const extractFrameTypingState = (prop: PartialFrameStyle | undefined): FrameTypingState => ({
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

export type FrameStyleDialogProps = {
  /** 선택된 프레임들의 병합된 프레임 스타일. undefined면 비활성화. */
  frameStyle: PartialFrameStyle | undefined;
  /** 확인 시 프레임 스타일 변경을 일괄 적용할 콜백. */
  onFrameStyleChange: (style: PartialFrameStyle) => void;
  /** 선택된 프레임의 content 타입. null이면 빈 프레임. */
  contentType: 'image' | 'text-frame' | 'table' | null | undefined;
  /** LayoutEditor의 역할. */
  editorRole: LayoutEditorRole | undefined;
  /** 현재 선택된 프레임 개수. 1개일 때 "선택안함" 옵션을 숨긴다. */
  frameCount: number;
  /** Dialog 열림 상태. */
  open: boolean;
  /** Dialog 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /** 걸침 피처 플래그 ON일 때 "건넌 면/단/폭" 입력을 노출한다. */
  showCrossPage?: boolean;
  /** lockup 선택 시 개별 프레임 속성 편집을 비활성화한다. */
  lockupSelected?: boolean;
  /** 마스터 편집 모드일 때 마스터 레이어(`underlay`/`overlay`) 선택을 노출한다. */
  isMasterEditing?: boolean;
  /**
   * 선택 대상의 고유 키. 선택 대상이 바뀌거나 다이얼로그가 열릴 때
   * 로컬 상태를 prop과 동기화하는 데 사용된다.
   */
  selectionKey: string;
};

/**
 * 프레임 여백/테두리/색상/position/zIndex/role/priority 편집 Dialog.
 *
 * 기존 FrameStylePopover와 달리 즉시 반영하지 않고 확인 버튼을 통해 일괄 반영한다.
 * 다중 선택 시에도 작동하며, 일치하지 않는 필드는 undefined로 표시된다.
 * 확인 시 undefined인 필드는 제외하고 적용한다.
 *
 * @param props - {@link FrameStyleDialogProps}
 * @returns Dialog React 요소
 */
export function FrameStyleDialog({
  frameStyle: frameStyleProp,
  onFrameStyleChange,
  contentType,
  editorRole,
  frameCount,
  open,
  onOpenChange,
  selectionKey,
  showCrossPage = false,
  lockupSelected = false,
  isMasterEditing = false,
}: FrameStyleDialogProps): React.ReactElement {
  const disabled = frameStyleProp === undefined || lockupSelected;
  const showNullOption = frameCount !== 1;
  const docResources = useDocumentResources();

  const [fallbackColorOptions, setFallbackColorOptions] = React.useState<ColorOption[]>([]);
  const colorOptions = docResources.hasDocumentContext ? docResources.colorOptions : fallbackColorOptions;
  const [typingState, setTypingState] = React.useState<FrameTypingState>(() =>
    extractFrameTypingState(frameStyleProp),
  );
  // Select/Slider 컨트롤 상태 (localFrameStyle)
  const [localFrameStyle, setLocalFrameStyle] = React.useState<PartialFrameStyle>(() => ({ ...frameStyleProp ?? {} }));
  // 모서리 둥글기 일괄/개별 편집 상태
  const [radiusBulk, setRadiusBulk] = React.useState<boolean>(true);
  const [radiusValue, setRadiusValue] = React.useState<number | null>(null);

  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);
  const prevFrameStyleRef = React.useRef(frameStyleProp);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    const frameStyleChanged = prevFrameStyleRef.current !== frameStyleProp;
    if (!openChanged && !keyChanged && !frameStyleChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    prevFrameStyleRef.current = frameStyleProp;
    setTypingState(extractFrameTypingState(frameStyleProp));
    setLocalFrameStyle({ ...frameStyleProp ?? {} });
    const radius = frameStyleProp?.borderRadius;
    if (typeof radius === 'number') {
      setRadiusBulk(true);
      setRadiusValue(radius);
    } else if (radius !== undefined) {
      setRadiusBulk(false);
      setRadiusValue(null);
    } else {
      setRadiusBulk(true);
      setRadiusValue(null);
    }
  }, [open, selectionKey, frameStyleProp]);

  // Dialog가 열릴 때 컬러 옵션을 한 번 가져온다 (문서 컨텍스트 외부 단독 마운트 시에만).
  React.useEffect(() => {
    if (!open || docResources.hasDocumentContext) return;

    void EditorResourceRegistry.loadColors()
      .then((items) => {
        setFallbackColorOptions(items);
      })
      .catch(() => { });
  }, [open, docResources.hasDocumentContext]);

  // ── 확인: 로컬 편집 상태를 부모에 일괄 반영 ──
  const handleConfirm = React.useCallback((): void => {
    const patch: PartialFrameStyle = {};

    // UnitInput 필드: null이면 건너뛰고, 값이 있으면 적용
    if (typingState.paddingTop !== null) patch.paddingTop = Math.max(0, typingState.paddingTop);
    if (typingState.paddingRight !== null) patch.paddingRight = Math.max(0, typingState.paddingRight);
    if (typingState.paddingBottom !== null) patch.paddingBottom = Math.max(0, typingState.paddingBottom);
    if (typingState.paddingLeft !== null) patch.paddingLeft = Math.max(0, typingState.paddingLeft);
    if (typingState.borderTopWidth !== null) patch.borderTopWidth = Math.max(0, typingState.borderTopWidth);
    if (typingState.borderRightWidth !== null) patch.borderRightWidth = Math.max(0, typingState.borderRightWidth);
    if (typingState.borderBottomWidth !== null) patch.borderBottomWidth = Math.max(0, typingState.borderBottomWidth);
    if (typingState.borderLeftWidth !== null) patch.borderLeftWidth = Math.max(0, typingState.borderLeftWidth);
    const nextRadius = normalizeBorderRadius(localFrameStyle.borderRadius);
    const prevRadius = normalizeBorderRadius(frameStyleProp?.borderRadius);
    if (JSON.stringify(nextRadius) !== JSON.stringify(prevRadius)) {
      patch.borderRadius = nextRadius ?? 0;
    }
    if (typingState.zIndex !== null) patch.zIndex = Math.max(0, Math.min(typingState.zIndex, Z_INDEX_MAX_LAYOUT));
    if (typingState.priority !== null) patch.priority = typingState.priority;

    // Select/Slider 필드: undefined가 아니면 적용 (undefined는 "일치하지 않음"이므로 건너뛰기)
    if (localFrameStyle.borderStyle !== undefined) patch.borderStyle = localFrameStyle.borderStyle;
    if (localFrameStyle.borderColor !== undefined) patch.borderColor = localFrameStyle.borderColor || undefined;
    if (localFrameStyle.backgroundColor !== undefined) patch.backgroundColor = localFrameStyle.backgroundColor || undefined;
    if (localFrameStyle.backgroundOpacity !== undefined) patch.backgroundOpacity = localFrameStyle.backgroundOpacity;
    if (localFrameStyle.position !== undefined) patch.position = localFrameStyle.position;
    if (localFrameStyle.role !== undefined) patch.role = localFrameStyle.role;

    if (showCrossPage) {
      if (localFrameStyle.crossPageCount !== undefined) {
        patch.crossPageCount = Math.max(0, Math.floor(localFrameStyle.crossPageCount));
      }
      if (localFrameStyle.crossPageDestWidth !== undefined) {
        patch.crossPageDestWidth = Math.max(1, Math.floor(localFrameStyle.crossPageDestWidth));
      }
      if (localFrameStyle.crossPageDestWidthMm !== undefined) {
        patch.crossPageDestWidthMm = Math.max(1, localFrameStyle.crossPageDestWidthMm);
      }
    }

    if (isMasterEditing && localFrameStyle.masterLayer !== undefined) {
      patch.masterLayer = localFrameStyle.masterLayer;
    }
    if (
      isMasterEditing
      && localFrameStyle.allowMasterOverride !== undefined
      && localFrameStyle.allowMasterOverride !== frameStyleProp?.allowMasterOverride
    ) {
      patch.allowMasterOverride = localFrameStyle.allowMasterOverride;
    }
    if (
      isMasterEditing
      && 'primaryFlow' in localFrameStyle
      && localFrameStyle.primaryFlow !== frameStyleProp?.primaryFlow
    ) {
      patch.primaryFlow = localFrameStyle.primaryFlow;
    }

    if (Object.keys(patch).length > 0) {
      onFrameStyleChange(patch);
    }

    onOpenChange(false);
  }, [typingState, localFrameStyle, frameStyleProp, onFrameStyleChange, onOpenChange, showCrossPage, isMasterEditing]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="max-w-72 max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            프레임 속성
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {/* 여백 (padding) — 상/하/좌/우 */}
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-col items-center gap-1.5">
              <UnitInput
                disabled={disabled}
                value={typingState.paddingTop}
                onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'paddingTop', v !== null ? Math.max(0, v) : null)))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
              <div className="flex items-center justify-center gap-1.5 relative w-full h-16">
                <UnitInput
                  disabled={disabled}
                  value={typingState.paddingLeft}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'paddingLeft', v !== null ? Math.max(0, v) : null)))}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                  className="w-28 absolute top-1 left-1 bg-popover"
                />
                <div className="size-16 border border-input bg-muted/40 flex items-center justify-center text-sm text-muted-foreground">
                  여백
                </div>
                <UnitInput
                  disabled={disabled}
                  value={typingState.paddingRight}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'paddingRight', v !== null ? Math.max(0, v) : null)))}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                  className="w-28 absolute bottom-1 right-1 bg-popover"
                />
              </div>
              <UnitInput
                disabled={disabled}
                value={typingState.paddingBottom}
                onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'paddingBottom', v !== null ? Math.max(0, v) : null)))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
            </div>
          </div>

          <Separator />

          {/* 테두리 두께 — 상/하/좌/우 */}
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-col items-center gap-1.5">
              <UnitInput
                disabled={disabled}
                value={typingState.borderTopWidth}
                onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'borderTopWidth', v !== null ? Math.max(0, v) : null)))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
              <div className="flex items-center justify-center gap-1.5 relative w-full h-16">
                <UnitInput
                  disabled={disabled}
                  value={typingState.borderLeftWidth}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'borderLeftWidth', v !== null ? Math.max(0, v) : null)))}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                  className="w-28 absolute top-1 left-1 bg-popover"
                />
                <div className="size-16 border-2 border-dashed border-input bg-muted/40 flex items-center justify-center text-sm text-muted-foreground">
                  테두리
                </div>
                <UnitInput
                  disabled={disabled}
                  value={typingState.borderRightWidth}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'borderRightWidth', v !== null ? Math.max(0, v) : null)))}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                  className="w-28 absolute bottom-1 right-1 bg-popover"
                />
              </div>
              <UnitInput
                disabled={disabled}
                value={typingState.borderBottomWidth}
                onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'borderBottomWidth', v !== null ? Math.max(0, v) : null)))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
            </div>
          </div>

          {/* 테두리 스타일 */}
          <div className="flex items-center gap-2">
            <LineStyle className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">스타일</span>
            <Select
              disabled={disabled}
              value={localFrameStyle.borderStyle ?? 'solid'}
              onValueChange={(value) => {
                setLocalFrameStyle((prev) => ({ ...prev, borderStyle: value as FrameBorderStyle }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localFrameStyle.borderStyle != null
                    ? (BOX_BORDER_STYLE_OPTIONS.find((o) => o.value === localFrameStyle.borderStyle)?.label ?? '실선')
                    : '실선'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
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
            <span className="text-xs text-muted-foreground w-16 shrink-0">색상</span>
            <Select
              disabled={disabled}
              value={localFrameStyle.borderColor ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalFrameStyle((prev) => ({ ...prev, borderColor: value === NULL_VALUE ? undefined : (value as string | undefined) }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localFrameStyle.borderColor ?? '없음'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>없음</SelectItem>
                {colorOptions.map((opt) => (
                  <SelectItem key={opt.name} value={opt.name}>
                    <span className="flex items-center gap-2">
                      <span
                        className="inline-block size-3 border border-border"
                        style={{ backgroundColor: cmykToHex(opt.cyan, opt.magenta, opt.yellow, opt.black) }}
                      />
                      {opt.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 모서리 둥글기 */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground shrink-0">모서리 둥글기</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={disabled}
                onClick={() => {
                  if (!radiusBulk) {
                    setRadiusValue(toBulkRadius(localFrameStyle.borderRadius));
                  }
                  setRadiusBulk(!radiusBulk);
                }}
                title={radiusBulk ? '모서리별 편집' : '일괄 편집'}
              >
                {radiusBulk ? <Unlink2 className="size-3.5" /> : <Link2 className="size-3.5" />}
              </Button>
            </div>
            {radiusBulk ? (
              <UnitInput
                disabled={disabled}
                value={radiusValue}
                onChange={nullableUnitChange((v) => {
                  const next = v === null ? 0 : Math.max(0, v);
                  setRadiusValue(v === null ? null : next);
                  setLocalFrameStyle((prev) => ({
                    ...prev,
                    borderRadius: next === 0 ? undefined : next,
                  }));
                })}
                unit="mm"
                step={0.5}
                min={0}
                showStepButtons2
                className="w-28"
              />
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['tl', '좌상'],
                    ['tr', '우상'],
                    ['bl', '좌하'],
                    ['br', '우하'],
                  ] as const
                ).map(([corner, label]) => (
                  <div key={corner} className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-muted-foreground">{label}</span>
                    <UnitInput
                      disabled={disabled}
                      id={`corner-radius-${corner}`}
                      value={unpackBorderRadius(localFrameStyle.borderRadius)[corner]}
                      onChange={nullableUnitChange((v) => {
                        const next = v === null ? 0 : Math.max(0, v);
                        setLocalFrameStyle((prev) => ({
                          ...prev,
                          borderRadius: setCornerRadius(prev.borderRadius, corner, next),
                        }));
                      })}
                      unit="mm"
                      step={0.5}
                      min={0}
                      showStepButtons2
                      className="w-full"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <Separator />

          {/* 배경색 */}
          <div className="flex items-center gap-2">
            <Palette className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">배경</span>
            <Select
              disabled={disabled}
              value={localFrameStyle.backgroundColor ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalFrameStyle((prev) => ({ ...prev, backgroundColor: value === NULL_VALUE ? undefined : (value as string | undefined) }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localFrameStyle.backgroundColor ?? '없음'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>없음</SelectItem>
                {colorOptions.map((opt) => (
                  <SelectItem key={opt.name} value={opt.name}>
                    <span className="flex items-center gap-2">
                      <span
                        className="inline-block size-3 border border-border"
                        style={{ backgroundColor: cmykToHex(opt.cyan, opt.magenta, opt.yellow, opt.black) }}
                      />
                      {opt.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 배경색 투명도 */}
          <div className="flex items-center gap-2">
            <Droplet className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">배경 투명도</span>
            <Slider
              disabled={disabled}
              className="flex-1"
              min={0}
              max={100}
              step={1}
              value={[Math.round((localFrameStyle.backgroundOpacity ?? 1) * 100)]}
              onValueChange={(value) => {
                const pct = Array.isArray(value) ? value[0] : value;
                if (pct == null) return;
                setLocalFrameStyle((prev) => ({ ...prev, backgroundOpacity: pct / 100 }));
              }}
            />
            <span className="text-xs tabular-nums w-9 text-right shrink-0">
              {Math.round((localFrameStyle.backgroundOpacity ?? 1) * 100)}%
            </span>
          </div>

          <Separator />

          {/* position */}
          <div className="flex items-center gap-2">
            <AlignVerticalJustifyCenter className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">위치 모드</span>
            <Select
              disabled={disabled}
              value={localFrameStyle.position ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalFrameStyle((prev) => ({ ...prev, position: (value === NULL_VALUE ? undefined : value) as FramePosition | undefined }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localFrameStyle.position != null
                    ? (BOX_POSITION_OPTIONS.find((o) => o.value === localFrameStyle.position)?.label ?? '정적 (컬럼 기반)')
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

          {showCrossPage && (
            <>
              <div className="flex items-center gap-2">
                <Layers className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground w-16 shrink-0">건넌 면</span>
                <UnitInput
                  disabled={disabled}
                  value={localFrameStyle.crossPageCount ?? null}
                  onChange={nullableUnitChange((v) => setLocalFrameStyle((prev) => ({ ...prev, crossPageCount: v ?? 0 })))}
                  unit=""
                  step={1}
                  min={0}
                  showStepButtons
                  className="flex-1"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground w-16 shrink-0">
                  {localFrameStyle.position === 'absolute' ? '건넌 폭' : '건넌 단'}
                </span>
                <UnitInput
                  disabled={disabled}
                  value={(localFrameStyle.position === 'absolute'
                    ? localFrameStyle.crossPageDestWidthMm
                    : localFrameStyle.crossPageDestWidth) ?? null}
                  onChange={nullableUnitChange((v) => setLocalFrameStyle((prev) => prev.position === 'absolute'
                    ? { ...prev, crossPageDestWidthMm: v ?? 1 }
                    : { ...prev, crossPageDestWidth: v != null ? Math.max(1, Math.floor(v)) : 1 }))}
                  unit={localFrameStyle.position === 'absolute' ? 'mm' : ''}
                  step={1}
                  min={1}
                  showStepButtons
                  className="flex-1"
                />
              </div>
            </>
          )}

          {/* role */}
          <div className="flex items-center gap-2">
            <Tag className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">역할</span>
            <Select
              disabled={disabled}
              value={localFrameStyle.role ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalFrameStyle((prev) => ({ ...prev, role: value === NULL_VALUE ? undefined : (value as FrameRole | undefined) }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localFrameStyle.role != null
                    ? (getRoleOptions(contentType, editorRole).find((o) => o.value === localFrameStyle.role)?.label ?? '없음')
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
              onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'zIndex', v !== null ? Math.max(0, Math.min(v, Z_INDEX_MAX_LAYOUT)) : null)))}
              unit=""
              step={1}
              min={0}
              max={Z_INDEX_MAX_LAYOUT}
              showStepButtons
              className="flex-1"
            />
          </div>
          {isMasterEditing && (
            <div className="flex items-center gap-2">
              <Layers className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground w-16 shrink-0">마스터 레이어</span>
              <Select
                disabled={disabled}
                value={localFrameStyle.masterLayer ?? NULL_VALUE}
                onValueChange={(value) => {
                  setLocalFrameStyle((prev) => ({
                    ...prev,
                    masterLayer: value === NULL_VALUE ? undefined : (value as 'underlay' | 'overlay'),
                  }));
                }}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue>
                    {localFrameStyle.masterLayer === 'overlay'
                      ? '전면 (일반 프레임 위)'
                      : localFrameStyle.masterLayer === 'underlay'
                        ? '바탕 (일반 프레임 뒤)'
                        : '선택안함'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                  <SelectItem value="underlay">바탕 (일반 프레임 뒤)</SelectItem>
                  <SelectItem value="overlay">전면 (일반 프레임 위)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {isMasterEditing && (
            <div className="flex items-center gap-2">
              <Layers className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground w-16 shrink-0">해제 허용</span>
              <Select
                disabled={disabled || localFrameStyle.primaryFlow !== undefined}
                value={
                  localFrameStyle.primaryFlow !== undefined
                    ? 'true'
                    : localFrameStyle.allowMasterOverride === undefined
                      ? NULL_VALUE
                      : localFrameStyle.allowMasterOverride
                        ? 'true'
                        : 'false'
                }
                onValueChange={(value) => {
                  setLocalFrameStyle((prev) => ({
                    ...prev,
                    allowMasterOverride: value === NULL_VALUE ? undefined : value === 'true',
                  }));
                }}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue>
                    {localFrameStyle.primaryFlow !== undefined
                      ? '허용 (기본 흐름 고정)'
                      : localFrameStyle.allowMasterOverride === false
                        ? '차단 (페이지에서 해제 불가)'
                        : localFrameStyle.allowMasterOverride === true
                          ? '허용 (기본)'
                          : '선택안함'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                  <SelectItem value="true">허용 (기본)</SelectItem>
                  <SelectItem value="false">차단 (페이지에서 해제 불가)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {isMasterEditing && frameCount === 1 && (contentType === 'text-frame' || contentType === 'image') && (
            <div className="flex items-center gap-2">
              <Tag className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground w-16 shrink-0">기본 흐름</span>
              <Select
                disabled={disabled}
                value={localFrameStyle.primaryFlow ?? NULL_VALUE}
                onValueChange={(value) => {
                  const nextFlow = value === NULL_VALUE ? undefined : (value as 'text' | 'image');
                  setLocalFrameStyle((prev) => ({
                    ...prev,
                    primaryFlow: nextFlow,
                    ...(nextFlow !== undefined && { allowMasterOverride: true }),
                  }));
                }}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue>
                    {localFrameStyle.primaryFlow === 'text'
                      ? '기본 텍스트 (P·T)'
                      : localFrameStyle.primaryFlow === 'image'
                        ? '기본 이미지 (P·I)'
                        : '없음'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NULL_VALUE}>없음</SelectItem>
                  {contentType === 'text-frame' && (
                    <SelectItem value="text">기본 텍스트 (P·T)</SelectItem>
                  )}
                  {contentType === 'image' && (
                    <SelectItem value="image">기본 이미지 (P·I)</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
          )}
          {editorRole === 'template' && (
            <div className="flex items-center gap-2">
              <ShieldAlert className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground w-16 shrink-0">우선순위</span>
              <UnitInput
                disabled={disabled}
                value={typingState.priority}
                onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'priority', v)))}
                unit=""
                step={1}
                showStepButtons
                className="flex-1"
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button onClick={handleConfirm}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}