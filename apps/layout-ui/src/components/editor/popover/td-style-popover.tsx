import * as React from 'react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Label } from '@/components/ui/label';
import { UnitInput } from '@/components/ui/unit-input';
import { Slider } from '@/components/ui/slider';
import { Checkbox } from '@/components/ui/checkbox';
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
import type { BoxBorderStyle } from 'layout-element/react';
import { TableProperties, SquareDashedTopSolid, Palette, Droplet, Split, Ruler, MoveDiagonal, MoveDiagonal2 } from 'lucide-react';
import { cn } from '@/lib/utils';

const NULL_VALUE = '__null__';

type TdDiagonal = 'tl-br' | 'tr-bl';

/**
 * 테이블 셀의 편집 가능한 스타일 집합.
 * border 4면(width/color/style), padding 4면, 배경색/투명도, 대각선.
 */
export type TdStyle = {
  borderTopWidth: number;
  borderTopColor: string;
  borderTopStyle: BoxBorderStyle;
  borderRightWidth: number;
  borderRightStyle: BoxBorderStyle;
  borderBottomWidth: number;
  borderBottomStyle: BoxBorderStyle;
  borderLeftWidth: number;
  borderLeftStyle: BoxBorderStyle;
  borderColor: string;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  backgroundColor: string;
  backgroundOpacity: number;
  diagonalWidth: number;
  diagonalColor: string;
  diagonalTlBr: boolean;
  diagonalTrBl: boolean;
};

/** 다중 선택 시 충돌 필드는 `undefined`로 표기되는 부분 TD 스타일. */
export type PartialTdStyle = {
  [K in keyof TdStyle]?: TdStyle[K];
};

type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

const BORDER_STYLE_OPTIONS: ReadonlyArray<{ value: BoxBorderStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
];

type TdTypingState = {
  borderTopWidth: number | null;
  borderRightWidth: number | null;
  borderBottomWidth: number | null;
  borderLeftWidth: number | null;
  paddingTop: number | null;
  paddingRight: number | null;
  paddingBottom: number | null;
  paddingLeft: number | null;
  diagonalWidth: number | null;
};

const TD_TYPING_FIELDS: ReadonlyArray<keyof TdTypingState> = [
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'diagonalWidth',
];

const isTdTypingField = (field: keyof TdStyle): field is keyof TdTypingState =>
  (TD_TYPING_FIELDS as ReadonlyArray<string>).includes(field);

const setTdTypingField = (
  prev: TdTypingState,
  field: keyof TdTypingState,
  value: number | string | null,
): TdTypingState => ({ ...prev, [field]: value });

const extractTdTypingState = (prop: PartialTdStyle | undefined): TdTypingState => ({
  borderTopWidth: prop?.borderTopWidth ?? null,
  borderRightWidth: prop?.borderRightWidth ?? null,
  borderBottomWidth: prop?.borderBottomWidth ?? null,
  borderLeftWidth: prop?.borderLeftWidth ?? null,
  paddingTop: prop?.paddingTop ?? null,
  paddingRight: prop?.paddingRight ?? null,
  paddingBottom: prop?.paddingBottom ?? null,
  paddingLeft: prop?.paddingLeft ?? null,
  diagonalWidth: prop?.diagonalWidth ?? null,
});

const nullableUnitChange = (handler: (value: number | null) => void): React.ChangeEventHandler<HTMLInputElement> => {
  return (e) => {
    const raw = e.target.value;
    if (raw === '' || raw === undefined || raw === null) {
      handler(null);
    } else {
      handler(Number(raw));
    }
  };
};

const preventFocus = (e: React.MouseEvent): void => {
  e.preventDefault();
  e.stopPropagation();
};

const buildPartialTdStyle = (field: keyof TdStyle, value: number | string | boolean | null): PartialTdStyle => {
  const partial: PartialTdStyle = {};
  (partial as Record<string, number | string | boolean | undefined>)[field] = value === null ? undefined : value;
  return partial;
};

export type TdStylePopoverProps = {
  tdStyle: PartialTdStyle | undefined;
  onTdStyleChange: (style: PartialTdStyle) => void;
  tdCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectionKey: string;
  tooltip?: string;
};

/**
 * 테이블 셀의 border, padding, 배경색, 대각선을 편집하는 Popover.
 *
 * BoxStylePopover과 동일한 실시간 적용 패턴을 따른다: 매 편집마다 부모로
 * 부분 스타일을 emit하고, 부모는 선택된 TD들의 속성에 직접 반영한다.
 *
 * @param props - {@link TdStylePopoverProps}
 * @returns Popover trigger + content React 요소
 *
 * @example
 * ```tsx
 * <TdStylePopover
 *   tdStyle={selectionTdStyle}
 *   onTdStyleChange={handlePopoverTdStyleChange}
 *   tdCount={selectedTds.length}
 *   open={activePopover === 'td-style'}
 *   onOpenChange={(nextOpen) => setActivePopover(nextOpen ? 'td-style' : null)}
 * />
 * ```
 */
export function TdStylePopover({
  tdStyle: tdStyleProp,
  onTdStyleChange,
  tdCount,
  open,
  onOpenChange,
  selectionKey,
  tooltip,
}: TdStylePopoverProps): React.ReactElement {
  const disabled = tdStyleProp === undefined;

  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);
  const [typingState, setTypingState] = React.useState<TdTypingState>(() =>
    extractTdTypingState(tdStyleProp),
  );
  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    if (!openChanged && !keyChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    setTypingState(extractTdTypingState(tdStyleProp));
  }, [open, selectionKey, tdStyleProp]);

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

  const handleChange = React.useCallback(
    (field: keyof TdStyle, value: number | string | boolean | null): void => {
      if (isTdTypingField(field)) {
        setTypingState((prev) => setTdTypingField(prev, field, typeof value === 'boolean' ? null : value));
      }
      onTdStyleChange(buildPartialTdStyle(field, value));
    },
    [onTdStyleChange],
  );

  const renderBorderSide = (
    side: 'Top' | 'Right' | 'Bottom' | 'Left', className?: string
  ): React.ReactElement => {
    const widthField = `border${side}Width` as keyof TdStyle;
    const styleField = `border${side}Style` as keyof TdStyle;
    const widthTypingField = `border${side}Width` as keyof TdTypingState;

    return (
      <div className={cn("flex flex-col items-center gap-1", className)}>
        <UnitInput
          disabled={disabled}
          value={typingState[widthTypingField]}
          onChange={nullableUnitChange((v) => handleChange(widthField, v !== null ? Math.max(0, v) : null))}
          unit="mm"
          step={0.1}
          min={0}
          showStepButtons2
          className="w-28"
        />
        <Select
          disabled={disabled}
          value={(tdStyleProp?.[styleField] as string | undefined) ?? 'solid'}
          onValueChange={(value) => handleChange(styleField, value as BoxBorderStyle)}
        >
          <SelectTrigger className="w-28" onMouseDown={preventFocus}>
            <SelectValue>
              {tdStyleProp?.[styleField] != null
                ? (BORDER_STYLE_OPTIONS.find((o) => o.value === tdStyleProp[styleField])?.label ?? '실선')
                : '실선'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {BORDER_STYLE_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    );
  };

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
                  aria-label="셀 스타일"
                />
              }
            >
              <TableProperties className="size-4" />
            </PopoverTrigger>
          }
        />
        <TooltipContent>{tooltip ?? '셀 스타일'}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" side="bottom" className="w-76 max-h-[80vh] overflow-y-auto">
        <div className="flex flex-col gap-3">
          {/* 여백 — 상/좌/우/하 십자 배치 */}
          <div className="flex flex-col gap-1.5">
            <Label className="flex items-center gap-1.5 text-sm">
              <TableProperties fontSize="small" />
              셀 스타일{tdCount > 1 ? ` (${tdCount}개 셀)` : ''}
            </Label>
            <div className="flex flex-col items-center gap-1.5">
              <UnitInput
                disabled={disabled}
                value={typingState.paddingTop}
                onChange={nullableUnitChange((v) => handleChange('paddingTop', v !== null ? Math.max(0, v) : null))}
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
                  onChange={nullableUnitChange((v) => handleChange('paddingLeft', v !== null ? Math.max(0, v) : null))}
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
                  value={typingState.paddingRight}
                  onChange={nullableUnitChange((v) => handleChange('paddingRight', v !== null ? Math.max(0, v) : null))}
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
                onChange={nullableUnitChange((v) => handleChange('paddingBottom', v !== null ? Math.max(0, v) : null))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
            </div>
          </div>

          <div className="border-t" />

          {/* 테두리 — 상/좌/우/하 십자 배치, 각 면마다 width + style */}
          <div className="flex flex-col gap-1.5">
            <Label className="flex items-center gap-1.5 text-sm">
              <SquareDashedTopSolid fontSize="small" />
              테두리
            </Label>
            <div className="flex flex-col items-center gap-1.5">
              {renderBorderSide('Top')}
              <div className="flex items-center justify-center gap-1.5 relative w-full h-24">
                {renderBorderSide('Left', 'absolute top-1 left-1 [&_div]:bg-popover [&_button]:bg-popover')}
                <div className="size-16 rounded-md border-2 border-dashed border-input bg-muted/40 flex items-center justify-center text-xs text-muted-foreground">
                  굵기 /<br />스타일
                </div>
                {renderBorderSide('Right', 'absolute bottom-1 right-1 [&_div]:bg-popover [&_button]:bg-popover')}
              </div>
              {renderBorderSide('Bottom')}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Palette className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground w-12 shrink-0">색상</span>
              <Select
                disabled={disabled}
                value={(tdStyleProp?.borderColor as string | undefined) ?? NULL_VALUE}
                onValueChange={(value) => handleChange('borderColor', value === NULL_VALUE ? null : value)}
              >
                <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                  <SelectValue>
                    {tdStyleProp?.borderColor != null ? (tdStyleProp.borderColor as string) : '없음'}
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
          </div>

          <div className="border-t" />

          {/* 배경색 */}
          <div className="flex items-center gap-2">
            <Palette className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-12 shrink-0">배경</span>
            <Select
              disabled={disabled}
              value={(tdStyleProp?.backgroundColor as string | undefined) ?? NULL_VALUE}
              onValueChange={(value) => handleChange('backgroundColor', value === NULL_VALUE ? null : value)}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {tdStyleProp?.backgroundColor != null ? (tdStyleProp.backgroundColor as string) : '없음'}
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

          {/* 배경 투명도 */}
          <div className="flex items-center gap-2">
            <Droplet className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-12 shrink-0">투명도</span>
            <Slider
              disabled={disabled}
              className="flex-1"
              min={0}
              max={100}
              step={1}
              value={[Math.round((tdStyleProp?.backgroundOpacity ?? 1) * 100)]}
              onValueChange={(value) => {
                const pct = Array.isArray(value) ? value[0] : value;
                if (pct == null) return;
                handleChange('backgroundOpacity', pct / 100);
              }}
            />
            <span className="text-xs tabular-nums w-9 text-right shrink-0">
              {Math.round((tdStyleProp?.backgroundOpacity ?? 1) * 100)}%
            </span>
          </div>

          <div className="border-t" />

          {/* 대각선 */}
          <div className="flex flex-col gap-1.5">
            <Label className="flex items-center gap-1.5 text-sm">
              <Split fontSize="small" />
              대각선
            </Label>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="td-diagonal-tl-br"
                  checked={tdStyleProp?.diagonalTlBr ?? false}
                  onCheckedChange={(checked) => handleChange('diagonalTlBr', checked === true)}
                />
                <Label htmlFor="td-diagonal-tl-br" className="cursor-pointer flex items-center">
                  <MoveDiagonal2 className="size-4" />
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="td-diagonal-tr-bl"
                  checked={tdStyleProp?.diagonalTrBl ?? false}
                  onCheckedChange={(checked) => handleChange('diagonalTrBl', checked === true)}
                />
                <Label htmlFor="td-diagonal-tr-bl" className="cursor-pointer flex items-center">
                  <MoveDiagonal className="size-4" />
                </Label>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Ruler className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground w-10 shrink-0">굵기</span>
              <UnitInput
                disabled={disabled}
                value={typingState.diagonalWidth}
                onChange={nullableUnitChange((v) => handleChange('diagonalWidth', v !== null ? Math.max(0, v) : null))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons
                className="flex-1"
              />
            </div>
            <div className="flex items-center gap-2">
              <Palette className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground w-10 shrink-0">색상</span>
              <Select
                disabled={disabled}
                value={(tdStyleProp?.diagonalColor as string | undefined) ?? NULL_VALUE}
                onValueChange={(value) => handleChange('diagonalColor', value === NULL_VALUE ? null : value)}
              >
                <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                  <SelectValue>
                    {tdStyleProp?.diagonalColor != null ? (tdStyleProp.diagonalColor as string) : '없음'}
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
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}