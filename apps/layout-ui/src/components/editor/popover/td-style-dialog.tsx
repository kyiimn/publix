import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { UnitInput } from '@/components/ui/unit-input';
import { Slider } from '@/components/ui/slider';
import { Checkbox } from '@/components/ui/checkbox';
import { IconCombo } from '@/components/ui/icon-combo';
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
import {
  BorderStyleSolidIcon,
  BorderStyleDottedIcon,
  BorderStyleDashedIcon,
} from '@/icons';
import { cn } from '@/lib/utils';
import { getColorHex } from '@/components/editor/toolbar/shared';

/**
 * 테이블 셀의 편집 가능한 스타일 집합.
 * border 4면(width/color/style), padding 4면, 배경색/투명도, 대각선.
 */
export type TdStyle = {
  borderTopWidth: number;
  borderTopColor: string;
  borderTopStyle: BoxBorderStyle;
  borderRightWidth: number;
  borderRightColor: string;
  borderRightStyle: BoxBorderStyle;
  borderBottomWidth: number;
  borderBottomColor: string;
  borderBottomStyle: BoxBorderStyle;
  borderLeftWidth: number;
  borderLeftColor: string;
  borderLeftStyle: BoxBorderStyle;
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

const NULL_VALUE = '__null__';

type TdDiagonal = 'tl-br' | 'tr-bl';

const BORDER_STYLE_OPTIONS: ReadonlyArray<{ value: BoxBorderStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
];

const STYLE_ICON_MAP: Record<BoxBorderStyle, React.FC<React.SVGProps<SVGSVGElement>>> = {
  solid: BorderStyleSolidIcon,
  dotted: BorderStyleDottedIcon,
  dashed: BorderStyleDashedIcon,
};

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

type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

export type TdStyleDialogProps = {
  /** 선택된 셀(들)의 병합된 TD 스타일. undefined면 비활성화. */
  tdStyle: PartialTdStyle | undefined;
  /** 확인 시 TD 스타일 변경을 일괄 적용할 콜백. */
  onTdStyleChange: (style: PartialTdStyle) => void;
  /** 현재 선택된 셀 개수. 1개일 때 "선택안함" 옵션을 숨긴다. */
  tdCount: number;
  /** Dialog 열림 상태. */
  open: boolean;
  /** Dialog 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /** 선택 대상의 고유 키. */
  selectionKey: string;
};

/**
 * 테이블 셀 스타일 편집 Dialog.
 *
 * 기존 TdStylePopover와 달리 즉시 반영하지 않고 확인 버튼을 통해 일괄 반영한다.
 * 각 면의 테두리 색상을 개별적으로 설정할 수 있다.
 */
export function TdStyleDialog({
  tdStyle: tdStyleProp,
  onTdStyleChange,
  tdCount,
  open,
  onOpenChange,
  selectionKey,
}: TdStyleDialogProps): React.ReactElement {
  const disabled = tdStyleProp === undefined;
  const showNullOption = tdCount !== 1;

  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);
  const [typingState, setTypingState] = React.useState<TdTypingState>(() =>
    extractTdTypingState(tdStyleProp),
  );
  const [localTdStyle, setLocalTdStyle] = React.useState<PartialTdStyle>(() => ({ ...tdStyleProp ?? {} }));

  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);
  const prevTdStyleRef = React.useRef(tdStyleProp);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    const tdStyleChanged = prevTdStyleRef.current !== tdStyleProp;
    if (!openChanged && !keyChanged && !tdStyleChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    prevTdStyleRef.current = tdStyleProp;
    setTypingState(extractTdTypingState(tdStyleProp));
    setLocalTdStyle({ ...tdStyleProp ?? {} });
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

  const handleConfirm = React.useCallback((): void => {
    const patch: PartialTdStyle = {};

    if (typingState.borderTopWidth !== null) patch.borderTopWidth = Math.max(0, typingState.borderTopWidth);
    if (typingState.borderRightWidth !== null) patch.borderRightWidth = Math.max(0, typingState.borderRightWidth);
    if (typingState.borderBottomWidth !== null) patch.borderBottomWidth = Math.max(0, typingState.borderBottomWidth);
    if (typingState.borderLeftWidth !== null) patch.borderLeftWidth = Math.max(0, typingState.borderLeftWidth);
    if (typingState.paddingTop !== null) patch.paddingTop = Math.max(0, typingState.paddingTop);
    if (typingState.paddingRight !== null) patch.paddingRight = Math.max(0, typingState.paddingRight);
    if (typingState.paddingBottom !== null) patch.paddingBottom = Math.max(0, typingState.paddingBottom);
    if (typingState.paddingLeft !== null) patch.paddingLeft = Math.max(0, typingState.paddingLeft);
    if (typingState.diagonalWidth !== null) patch.diagonalWidth = Math.max(0, typingState.diagonalWidth);

    if (localTdStyle.borderTopStyle !== undefined) patch.borderTopStyle = localTdStyle.borderTopStyle;
    if (localTdStyle.borderRightStyle !== undefined) patch.borderRightStyle = localTdStyle.borderRightStyle;
    if (localTdStyle.borderBottomStyle !== undefined) patch.borderBottomStyle = localTdStyle.borderBottomStyle;
    if (localTdStyle.borderLeftStyle !== undefined) patch.borderLeftStyle = localTdStyle.borderLeftStyle;

    if (localTdStyle.borderTopColor !== undefined) patch.borderTopColor = localTdStyle.borderTopColor || undefined;
    if (localTdStyle.borderRightColor !== undefined) patch.borderRightColor = localTdStyle.borderRightColor || undefined;
    if (localTdStyle.borderBottomColor !== undefined) patch.borderBottomColor = localTdStyle.borderBottomColor || undefined;
    if (localTdStyle.borderLeftColor !== undefined) patch.borderLeftColor = localTdStyle.borderLeftColor || undefined;

    if (localTdStyle.backgroundColor !== undefined) patch.backgroundColor = localTdStyle.backgroundColor || undefined;
    if (localTdStyle.backgroundOpacity !== undefined) patch.backgroundOpacity = localTdStyle.backgroundOpacity;
    if (localTdStyle.diagonalColor !== undefined) patch.diagonalColor = localTdStyle.diagonalColor || undefined;
    if (localTdStyle.diagonalTlBr !== undefined) patch.diagonalTlBr = localTdStyle.diagonalTlBr;
    if (localTdStyle.diagonalTrBl !== undefined) patch.diagonalTrBl = localTdStyle.diagonalTrBl;

    if (Object.keys(patch).length > 0) {
      onTdStyleChange(patch);
    }

    onOpenChange(false);
  }, [typingState, localTdStyle, onTdStyleChange, onOpenChange]);

  const renderBorderSide = (
    side: 'Top' | 'Right' | 'Bottom' | 'Left',
    className?: string,
  ): React.ReactElement => {
    const widthField = `border${side}Width` as keyof TdStyle;
    const styleField = `border${side}Style` as keyof TdStyle;
    const colorField = `border${side}Color` as keyof TdStyle;
    const widthTypingField = `border${side}Width` as keyof TdTypingState;

    return (
      <div className={cn('flex flex-col items-center gap-1', className)}>
        <UnitInput
          disabled={disabled}
          value={typingState[widthTypingField]}
          onChange={nullableUnitChange((v) => setTypingState((prev) => ({
            ...prev,
            [widthTypingField]: v !== null ? Math.max(0, v) : null,
          })))}
          unit="mm"
          step={0.1}
          min={0}
          showStepButtons2
          className="w-28"
        />
        <div className="flex flex-row items-center gap-1">
          <IconCombo<BoxBorderStyle>
            value={(localTdStyle[styleField] as BoxBorderStyle | undefined) ?? 'solid'}
            onValueChange={(v) => {
              if (v !== null) setLocalTdStyle((prev) => ({ ...prev, [styleField]: v }));
            }}
            options={BORDER_STYLE_OPTIONS}
            disabled={disabled}
            renderTrigger={(opt) => {
              const SIcon = STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
              return <SIcon width={16} height={16} />;
            }}
            renderOption={(opt) => {
              const SIcon = STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
              return (
                <span className="flex items-center gap-1.5">
                  <SIcon width={16} height={16} />
                  <span className="text-xs">{opt.label}</span>
                </span>
              );
            }}
            columns={1}
          />
          <IconCombo<string>
            value={(localTdStyle[colorField] as string | undefined) ?? null}
            onValueChange={(v) => {
              setLocalTdStyle((prev) => ({ ...prev, [colorField]: v ?? undefined }));
            }}
            options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
            nullable
            nullLabel="없음"
            disabled={disabled}
            className="overflow-hidden"
            renderTrigger={() => (
              <span
                className="inline-block size-5 rounded-sm border border-border"
                style={{ backgroundColor: getColorHex(colorOptions, (localTdStyle[colorField] as string | undefined) ?? null) }}
              />
            )}
            renderNullTrigger={() => (
              <span className="inline-block size-5 rounded-sm border border-border border-dashed" />
            )}
            renderOption={(opt) => {
              const co = colorOptions.find((c) => c.name === opt.value);
              return (
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block size-5 rounded-sm border border-border"
                    style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }}
                  />
                  <span className="text-xs">{opt.label}</span>
                </span>
              );
            }}
            columns={1}
          />
        </div>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="max-w-96 max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            셀 속성{tdCount > 1 ? ` (${tdCount}개 셀)` : ''}
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {/* 여백 — 상/좌/우/하 십자 배치 */}
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-col items-center gap-1.5">
              <UnitInput
                disabled={disabled}
                value={typingState.paddingTop}
                onChange={nullableUnitChange((v) => setTypingState((prev) => ({ ...prev, paddingTop: v !== null ? Math.max(0, v) : null })))}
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
                  onChange={nullableUnitChange((v) => setTypingState((prev) => ({ ...prev, paddingLeft: v !== null ? Math.max(0, v) : null })))}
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
                  onChange={nullableUnitChange((v) => setTypingState((prev) => ({ ...prev, paddingRight: v !== null ? Math.max(0, v) : null })))}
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
                onChange={nullableUnitChange((v) => setTypingState((prev) => ({ ...prev, paddingBottom: v !== null ? Math.max(0, v) : null })))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
            </div>
          </div>

          <div className="border-t" />

          {/* 테두리 — 상/좌/우/하 십자 배치, 각 면마다 굵기/스타일/색상 */}
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-col items-center gap-1.5">
              {renderBorderSide('Top')}
              <div className="flex items-center justify-center gap-1.5 relative w-full h-24">
                {renderBorderSide('Left', 'absolute top-1 left-1 [&_div]:bg-popover [&_button]:bg-popover')}
                <div className="size-16 rounded-md border-2 border-dashed border-input bg-muted/40 flex items-center justify-center text-xs text-muted-foreground">
                  테두리
                </div>
                {renderBorderSide('Right', 'absolute bottom-1 right-1 [&_div]:bg-popover [&_button]:bg-popover')}
              </div>
              {renderBorderSide('Bottom')}
            </div>
          </div>

          <div className="border-t" />

          {/* 배경색 */}
          <div className="flex items-center gap-2">
            <Palette className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-12 shrink-0">배경</span>
            <Select
              disabled={disabled}
              value={(localTdStyle.backgroundColor as string | undefined) ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalTdStyle((prev) => ({ ...prev, backgroundColor: value === NULL_VALUE ? undefined : (value as string | undefined) }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localTdStyle.backgroundColor ?? '없음'}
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
              value={[Math.round((localTdStyle.backgroundOpacity ?? 1) * 100)]}
              onValueChange={(value) => {
                const pct = Array.isArray(value) ? value[0] : value;
                if (pct == null) return;
                setLocalTdStyle((prev) => ({ ...prev, backgroundOpacity: pct / 100 }));
              }}
            />
            <span className="text-xs tabular-nums w-9 text-right shrink-0">
              {Math.round((localTdStyle.backgroundOpacity ?? 1) * 100)}%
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
                  checked={localTdStyle.diagonalTlBr ?? false}
                  onCheckedChange={(checked) => setLocalTdStyle((prev) => ({ ...prev, diagonalTlBr: checked === true }))}
                />
                <Label htmlFor="td-diagonal-tl-br" className="cursor-pointer flex items-center">
                  <MoveDiagonal2 className="size-4" />
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="td-diagonal-tr-bl"
                  checked={localTdStyle.diagonalTrBl ?? false}
                  onCheckedChange={(checked) => setLocalTdStyle((prev) => ({ ...prev, diagonalTrBl: checked === true }))}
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
                onChange={nullableUnitChange((v) => setTypingState((prev) => ({ ...prev, diagonalWidth: v !== null ? Math.max(0, v) : null })))}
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
                value={(localTdStyle.diagonalColor as string | undefined) ?? NULL_VALUE}
                onValueChange={(value) => {
                  setLocalTdStyle((prev) => ({ ...prev, diagonalColor: value === NULL_VALUE ? undefined : (value as string | undefined) }));
                }}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue>
                    {localTdStyle.diagonalColor ?? '없음'}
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
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button onClick={handleConfirm}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}