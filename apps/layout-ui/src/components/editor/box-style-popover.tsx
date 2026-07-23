import * as React from 'react';
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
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
import {
  SquareStack,
  Layers,
  AlignVerticalJustifyCenter,
  Palette,
  SquareDashedMousePointer,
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

const BOX_ROLE_OPTIONS: ReadonlyArray<{ value: BoxRole; label: string }> = [
  { value: 'none', label: '없음' },
  { value: 'group-article', label: '기사 그룹' },
  { value: 'group-image', label: '이미지 그룹' },
  { value: 'title', label: '제목' },
  { value: 'body', label: '본문' },
  { value: 'image', label: '이미지' },
  { value: 'caption', label: '캡션' },
  //{ value: 'header', label: '면머리' },
  //  { value: 'ad', label: '광고' },
];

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

const preventFocus = (e: React.MouseEvent): void => {
  e.preventDefault();
  e.stopPropagation();
};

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
   * 현재 선택된 박스 개수. 1개일 때 "선택안함" 옵션을 숨긴다(단일 선택에서는
   * 값을 지우는 것보다 명시적 선택이 자연스럽기 때문).
   */
  boxCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * 박스 여백/테두리/색상/position/zIndex/role/priority 편집 Popover.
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
 *   open={activePopover === 'box-style'}
 *   onOpenChange={(nextOpen) => setActivePopover(nextOpen ? 'box-style' : null)}
 * />
 */
export function BoxStylePopover({
  boxStyle: boxStyleProp,
  onBoxStyleChange,
  boxCount,
  open,
  onOpenChange,
}: BoxStylePopoverProps): React.ReactElement {
  const disabled = boxStyleProp === undefined;
  const showNullOption = boxCount !== 1;

  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);

  const [paddingTop, setPaddingTop] = React.useState<number | null>(boxStyleProp?.paddingTop ?? null);
  const [paddingRight, setPaddingRight] = React.useState<number | null>(boxStyleProp?.paddingRight ?? null);
  const [paddingBottom, setPaddingBottom] = React.useState<number | null>(boxStyleProp?.paddingBottom ?? null);
  const [paddingLeft, setPaddingLeft] = React.useState<number | null>(boxStyleProp?.paddingLeft ?? null);

  const [borderTopWidth, setBorderTopWidth] = React.useState<number | null>(boxStyleProp?.borderTopWidth ?? null);
  const [borderRightWidth, setBorderRightWidth] = React.useState<number | null>(boxStyleProp?.borderRightWidth ?? null);
  const [borderBottomWidth, setBorderBottomWidth] = React.useState<number | null>(boxStyleProp?.borderBottomWidth ?? null);
  const [borderLeftWidth, setBorderLeftWidth] = React.useState<number | null>(boxStyleProp?.borderLeftWidth ?? null);

  const [borderStyle, setBorderStyle] = React.useState<BoxBorderStyle | null>(boxStyleProp?.borderStyle ?? null);
  const [borderColor, setBorderColor] = React.useState<string | null>(boxStyleProp?.borderColor ?? null);
  const [backgroundColor, setBackgroundColor] = React.useState<string | null>(boxStyleProp?.backgroundColor ?? null);

  const [position, setPosition] = React.useState<BoxPosition | null>(boxStyleProp?.position ?? null);
  const [zIndex, setZIndex] = React.useState<number | null>(boxStyleProp?.zIndex ?? null);
  const [role, setRole] = React.useState<BoxRole | null>(boxStyleProp?.role ?? null);
  const [priority, setPriority] = React.useState<number | null>(boxStyleProp?.priority ?? null);

  // Popover가 열릴 때 props에서 내부 state로 동기화한다.
  React.useEffect(() => {
    if (!open) return;

    setPaddingTop(boxStyleProp?.paddingTop ?? null);
    setPaddingRight(boxStyleProp?.paddingRight ?? null);
    setPaddingBottom(boxStyleProp?.paddingBottom ?? null);
    setPaddingLeft(boxStyleProp?.paddingLeft ?? null);

    setBorderTopWidth(boxStyleProp?.borderTopWidth ?? null);
    setBorderRightWidth(boxStyleProp?.borderRightWidth ?? null);
    setBorderBottomWidth(boxStyleProp?.borderBottomWidth ?? null);
    setBorderLeftWidth(boxStyleProp?.borderLeftWidth ?? null);

    setBorderStyle(boxStyleProp?.borderStyle ?? null);
    setBorderColor(boxStyleProp?.borderColor ?? null);
    setBackgroundColor(boxStyleProp?.backgroundColor ?? null);

    setPosition(boxStyleProp?.position ?? null);
    setZIndex(boxStyleProp?.zIndex ?? null);
    setRole(boxStyleProp?.role ?? null);
    setPriority(boxStyleProp?.priority ?? null);

    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (data) {
          setColorOptions(data.items.map((c) => ({ name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black })));
        }
      })
      .catch(() => { });
  }, [open, boxStyleProp]);

  /**
   * 방금 변경된 필드는 `nextValue`를, 그 외는 현재 state를 사용해 부분 스타일을 emit.
   * setState가 아직 반영되지 않은 race를 피하기 위해 caller가 전달한 nextValue를 우선한다.
   * @param field - 변경된 필드명
   * @param value - 새 값
   */
  const emitBoxStyleOverride = React.useCallback(
    (field: string, value: number | string | null): void => {
      const resolveField = <T,>(name: string, next: T | null, current: T | null): T | null =>
        name === field ? next : current;

      const pt = resolveField('paddingTop', value as number | null, paddingTop);
      const pr = resolveField('paddingRight', value as number | null, paddingRight);
      const pb = resolveField('paddingBottom', value as number | null, paddingBottom);
      const pl = resolveField('paddingLeft', value as number | null, paddingLeft);
      const btw = resolveField('borderTopWidth', value as number | null, borderTopWidth);
      const brw = resolveField('borderRightWidth', value as number | null, borderRightWidth);
      const bbw = resolveField('borderBottomWidth', value as number | null, borderBottomWidth);
      const blw = resolveField('borderLeftWidth', value as number | null, borderLeftWidth);
      const bs = resolveField<BoxBorderStyle | null>('borderStyle', value as BoxBorderStyle | null, borderStyle);
      const bc = resolveField('borderColor', value as string | null, borderColor);
      const bg = resolveField('backgroundColor', value as string | null, backgroundColor);
      const pos = resolveField<BoxPosition | null>('position', value as BoxPosition | null, position);
      const zi = resolveField('zIndex', value as number | null, zIndex);
      const rl = resolveField<BoxRole | null>('role', value as BoxRole | null, role);
      const prio = resolveField('priority', value as number | null, priority);

      const result: PartialBoxStyle = {
        paddingTop: pt != null ? pt : undefined,
        paddingRight: pr != null ? pr : undefined,
        paddingBottom: pb != null ? pb : undefined,
        paddingLeft: pl != null ? pl : undefined,
        borderTopWidth: btw != null ? btw : undefined,
        borderRightWidth: brw != null ? brw : undefined,
        borderBottomWidth: bbw != null ? bbw : undefined,
        borderLeftWidth: blw != null ? blw : undefined,
        borderStyle: bs != null ? bs : undefined,
        borderColor: bc != null ? bc : undefined,
        backgroundColor: bg != null ? bg : undefined,
        position: pos != null ? pos : undefined,
        zIndex: zi != null ? zi : undefined,
        role: rl != null ? rl : undefined,
        priority: prio != null ? prio : undefined,
      };
      onBoxStyleChange(result);
    },
    [
      paddingTop, paddingRight, paddingBottom, paddingLeft,
      borderTopWidth, borderRightWidth, borderBottomWidth, borderLeftWidth,
      borderStyle, borderColor, backgroundColor,
      position, zIndex, role, priority,
      onBoxStyleChange,
    ],
  );

  const handlePaddingTopChange = React.useCallback(
    (value: number | null) => { setPaddingTop(value); emitBoxStyleOverride('paddingTop', value); },
    [emitBoxStyleOverride],
  );
  const handlePaddingRightChange = React.useCallback(
    (value: number | null) => { setPaddingRight(value); emitBoxStyleOverride('paddingRight', value); },
    [emitBoxStyleOverride],
  );
  const handlePaddingBottomChange = React.useCallback(
    (value: number | null) => { setPaddingBottom(value); emitBoxStyleOverride('paddingBottom', value); },
    [emitBoxStyleOverride],
  );
  const handlePaddingLeftChange = React.useCallback(
    (value: number | null) => { setPaddingLeft(value); emitBoxStyleOverride('paddingLeft', value); },
    [emitBoxStyleOverride],
  );

  const handleBorderTopWidthChange = React.useCallback(
    (value: number | null) => { setBorderTopWidth(value); emitBoxStyleOverride('borderTopWidth', value); },
    [emitBoxStyleOverride],
  );
  const handleBorderRightWidthChange = React.useCallback(
    (value: number | null) => { setBorderRightWidth(value); emitBoxStyleOverride('borderRightWidth', value); },
    [emitBoxStyleOverride],
  );
  const handleBorderBottomWidthChange = React.useCallback(
    (value: number | null) => { setBorderBottomWidth(value); emitBoxStyleOverride('borderBottomWidth', value); },
    [emitBoxStyleOverride],
  );
  const handleBorderLeftWidthChange = React.useCallback(
    (value: number | null) => { setBorderLeftWidth(value); emitBoxStyleOverride('borderLeftWidth', value); },
    [emitBoxStyleOverride],
  );

  const handleBorderStyleChange = React.useCallback(
    (value: BoxBorderStyle | null) => { setBorderStyle(value); emitBoxStyleOverride('borderStyle', value); },
    [emitBoxStyleOverride],
  );
  const handleBorderColorChange = React.useCallback(
    (value: string | null) => { setBorderColor(value); emitBoxStyleOverride('borderColor', value); },
    [emitBoxStyleOverride],
  );
  const handleBackgroundColorChange = React.useCallback(
    (value: string | null) => { setBackgroundColor(value); emitBoxStyleOverride('backgroundColor', value); },
    [emitBoxStyleOverride],
  );

  const handlePositionChange = React.useCallback(
    (value: BoxPosition | null) => { setPosition(value); emitBoxStyleOverride('position', value); },
    [emitBoxStyleOverride],
  );
  const handleZIndexChange = React.useCallback(
    (value: number | null) => { setZIndex(value); emitBoxStyleOverride('zIndex', value); },
    [emitBoxStyleOverride],
  );
  const handleRoleChange = React.useCallback(
    (value: BoxRole | null) => { setRole(value); emitBoxStyleOverride('role', value); },
    [emitBoxStyleOverride],
  );
  const handlePriorityChange = React.useCallback(
    (value: number | null) => { setPriority(value); emitBoxStyleOverride('priority', value); },
    [emitBoxStyleOverride],
  );

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen, eventDetails): void => {
        if (!nextOpen && eventDetails.reason !== 'trigger-press') return;
        onOpenChange(nextOpen);
      }}
    >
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
      <PopoverContent align="end" side="bottom" className="w-72 max-h-[80vh] overflow-y-auto">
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
                value={paddingTop}
                onChange={nullableUnitChange((v) => handlePaddingTopChange(v !== null ? Math.max(0, v) : null))}
                unit="mm"
                step={1}
                min={0}
                className="w-20"
              />
              <div className="flex items-center gap-1.5">
                <UnitInput
                  disabled={disabled}
                  value={paddingLeft}
                  onChange={nullableUnitChange((v) => handlePaddingLeftChange(v !== null ? Math.max(0, v) : null))}
                  unit="mm"
                  step={1}
                  min={0}
                  className="w-20"
                />
                <div className="size-16 rounded-md border border-input bg-muted/40" />
                <UnitInput
                  disabled={disabled}
                  value={paddingRight}
                  onChange={nullableUnitChange((v) => handlePaddingRightChange(v !== null ? Math.max(0, v) : null))}
                  unit="mm"
                  step={1}
                  min={0}
                  className="w-20"
                />
              </div>
              <UnitInput
                disabled={disabled}
                value={paddingBottom}
                onChange={nullableUnitChange((v) => handlePaddingBottomChange(v !== null ? Math.max(0, v) : null))}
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
                value={borderTopWidth}
                onChange={nullableUnitChange((v) => handleBorderTopWidthChange(v !== null ? Math.max(0, v) : null))}
                unit="mm"
                step={1}
                min={0}
                className="w-20"
              />
              <div className="flex items-center gap-1.5">
                <UnitInput
                  disabled={disabled}
                  value={borderLeftWidth}
                  onChange={nullableUnitChange((v) => handleBorderLeftWidthChange(v !== null ? Math.max(0, v) : null))}
                  unit="mm"
                  step={1}
                  min={0}
                  className="w-20"
                />
                <div className="size-16 rounded-md border-2 border-dashed border-input bg-muted/40" />
                <UnitInput
                  disabled={disabled}
                  value={borderRightWidth}
                  onChange={nullableUnitChange((v) => handleBorderRightWidthChange(v !== null ? Math.max(0, v) : null))}
                  unit="mm"
                  step={1}
                  min={0}
                  className="w-20"
                />
              </div>
              <UnitInput
                disabled={disabled}
                value={borderBottomWidth}
                onChange={nullableUnitChange((v) => handleBorderBottomWidthChange(v !== null ? Math.max(0, v) : null))}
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
              value={borderStyle ?? NULL_VALUE}
              onValueChange={(value) => handleBorderStyleChange(value === NULL_VALUE ? null : (value as BoxBorderStyle))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {borderStyle != null
                    ? (BOX_BORDER_STYLE_OPTIONS.find((o) => o.value === borderStyle)?.label ?? '실선')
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
              value={borderColor ?? NULL_VALUE}
              onValueChange={(value) => handleBorderColorChange(value === NULL_VALUE ? null : (value ?? null))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {borderColor ?? '없음'}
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
              value={backgroundColor ?? NULL_VALUE}
              onValueChange={(value) => handleBackgroundColorChange(value === NULL_VALUE ? null : (value ?? null))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {backgroundColor ?? '없음'}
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
              value={position ?? NULL_VALUE}
              onValueChange={(value) => handlePositionChange(value === NULL_VALUE ? null : (value as BoxPosition))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {position != null
                    ? (BOX_POSITION_OPTIONS.find((o) => o.value === position)?.label ?? '정적 (컬럼 기반)')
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


          {/* role */}
          <div className="flex items-center gap-2">
            <Tag className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">역할</span>
            <Select
              disabled={disabled}
              value={role ?? NULL_VALUE}
              onValueChange={(value) => handleRoleChange(value === NULL_VALUE ? null : (value as BoxRole))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {role != null
                    ? (BOX_ROLE_OPTIONS.find((o) => o.value === role)?.label ?? '없음')
                    : '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {BOX_ROLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* zIndex | priority */}
          <div className="flex items-center gap-2">
            <Layers className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">겹침순서</span>
            <UnitInput
              disabled={disabled}
              value={zIndex}
              onChange={nullableUnitChange((v) => handleZIndexChange(v))}
              unit=""
              step={1}
              className="flex-1"
            />
          </div>
          <div className="flex items-center gap-2">
            <ShieldAlert className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">우선순위</span>
            <UnitInput
              disabled={disabled}
              value={priority}
              onChange={nullableUnitChange((v) => handlePriorityChange(v))}
              unit=""
              step={1}
              className="flex-1"
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}