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
import type { FrameRole, FrameBorderStyle, FrameBorderRadius, FrameShape, FramePosition, LineStrokeStyle, LineCap, LineArrowhead } from 'layout-element/react';
import { BOX_POSITION_OPTIONS } from '../frame/frame-position';
import { LineStyleSection } from './line-style-section';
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
  ArrowUpToLine,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  Square,
  Circle,
  Shapes,
} from 'lucide-react';
import {
  BorderTopIcon,
  BorderRightIcon,
  BorderBottomIcon,
  BorderLeftIcon,
  BorderStyleSolidIcon,
  BorderStyleDottedIcon,
  BorderStyleDashedIcon,
} from '../../icons';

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
  /** 외곽 경계 형태 (`'rect'` 기본 / `'ellipse'` 타원·원 / `'line'` 직선). */
  shape?: FrameShape;
  /** 직선(`shape === 'line'`) 전용 굵기 (mm). */
  lineStrokeWidth?: number;
  /** 직선 전용 색상 (`ColorRegistry` CMYK 키). */
  lineStrokeColor?: string;
  /** 직선 전용 모양. */
  lineStrokeStyle?: LineStrokeStyle;
  /** 직선 끝 처리. */
  lineCap?: LineCap;
  /** 직선 시작 화살표. */
  lineStartArrow?: LineArrowhead;
  /** 직선 끝 화살표. */
  lineEndArrow?: LineArrowhead;
  /** 직선 화살표 크기 배율. */
  lineArrowScale?: number;
  backgroundColor: string;
  backgroundOpacity: number;
  /** 객체 전체 불투명도 (0~1, 기본 1). */
  opacity: number;
  position: FramePosition;
  zIndex: number;
  role: FrameRole;
  priority: number;
  rotation: number;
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

const STYLE_ICON_MAP: Record<FrameBorderStyle, React.FC<React.SVGProps<SVGSVGElement>>> = {
  solid: BorderStyleSolidIcon,
  dotted: BorderStyleDottedIcon,
  dashed: BorderStyleDashedIcon,
};

type SideIcon = React.ComponentType<{ className?: string }>;

const PADDING_SIDES: ReadonlyArray<{
  key: 'paddingTop' | 'paddingBottom' | 'paddingLeft' | 'paddingRight';
  label: string;
  Icon: SideIcon;
}> = [
    { key: 'paddingTop', label: '상', Icon: ArrowUpToLine },
    { key: 'paddingBottom', label: '하', Icon: ArrowDownToLine },
    { key: 'paddingLeft', label: '좌', Icon: ArrowLeftToLine },
    { key: 'paddingRight', label: '우', Icon: ArrowRightToLine },
  ];

const BORDER_SIDES: ReadonlyArray<{
  key: 'borderTopWidth' | 'borderBottomWidth' | 'borderLeftWidth' | 'borderRightWidth';
  label: string;
  Icon: SideIcon;
}> = [
    { key: 'borderTopWidth', label: '상', Icon: BorderTopIcon },
    { key: 'borderBottomWidth', label: '하', Icon: BorderBottomIcon },
    { key: 'borderLeftWidth', label: '좌', Icon: BorderLeftIcon },
    { key: 'borderRightWidth', label: '우', Icon: BorderRightIcon },
  ];

const CORNER_RADIUS_FIELDS: ReadonlyArray<{ corner: 'tl' | 'tr' | 'bl' | 'br'; label: string }> = [
  { corner: 'tl', label: '좌상' },
  { corner: 'tr', label: '우상' },
  { corner: 'bl', label: '좌하' },
  { corner: 'br', label: '우하' },
];

type ColorSwatchLabelProps = {
  name: string;
  colorOptions: ColorOption[];
};

const ColorSwatchLabel = ({ name, colorOptions }: ColorSwatchLabelProps): React.ReactElement => {
  const matched = colorOptions.find((c) => c.name === name);
  if (!matched) return <span className="truncate">{name}</span>;
  return (
    <span className="flex items-center gap-1.5 min-w-0">
      <span
        className="inline-block size-3 shrink-0 border border-border"
        style={{ backgroundColor: cmykToHex(matched.cyan, matched.magenta, matched.yellow, matched.black) }}
      />
      <span className="truncate">{matched.name}</span>
    </span>
  );
};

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
  const [radiusValue, setRadiusValue] = React.useState<number | null>(0);
  // 타원에서는 모서리 둥글기가 소비되지 않으므로 반경 입력을 비활성화한다(값은 보존).
  const isLine = (localFrameStyle.shape ?? 'rect') === 'line';
  const radiusDisabled = disabled || (localFrameStyle.shape ?? 'rect') === 'ellipse';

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
      setRadiusValue(0);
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
    if (localFrameStyle.opacity !== undefined) patch.opacity = localFrameStyle.opacity;
    if (localFrameStyle.position !== undefined) patch.position = localFrameStyle.position;
    if (localFrameStyle.role !== undefined) patch.role = localFrameStyle.role;
    const nextShape = localFrameStyle.shape ?? 'rect';
    const prevShape = frameStyleProp?.shape ?? 'rect';
    if (nextShape !== prevShape) patch.shape = nextShape;
    if (nextShape === 'line') {
      if (localFrameStyle.lineStrokeWidth !== undefined) patch.lineStrokeWidth = localFrameStyle.lineStrokeWidth;
      if (localFrameStyle.lineStrokeColor !== undefined) patch.lineStrokeColor = localFrameStyle.lineStrokeColor;
      if (localFrameStyle.lineStrokeStyle !== undefined) patch.lineStrokeStyle = localFrameStyle.lineStrokeStyle;
      if (localFrameStyle.lineCap !== undefined) patch.lineCap = localFrameStyle.lineCap;
      if (localFrameStyle.lineStartArrow !== undefined) patch.lineStartArrow = localFrameStyle.lineStartArrow;
      if (localFrameStyle.lineEndArrow !== undefined) patch.lineEndArrow = localFrameStyle.lineEndArrow;
      if (localFrameStyle.lineArrowScale !== undefined) patch.lineArrowScale = localFrameStyle.lineArrowScale;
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
  }, [typingState, localFrameStyle, frameStyleProp, onFrameStyleChange, onOpenChange, isMasterEditing]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="sm:max-w-3xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            {isLine ? '선 속성' : '프레임 속성'}
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {isLine ? (
            <LineStyleSection
              localFrameStyle={localFrameStyle}
              onUpdate={(partial) => setLocalFrameStyle((prev) => ({ ...prev, ...partial }))}
              colorOptions={colorOptions}
              disabled={disabled}
            />
          ) : (
            <>
          {/* ── 여백 (padding) ── */}
          <div className="flex flex-col gap-2">
            <h4 className="text-xs font-semibold text-foreground">여백</h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2">
              {PADDING_SIDES.map(({ key, label, Icon }) => (
                <div key={key} className="flex items-center gap-2 min-w-0">
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">{label}</span>
                  <UnitInput
                    disabled={disabled}
                    value={typingState[key]}
                    onChange={nullableUnitChange((v) =>
                      setTypingState((prev) => setFrameTypingField(prev, key, v !== null ? Math.max(0, v) : null)),
                    )}
                    unit="mm"
                    step={0.1}
                    min={0}
                    showStepButtons2
                    className="flex-1 min-w-0"
                  />
                </div>
              ))}
            </div>
          </div>

          <Separator />

          {/* ── 테두리 (border) ── */}
          <div className="flex flex-col gap-4">
            <h4 className="text-xs font-semibold text-foreground">테두리</h4>
            {/* 1행: 두께 (상/하/좌/우) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2">
              {BORDER_SIDES.map(({ key, label, Icon }) => (
                <div key={key} className="flex items-center gap-2 min-w-0">
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">{label}</span>
                  <UnitInput
                    disabled={disabled}
                    value={typingState[key]}
                    onChange={nullableUnitChange((v) =>
                      setTypingState((prev) => setFrameTypingField(prev, key, v !== null ? Math.max(0, v) : null)),
                    )}
                    unit="mm"
                    step={0.1}
                    min={0}
                    showStepButtons2
                    className="flex-1 min-w-0"
                  />
                </div>
              ))}
            </div>

            {/* 2행: 스타일 | 색상 | 모양 */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2">
              <div className="flex items-center gap-2 min-w-0">
                <LineStyle className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">스타일</span>
                <Select
                  disabled={disabled}
                  value={localFrameStyle.borderStyle ?? 'solid'}
                  onValueChange={(value) => {
                    setLocalFrameStyle((prev) => ({ ...prev, borderStyle: value as FrameBorderStyle }));
                  }}
                >
                  <SelectTrigger className="flex-1 min-w-0">
                    <SelectValue>
                      {(() => {
                        const current = localFrameStyle.borderStyle ?? 'solid';
                        const Icon = STYLE_ICON_MAP[current] ?? BorderStyleSolidIcon;
                        const label = BOX_BORDER_STYLE_OPTIONS.find((o) => o.value === current)?.label ?? '실선';
                        return (
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Icon width={14} height={14} className="shrink-0" />
                            <span className="truncate">{label}</span>
                          </span>
                        );
                      })()}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {BOX_BORDER_STYLE_OPTIONS.map((option) => {
                      const Icon = STYLE_ICON_MAP[option.value] ?? BorderStyleSolidIcon;
                      return (
                        <SelectItem key={option.value} value={option.value}>
                          <span className="flex items-center gap-1.5">
                            <Icon width={14} height={14} className="shrink-0" />
                            <span>{option.label}</span>
                          </span>
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-2 min-w-0">
                <Palette className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">색상</span>
                <Select
                  disabled={disabled}
                  value={localFrameStyle.borderColor ?? NULL_VALUE}
                  onValueChange={(value) => {
                    setLocalFrameStyle((prev) => ({
                      ...prev,
                      borderColor: value === NULL_VALUE ? undefined : (value as string | undefined),
                    }));
                  }}
                >
                  <SelectTrigger className="flex-1 min-w-0">
                    <SelectValue>
                      {localFrameStyle.borderColor ? (
                        <ColorSwatchLabel name={localFrameStyle.borderColor} colorOptions={colorOptions} />
                      ) : (
                        '없음'
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NULL_VALUE}>없음</SelectItem>
                    {colorOptions.map((opt) => (
                      <SelectItem key={opt.name} value={opt.name}>
                        <ColorSwatchLabel name={opt.name} colorOptions={colorOptions} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-2 min-w-0">
                <Shapes className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">모양</span>
                <Select
                  value={localFrameStyle.shape ?? 'rect'}
                  onValueChange={(v) => setLocalFrameStyle((prev) => ({ ...prev, shape: v as FrameShape }))}
                  items={[
                    { value: 'rect', label: '사각형' },
                    { value: 'ellipse', label: '타원' },
                  ]}
                >
                  <SelectTrigger disabled={disabled} aria-label="모양" className="flex-1 min-w-0">
                    <SelectValue>
                      {(() => {
                        const current = localFrameStyle.shape ?? 'rect';
                        const Icon = current === 'ellipse' ? Circle : Square;
                        const label = current === 'ellipse' ? '타원' : '사각형';
                        return (
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Icon className="size-3.5 shrink-0" />
                            <span className="truncate">{label}</span>
                          </span>
                        );
                      })()}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="rect">
                      <span className="flex items-center gap-1.5">
                        <Square className="size-3.5 shrink-0" />
                        <span>사각형</span>
                      </span>
                    </SelectItem>
                    <SelectItem value="ellipse">
                      <span className="flex items-center gap-1.5">
                        <Circle className="size-3.5 shrink-0" />
                        <span>타원</span>
                      </span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {(localFrameStyle.shape ?? 'rect') === 'ellipse' && (
                <div className="flex items-center min-w-0">
                  <span className="text-xs text-muted-foreground/70 truncate">모서리 둥글기가 무시됩니다</span>
                </div>
              )}
            </div>

            {/* 3행: 모서리 둥글기 */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex items-center gap-.5 min-w-0">
                  <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">모서리</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={radiusDisabled}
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
                    disabled={radiusDisabled}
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
                    className="flex-1 min-w-0"
                  />
                ) : (
                  <span className="text-xs text-muted-foreground/70 flex-1 truncate">모서리별 편집 중</span>
                )}
              </div>

              {!radiusBulk && (
                <div className="sm:col-span-3 grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2 pt-1">
                  {CORNER_RADIUS_FIELDS.map(({ corner, label }) => (
                    <div key={corner} className="flex items-center gap-2 min-w-0">
                      <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">{label}</span>
                      <UnitInput
                        disabled={radiusDisabled}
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
                        className="flex-1 min-w-0"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <Separator />

          {/* ── 배경 ── */}
          <div className="flex flex-col gap-2">
            <h4 className="text-xs font-semibold text-foreground">배경</h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2">
              <div className="flex items-center gap-2 min-w-0">
                <Palette className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">배경색</span>
                <Select
                  disabled={disabled}
                  value={localFrameStyle.backgroundColor ?? NULL_VALUE}
                  onValueChange={(value) => {
                    setLocalFrameStyle((prev) => ({
                      ...prev,
                      backgroundColor: value === NULL_VALUE ? undefined : (value as string | undefined),
                    }));
                  }}
                >
                  <SelectTrigger className="flex-1 min-w-0">
                    <SelectValue>
                      {localFrameStyle.backgroundColor ? (
                        <ColorSwatchLabel name={localFrameStyle.backgroundColor} colorOptions={colorOptions} />
                      ) : (
                        '없음'
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NULL_VALUE}>없음</SelectItem>
                    {colorOptions.map((opt) => (
                      <SelectItem key={opt.name} value={opt.name}>
                        <ColorSwatchLabel name={opt.name} colorOptions={colorOptions} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="sm:col-span-2 flex items-center gap-2 min-w-0">
                <Droplet className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">배경 투명도</span>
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

              <div className="sm:col-span-2 flex items-center gap-2 min-w-0">
                <Droplet className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">전체 투명도</span>
                <Slider
                  disabled={disabled}
                  className="flex-1"
                  min={0}
                  max={100}
                  step={1}
                  value={[Math.round((localFrameStyle.opacity ?? 1) * 100)]}
                  onValueChange={(value) => {
                    const pct = Array.isArray(value) ? value[0] : value;
                    if (pct == null) return;
                    setLocalFrameStyle((prev) => ({ ...prev, opacity: pct / 100 }));
                  }}
                />
                <span className="text-xs tabular-nums w-9 text-right shrink-0">
                  {Math.round((localFrameStyle.opacity ?? 1) * 100)}%
                </span>
              </div>
            </div>
          </div>
            </>
          )}

          <Separator />

          {/* ── 배치 및 속성 ── */}
          <div className="flex flex-col gap-2">
            <h4 className="text-xs font-semibold text-foreground">배치 및 속성</h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlignVerticalJustifyCenter className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">위치 모드</span>
                <Select
                  disabled={disabled}
                  value={localFrameStyle.position ?? NULL_VALUE}
                  onValueChange={(value) => {
                    setLocalFrameStyle((prev) => ({
                      ...prev,
                      position: (value === NULL_VALUE ? undefined : value) as FramePosition | undefined,
                    }));
                  }}
                >
                  <SelectTrigger className="flex-1 min-w-0">
                    <SelectValue>
                      <span className="truncate">
                        {localFrameStyle.position != null
                          ? (BOX_POSITION_OPTIONS.find((o) => o.value === localFrameStyle.position)?.label ?? '정적 (컬럼 기반)')
                          : '선택안함'}
                      </span>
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

              <div className="flex items-center gap-2 min-w-0">
                <Tag className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">역할</span>
                <Select
                  disabled={disabled}
                  value={localFrameStyle.role ?? NULL_VALUE}
                  onValueChange={(value) => {
                    setLocalFrameStyle((prev) => ({
                      ...prev,
                      role: value === NULL_VALUE ? undefined : (value as FrameRole | undefined),
                    }));
                  }}
                >
                  <SelectTrigger className="flex-1 min-w-0">
                    <SelectValue>
                      <span className="truncate">
                        {localFrameStyle.role != null
                          ? (getRoleOptions(contentType, editorRole).find((o) => o.value === localFrameStyle.role)?.label ?? '없음')
                          : '선택안함'}
                      </span>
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

              <div className="flex items-center gap-2 min-w-0">
                <Layers className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">겹침순서</span>
                <UnitInput
                  disabled={disabled}
                  value={typingState.zIndex}
                  onChange={nullableUnitChange((v) =>
                    setTypingState((prev) =>
                      setFrameTypingField(prev, 'zIndex', v !== null ? Math.max(0, Math.min(v, Z_INDEX_MAX_LAYOUT)) : null),
                    ),
                  )}
                  unit=""
                  step={1}
                  min={0}
                  max={Z_INDEX_MAX_LAYOUT}
                  showStepButtons2
                  className="flex-1 min-w-0"
                />
              </div>

              {isMasterEditing && (
                <div className="flex items-center gap-2 min-w-0">
                  <Layers className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">마스터 레이어</span>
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
                    <SelectTrigger className="flex-1 min-w-0">
                      <SelectValue>
                        <span className="truncate">
                          {localFrameStyle.masterLayer === 'overlay'
                            ? '전면 (일반 프레임 위)'
                            : localFrameStyle.masterLayer === 'underlay'
                              ? '바탕 (일반 프레임 뒤)'
                              : '선택안함'}
                        </span>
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
                <div className="flex items-center gap-2 min-w-0">
                  <Layers className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">해제 허용</span>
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
                    <SelectTrigger className="flex-1 min-w-0">
                      <SelectValue>
                        <span className="truncate">
                          {localFrameStyle.primaryFlow !== undefined
                            ? '허용 (기본 흐름 고정)'
                            : localFrameStyle.allowMasterOverride === false
                              ? '차단 (페이지에서 해제 불가)'
                              : localFrameStyle.allowMasterOverride === true
                                ? '허용 (기본)'
                                : '선택안함'}
                        </span>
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
                <div className="flex items-center gap-2 min-w-0">
                  <Tag className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">기본 흐름</span>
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
                    <SelectTrigger className="flex-1 min-w-0">
                      <SelectValue>
                        <span className="truncate">
                          {localFrameStyle.primaryFlow === 'text'
                            ? '기본 텍스트 (P·T)'
                            : localFrameStyle.primaryFlow === 'image'
                              ? '기본 이미지 (P·I)'
                              : '없음'}
                        </span>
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
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldAlert className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">우선순위</span>
                  <UnitInput
                    disabled={disabled}
                    value={typingState.priority}
                    onChange={nullableUnitChange((v) => setTypingState((prev) => setFrameTypingField(prev, 'priority', v)))}
                    unit=""
                    step={1}
                    showStepButtons
                    className="flex-1 min-w-0"
                  />
                </div>
              )}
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