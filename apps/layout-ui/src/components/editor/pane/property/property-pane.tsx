import * as React from 'react';
import {
  cn,
  Button,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  UnitInput,
  IconCombo,
  OpacityInput,
  cmykToHex,
} from '@publix/ui';
import { FlipHorizontal, Droplets } from 'lucide-react';
import { fetchApi } from '@publix/core';
import type { ColorInfoListResponse, FontInfoListResponse, TextStylePresetListResponse } from '@publix/dto';
import { DEFAULT_FONT_SIZE, type FramePosition, type FrameBorderStyle, type TextStyle, type ParagraphStyle } from 'layout-element/react';
import {
  BringForward,
  BringToFront,
  SendBackward,
  SendToBack,
  BorderTopIcon,
  BorderRightIcon,
  BorderBottomIcon,
  BorderLeftIcon,
  BorderAllIcon,
  BorderNoneIcon,
  BorderStyleSolidIcon,
  BorderStyleDottedIcon,
  BorderStyleDashedIcon,
} from '@/icons';
import {
  type ZIndexOrder,
  type ToolbarColorOption,
  type ToolbarFontOption,
  getColorHex,
} from '@/components/editor/toolbar/shared';
import type { ToolbarStylePresetOption } from '@/components/editor/editor-toolbar';
import type { PartialFrameStyle, PartialImageStyle, PartialTdStyle } from '@/components/editor/popover';
import type { FrameDimensions } from '@/components/editor/layout-editor-utils';
import type { ColumnSetting } from '@/components/editor/column-setting';
import type { TableBorderSide, TableBorderFaceValue, TableDiagonalSide } from '@/components/editor/table-border-utils';
import { PropertySection } from './property-section';
import { CharacterSection } from './character-section';
import { ParagraphSection } from './paragraph-section';
import { ImageSection } from './image-section';
import { TableSection } from './table-section';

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

type PaddingField = 'pt' | 'pr' | 'pb' | 'pl';

type PropertyPaneProps = {
  // 선택/프레임
  selectedLayoutCount: number;
  positionValue: FramePosition | null;
  onPositionChange: (position: FramePosition) => void;
  onZIndexOrderChange: (order: ZIndexOrder) => void;
  onFlipLayoutClick: () => void;
  frameStyle: PartialFrameStyle | undefined;
  onFrameStyleChange: (partial: PartialFrameStyle) => void;
  // 위치/크기/여백
  frameDimensions?: FrameDimensions;
  onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  onPaddingChange?: (field: PaddingField, value: number) => void;
  // 텍스트
  textStyle: Partial<TextStyle> | undefined;
  onTextStyleChange: (style: Partial<TextStyle>) => void;
  paragraphStyle: Partial<ParagraphStyle> | undefined;
  onParagraphStyleChange: (style: Partial<ParagraphStyle>) => void;
  textFrameFrameCount: number;
  selectionKey: string;
  onSelectClose?: () => void;
  // 이미지
  imageStyle: PartialImageStyle | undefined;
  onImageStyleChange: (style: PartialImageStyle) => void;
  imageFrameCount: number;
  // 표
  tableContextActive: boolean;
  cellBlockActive: boolean;
  onInsertRowAbove: () => void;
  onInsertRowBelow: () => void;
  onInsertColLeft: () => void;
  onInsertColRight: () => void;
  onDeleteRow: () => void;
  onDeleteCol: () => void;
  canMerge: boolean;
  canUnmerge: boolean;
  onMerge: () => void;
  onUnmerge: () => void;
  canEqualize: boolean;
  onEqualizeColWidth: () => void;
  onEqualizeRowHeight: () => void;
  selectedCellCount: number;
  onApplyTableBorder: (side: TableBorderSide, face: TableBorderFaceValue) => void;
  tdStyle: PartialTdStyle | undefined;
  onTdStyleChange: (partial: PartialTdStyle) => void;
  onApplyTableDiagonal: (side: TableDiagonalSide, width: number, color: string | undefined) => void;
  // 문서 (선택 없음일 때 표시)
  onDocumentSettingOpen: () => void;
  pageWidth: number;
  pageHeight: number;
  columnSetting: ColumnSetting;
};

const PropertyPaneImpl = ({
  selectedLayoutCount,
  positionValue,
  onPositionChange,
  onZIndexOrderChange,
  onFlipLayoutClick,
  frameStyle,
  onFrameStyleChange,
  frameDimensions,
  onFrameDimensionChange,
  onPaddingChange,
  textStyle,
  onTextStyleChange,
  paragraphStyle,
  onParagraphStyleChange,
  textFrameFrameCount,
  selectionKey,
  onSelectClose,
  imageStyle,
  onImageStyleChange,
  imageFrameCount,
  tableContextActive,
  cellBlockActive,
  onInsertRowAbove,
  onInsertRowBelow,
  onInsertColLeft,
  onInsertColRight,
  onDeleteRow,
  onDeleteCol,
  canMerge,
  canUnmerge,
  onMerge,
  onUnmerge,
  canEqualize,
  onEqualizeColWidth,
  onEqualizeRowHeight,
  selectedCellCount,
  onApplyTableBorder,
  tdStyle,
  onTdStyleChange,
  onApplyTableDiagonal,
  onDocumentSettingOpen,
  pageWidth,
  pageHeight,
  columnSetting,
}: PropertyPaneProps): React.ReactElement => {
  const [colorOptions, setColorOptions] = React.useState<ToolbarColorOption[]>([]);
  const [fontOptions, setFontOptions] = React.useState<ToolbarFontOption[]>([]);
  const [stylePresetOptions, setStylePresetOptions] = React.useState<ToolbarStylePresetOption[]>([]);

  React.useEffect(() => {
    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (data) {
          setColorOptions(data.items.map((c) => ({
            name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black,
          })));
        }
      })
      .catch(() => { });
    void fetchApi<FontInfoListResponse>('/code/font-info?isUse=true')
      .then((data) => { if (data) setFontOptions(data.items.map((f) => ({ name: f.name }))); })
      .catch(() => { });
    void fetchApi<TextStylePresetListResponse>('/code/text-style-preset?isUse=true')
      .then((data) => {
        if (data) {
          setStylePresetOptions(data.items.map((p) => ({
            uid: p.uid, name: p.name, textStyle: p.data.textStyle, paragraphStyle: p.data.paragraphStyle,
          })));
        }
      })
      .catch(() => { });
  }, []);

  const [brushWidth, setBrushWidth] = React.useState<number>(0.5);
  const [tableBrushStyle, setTableBrushStyle] = React.useState<FrameBorderStyle>('solid');
  const [tableBrushWidth, setTableBrushWidth] = React.useState<number>(0.3);
  const [tableBrushColor, setTableBrushColor] = React.useState<string | null>(null);
  const [tableDiagonalWidth, setTableDiagonalWidth] = React.useState<number>(0.2);

  React.useEffect(() => {
    if (colorOptions.length > 0 && tableBrushColor === null) {
      setTableBrushColor(colorOptions[0]!.name);
    }
  }, [colorOptions, tableBrushColor]);

  const disabled = selectedLayoutCount === 0;

  if (selectedLayoutCount === 0) {
    return (
      <div className="flex h-full flex-col overflow-y-auto">
        <DocumentSection
          onDocumentSettingOpen={onDocumentSettingOpen}
          pageWidth={pageWidth}
          pageHeight={pageHeight}
          columnSetting={columnSetting}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {textFrameFrameCount > 0 && (
        <PropertySection title="문자" defaultOpen>
          <CharacterSection
            textStyle={textStyle}
            onTextStyleChange={onTextStyleChange}
            onParagraphStyleChange={onParagraphStyleChange}
            textFrameFrameCount={textFrameFrameCount}
            selectionKey={selectionKey}
            fontOptions={fontOptions}
            colorOptions={colorOptions}
            stylePresetOptions={stylePresetOptions}
            onSelectClose={onSelectClose}
          />
        </PropertySection>
      )}

      {textFrameFrameCount > 0 && (
        <PropertySection title="단락" defaultOpen={false}>
          <ParagraphSection
            paragraphStyle={paragraphStyle}
            onParagraphStyleChange={onParagraphStyleChange}
            lineGapBaseFontSizeMm={textStyle?.fontSize ?? DEFAULT_FONT_SIZE}
            selectionKey={selectionKey}
          />
        </PropertySection>
      )}

      {imageFrameCount > 0 && (
        <PropertySection title="이미지" defaultOpen>
          <ImageSection
            imageStyle={imageStyle}
            onImageStyleChange={onImageStyleChange}
            imageFrameCount={imageFrameCount}
            selectionKey={selectionKey}
          />
        </PropertySection>
      )}

      {tableContextActive && (
        <PropertySection title="표" defaultOpen>
          <TableSection
            cellBlockActive={cellBlockActive}
            onInsertRowAbove={onInsertRowAbove}
            onInsertRowBelow={onInsertRowBelow}
            onInsertColLeft={onInsertColLeft}
            onInsertColRight={onInsertColRight}
            onDeleteRow={onDeleteRow}
            onDeleteCol={onDeleteCol}
            canMerge={canMerge}
            canUnmerge={canUnmerge}
            onMerge={onMerge}
            onUnmerge={onUnmerge}
            canEqualize={canEqualize}
            onEqualizeColWidth={onEqualizeColWidth}
            onEqualizeRowHeight={onEqualizeRowHeight}
            selectedCellCount={selectedCellCount}
            onApplyTableBorder={onApplyTableBorder}
            tdStyle={tdStyle}
            onTdStyleChange={onTdStyleChange}
            onApplyTableDiagonal={onApplyTableDiagonal}
            colorOptions={colorOptions}
            brushStyle={tableBrushStyle}
            onBrushStyleChange={setTableBrushStyle}
            brushWidth={tableBrushWidth}
            onBrushWidthChange={setTableBrushWidth}
            brushColor={tableBrushColor}
            onBrushColorChange={setTableBrushColor}
            diagonalWidth={tableDiagonalWidth}
            onDiagonalWidthChange={setTableDiagonalWidth}
            diagonalColor={tdStyle?.diagonalColor ?? null}
          />
        </PropertySection>
      )}

      <PropertySection title="변환" defaultOpen>
        <TransformSection
          positionValue={positionValue}
          onPositionChange={onPositionChange}
          frameDimensions={frameDimensions}
          onFrameDimensionChange={onFrameDimensionChange}
          disabled={disabled}
          onFlipLayoutClick={onFlipLayoutClick}
        />
      </PropertySection>

      <PropertySection title="모양" defaultOpen={false}>
        <AppearanceSection
          frameStyle={frameStyle}
          onFrameStyleChange={onFrameStyleChange}
          colorOptions={colorOptions}
          disabled={disabled}
          brushWidth={brushWidth}
          onBrushWidthChange={setBrushWidth}
        />
      </PropertySection>

      <PropertySection title="여백" defaultOpen={false}>
        <PaddingSection
          frameDimensions={frameDimensions}
          onPaddingChange={onPaddingChange}
          disabled={disabled}
        />
      </PropertySection>

      <PropertySection title="정렬" defaultOpen>
        <ArrangeSection
          onZIndexOrderChange={onZIndexOrderChange}
          disabled={disabled}
        />
      </PropertySection>
    </div>
  );
};

type TransformSectionProps = {
  positionValue: FramePosition | null;
  onPositionChange: (position: FramePosition) => void;
  frameDimensions?: FrameDimensions;
  onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  disabled: boolean;
  onFlipLayoutClick: () => void;
};

function TransformSection({
  positionValue,
  onPositionChange,
  frameDimensions,
  onFrameDimensionChange,
  disabled,
  onFlipLayoutClick,
}: TransformSectionProps): React.ReactElement {
  const isStatic = frameDimensions && !frameDimensions.mixedPosition && frameDimensions.position === 'static';
  const xUnit = isStatic ? '단' : 'mm';
  const yUnit = isStatic ? '라인' : 'mm';

  const field = (key: 'x' | 'y' | 'w' | 'h'): number | null =>
    frameDimensions && !frameDimensions.mixedPosition ? (frameDimensions[key] ?? null) : null;

  const handleChange = (key: 'x' | 'y' | 'w' | 'h') => (e: React.ChangeEvent<HTMLInputElement>): void => {
    const v = Number(e.target.value);
    if (isNaN(v)) return;
    onFrameDimensionChange?.(key, v);
  };

  const dimensionField = (label: string, key: 'x' | 'y' | 'w' | 'h', unit: string, step: number, maxDec: number): React.ReactElement => (
    <div className="flex items-center gap-1.5">
      <span className="w-4 shrink-0 text-xs text-muted-foreground">{label}</span>
      <UnitInput
        value={field(key)}
        onChange={handleChange(key)}
        unit={unit}
        step={step}
        maxDecimalDigits={maxDec}
        disabled={disabled}
        variant="compact"
        showStepButtons2
        className="flex-1"
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <span className="text-xs text-muted-foreground">위치기준</span>
        <div className="flex rounded-md border border-input">
          <button
            type="button"
            onClick={() => onPositionChange('static')}
            disabled={disabled}
            className={cn('px-2 py-1 text-xs', positionValue === 'static' ? 'bg-primary/15 text-primary' : 'hover:bg-muted')}
          >
            정적
          </button>
          <button
            type="button"
            onClick={() => onPositionChange('absolute')}
            disabled={disabled}
            className={cn('px-2 py-1 text-xs', positionValue === 'absolute' ? 'bg-primary/15 text-primary' : 'hover:bg-muted')}
          >
            절대
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        {dimensionField('X', 'x', xUnit, isStatic ? 1 : 0.1, isStatic ? 0 : 2)}
        {dimensionField('Y', 'y', yUnit, isStatic ? 1 : 0.1, isStatic ? 0 : 2)}
        {dimensionField('W', 'w', xUnit, isStatic ? 1 : 0.1, isStatic ? 0 : 2)}
        {dimensionField('H', 'h', yUnit, isStatic ? 1 : 0.1, isStatic ? 0 : 2)}
      </div>
      <div className="flex items-center gap-1.5">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="outline"
                size="sm"
                onClick={onFlipLayoutClick}
                className="flex-1"
              >
                <FlipHorizontal className="size-4" />
                좌우 반전
              </Button>
            )}
          />
          <TooltipContent>좌우 반전 (선택된 요소가 없으면 전체 반전)</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}

type AppearanceSectionProps = {
  frameStyle: PartialFrameStyle | undefined;
  onFrameStyleChange: (partial: PartialFrameStyle) => void;
  colorOptions: ToolbarColorOption[];
  disabled: boolean;
  brushWidth: number;
  onBrushWidthChange: (width: number) => void;
};

function AppearanceSection({
  frameStyle,
  onFrameStyleChange,
  colorOptions,
  disabled,
  brushWidth,
  onBrushWidthChange,
}: AppearanceSectionProps): React.ReactElement {
  const [brushStyle, setBrushStyle] = React.useState<FrameBorderStyle>('solid');
  const [brushColor, setBrushColor] = React.useState<string | null>(null);
  const [bgColor, setBgColor] = React.useState<string | null>(null);
  const [bgOpacity, setBgOpacity] = React.useState<number>(100);

  React.useEffect(() => {
    if (colorOptions.length > 0 && brushColor === null) setBrushColor(colorOptions[0]!.name);
  }, [colorOptions, brushColor]);

  React.useEffect(() => {
    if (!frameStyle) return;
    setBrushStyle(frameStyle.borderStyle ?? 'solid');
    setBrushColor(frameStyle.borderColor ?? null);
  }, [frameStyle?.borderStyle, frameStyle?.borderColor]);

  const injectBorder = React.useCallback(
    (side: 'Top' | 'Right' | 'Bottom' | 'Left'): void => {
      if (disabled) return;
      const widthKey = `border${side}Width` as keyof PartialFrameStyle;
      onFrameStyleChange({
        [widthKey]: brushWidth,
        borderStyle: brushStyle,
        borderColor: brushColor ?? colorOptions[0]?.name,
      });
    },
    [disabled, brushStyle, brushWidth, brushColor, colorOptions, onFrameStyleChange],
  );

  const injectAll = React.useCallback((): void => {
    if (disabled) return;
    onFrameStyleChange({
      borderTopWidth: brushWidth,
      borderRightWidth: brushWidth,
      borderBottomWidth: brushWidth,
      borderLeftWidth: brushWidth,
      borderStyle: brushStyle,
      borderColor: brushColor ?? colorOptions[0]?.name,
    });
  }, [disabled, brushStyle, brushWidth, brushColor, colorOptions, onFrameStyleChange]);

  const clearAll = React.useCallback((): void => {
    if (disabled) return;
    onFrameStyleChange({
      borderTopWidth: 0,
      borderRightWidth: 0,
      borderBottomWidth: 0,
      borderLeftWidth: 0,
      borderColor: undefined,
    });
  }, [disabled, onFrameStyleChange]);

  const borderButton = (label: string, icon: React.ReactElement, onClick: () => void): React.ReactElement => (
    <Button type="button" variant="ghost" size="icon" disabled={disabled} className="size-7" aria-label={label} onClick={onClick}>
      {icon}
    </Button>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">배경</span>
        <div className="flex items-center gap-1.5">
          <IconCombo<string>
            value={bgColor}
            onValueChange={(v) => {
              setBgColor(v);
              onFrameStyleChange({ backgroundColor: v ?? undefined, backgroundOpacity: v != null ? bgOpacity / 100 : undefined });
            }}
            options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
            nullable
            nullLabel="없음"
            disabled={disabled}
            renderTrigger={() => (
              <span className="inline-block size-5 border border-border" style={{ backgroundColor: getColorHex(colorOptions, bgColor) }} />
            )}
            renderNullTrigger={() => <span className="inline-block size-5 border border-border border-dashed" />}
            renderOption={(opt) => {
              const co = colorOptions.find((c) => c.name === opt.value);
              return (
                <span className="flex items-center gap-1.5">
                  <span className="inline-block size-5 border border-border" style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }} />
                  <span className="text-xs">{opt.label}</span>
                </span>
              );
            }}
            columns={1}
          />
          <div className="flex items-center gap-0.5">
            <Droplets className="size-3.5 shrink-0 text-muted-foreground" />
            <OpacityInput
              value={bgOpacity}
              onValueChange={(v) => {
                setBgOpacity(v);
                onFrameStyleChange({ backgroundColor: bgColor ?? undefined, backgroundOpacity: bgColor != null ? v / 100 : undefined });
              }}
              disabled={disabled || bgColor === null}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">테두리</span>
        <div className="flex items-center gap-0.5">
          {borderButton('테두리 - 위쪽 적용', <BorderTopIcon className="size-4" />, () => injectBorder('Top'))}
          {borderButton('테두리 - 오른쪽 적용', <BorderRightIcon className="size-4" />, () => injectBorder('Right'))}
          {borderButton('테두리 - 아래쪽 적용', <BorderBottomIcon className="size-4" />, () => injectBorder('Bottom'))}
          {borderButton('테두리 - 왼쪽 적용', <BorderLeftIcon className="size-4" />, () => injectBorder('Left'))}
          {borderButton('전체 테두리 적용', <BorderAllIcon className="size-4" />, injectAll)}
          {borderButton('테두리 지움', <BorderNoneIcon className="size-4" />, clearAll)}
        </div>
        <div className="flex items-center gap-1.5">
          <IconCombo<FrameBorderStyle>
            value={brushStyle}
            onValueChange={(v) => {
              if (v !== null) {
                setBrushStyle(v);
                onFrameStyleChange({ borderStyle: v });
              }
            }}
            options={BOX_BORDER_STYLE_OPTIONS}
            disabled={disabled}
            renderTrigger={(opt) => {
              const Icon = STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
              return <Icon width={16} height={16} />;
            }}
            renderOption={(opt) => {
              const Icon = STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
              return (
                <span className="flex items-center gap-1.5">
                  <Icon width={16} height={16} />
                  <span className="text-xs">{opt.label}</span>
                </span>
              );
            }}
            columns={1}
          />
          <IconCombo<string>
            value={brushColor}
            onValueChange={(v) => {
              setBrushColor(v);
              onFrameStyleChange({ borderColor: v ?? undefined });
            }}
            options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
            nullable
            nullLabel="없음"
            disabled={disabled}
            renderTrigger={() => (
              <span className="inline-block size-5 border border-border" style={{ backgroundColor: getColorHex(colorOptions, brushColor) }} />
            )}
            renderNullTrigger={() => <span className="inline-block size-5 border border-border border-dashed" />}
            renderOption={(opt) => {
              const co = colorOptions.find((c) => c.name === opt.value);
              return (
                <span className="flex items-center gap-1.5">
                  <span className="inline-block size-5 border border-border" style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }} />
                  <span className="text-xs">{opt.label}</span>
                </span>
              );
            }}
            columns={1}
          />
          <UnitInput
            disabled={disabled}
            value={brushWidth}
            onChange={(e) => {
              const v = Number(e.target.value);
              onBrushWidthChange(isNaN(v) ? 0 : Math.max(0, v));
            }}
            unit="mm"
            step={0.1}
            min={0}
            showStepButtons2
            variant="compact"
            className="w-20"
          />
        </div>
      </div>
    </div>
  );
}

type PaddingSectionProps = {
  frameDimensions?: FrameDimensions;
  onPaddingChange?: (field: PaddingField, value: number) => void;
  disabled: boolean;
};

function PaddingSection({ frameDimensions, onPaddingChange, disabled }: PaddingSectionProps): React.ReactElement {
  const paddingValue = (field: PaddingField): number | null => {
    if (!frameDimensions || frameDimensions.mixedPosition) return null;
    return frameDimensions[field] ?? null;
  };

  const handleChange = (field: PaddingField) => (e: React.ChangeEvent<HTMLInputElement>): void => {
    const v = Number(e.target.value);
    if (isNaN(v)) return;
    onPaddingChange?.(field, v);
  };

  const PADDING_FIELDS: ReadonlyArray<{ field: PaddingField; icon: React.FC<React.SVGProps<SVGSVGElement>>; label: string }> = [
    { field: 'pt', icon: BorderTopIcon, label: '위' },
    { field: 'pr', icon: BorderRightIcon, label: '오른쪽' },
    { field: 'pb', icon: BorderBottomIcon, label: '아래' },
    { field: 'pl', icon: BorderLeftIcon, label: '왼쪽' },
  ];

  return (
    <div className="grid grid-cols-2 gap-4">
      {PADDING_FIELDS.map(({ field, icon: Icon }) => (
        <div key={field} className="flex items-center gap-1.5">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <UnitInput
            value={paddingValue(field)}
            onChange={handleChange(field)}
            unit="mm"
            step={0.5}
            maxDecimalDigits={1}
            min={0}
            disabled={disabled}
            variant="compact"
            showStepButtons2
            className="flex-1"
          />
        </div>
      ))}
    </div>
  );
}

type ArrangeSectionProps = {
  onZIndexOrderChange: (order: ZIndexOrder) => void;
  disabled: boolean;
};

function ArrangeSection({ onZIndexOrderChange, disabled }: ArrangeSectionProps): React.ReactElement {
  const items: ReadonlyArray<{ order: ZIndexOrder; label: string; icon: React.ReactElement }> = [
    { order: 'bring-to-front', label: '맨 앞으로', icon: <BringToFront className="size-4" /> },
    { order: 'bring-forward', label: '앞으로', icon: <BringForward /> },
    { order: 'send-backward', label: '뒤로', icon: <SendBackward size={4} /> },
    { order: 'send-to-back', label: '맨 뒤로', icon: <SendToBack size={4} /> },
  ];

  return (
    <div className="grid grid-cols-4 gap-1">
      {items.map(({ order, label, icon }) => (
        <Tooltip key={order}>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                disabled={disabled}
                className={cn('size-8', disabled && 'opacity-50')}
                aria-label={label}
                onClick={() => onZIndexOrderChange(order)}
              >
                {icon}
              </Button>
            )}
          />
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

type DocumentSectionProps = {
  onDocumentSettingOpen: () => void;
  pageWidth: number;
  pageHeight: number;
  columnSetting: ColumnSetting;
};

function DocumentSection({
  onDocumentSettingOpen,
  pageWidth,
  pageHeight,
  columnSetting,
}: DocumentSectionProps): React.ReactElement {
  return (
    <div className="flex flex-col gap-3 p-2">
      <div className="flex flex-col gap-1.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">문서 크기</span>
          <span>{pageWidth} × {pageHeight} mm</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">단</span>
          <span>{columnSetting.columnCount}단 · 간격 {columnSetting.gap}mm</span>
        </div>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onDocumentSettingOpen} className="w-full">
        문서 설정
      </Button>
    </div>
  );
}

export const PropertyPane = React.memo(PropertyPaneImpl);
