import * as React from 'react';
import {
  cn,
  Button,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Tabs,
  TabsList,
  TabsTrigger,
  Separator,
  Kbd,
  KbdGroup,
  IconCombo,
  OpacityInput,
  UnitInput,
  cmykToHex,
} from '@publix/ui';
import { Trash2, FlipHorizontal, Droplets } from 'lucide-react';
import type { FramePosition, FrameBorderStyle } from 'layout-element/react';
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
import { type ZIndexOrder, type ToolbarColorOption, getColorHex } from './shared';
import { type PartialFrameStyle, type FrameStyle } from '@/components/editor/popover';
import type { FrameDimensions } from '@/components/editor/layout-editor-utils';
import { RibbonGroup, RibbonStack, RibbonRow, RibbonGrid } from '@/components/editor/ribbon-group';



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

type FrameToolbarGroupProps = {
  positionValue: FramePosition | null;
  onPositionChange: (position: FramePosition) => void;
  selectedLayoutCount: number;
  onDeleteClick: () => void;
  onZIndexOrderChange: (order: ZIndexOrder) => void;
  onFlipLayoutClick: () => void;
  onFrameStyleChange: (partial: PartialFrameStyle) => void;
  frameStyle: PartialFrameStyle | undefined;
  /** 공유 색상 옵션 (EditorRibbon에서 로드). 그룹 언마운트 시에도 유지된다. */
  colorOptions: ToolbarColorOption[];
  /** 프레임 테두리 브러시 굵기 — 셀/프레임 선택과 동기화하지 않는 로컬 값. EditorRibbon에서 유지한다. */
  brushWidth: number;
  onBrushWidthChange: (width: number) => void;
  frameDimensions?: FrameDimensions;
  onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  onPaddingChange?: (field: 'pt' | 'pr' | 'pb' | 'pl', value: number) => void;
};

const FrameToolbarGroupImpl = ({
  positionValue,
  onPositionChange,
  selectedLayoutCount,
  onDeleteClick,
  onZIndexOrderChange,
  onFlipLayoutClick,
  onFrameStyleChange,
  frameStyle,
  colorOptions,
  brushWidth,
  onBrushWidthChange,
  frameDimensions,
  onFrameDimensionChange,
  onPaddingChange,
}: FrameToolbarGroupProps): React.ReactElement => {
  const disabled = selectedLayoutCount === 0;

  const isStatic = frameDimensions && !frameDimensions.mixedPosition && frameDimensions.position === 'static';
  const xUnit = isStatic ? '단' : 'mm';
  const yUnit = isStatic ? '라인' : 'mm';
  const dimDisabled = !frameDimensions || frameDimensions.mixedPosition;
  const dimValue = (field: 'x' | 'y' | 'w' | 'h'): number | null =>
    frameDimensions && !frameDimensions.mixedPosition ? (frameDimensions[field] ?? null) : null;
  const handleDimChange = (field: 'x' | 'y' | 'w' | 'h') => (e: React.ChangeEvent<HTMLInputElement>): void => {
    const v = Number(e.target.value);
    if (isNaN(v)) return;
    onFrameDimensionChange?.(field, v);
  };
  type PaddingField = 'pt' | 'pr' | 'pb' | 'pl';
  const paddingValue = (field: PaddingField): number | null =>
    frameDimensions && !frameDimensions.mixedPosition ? (frameDimensions[field] ?? null) : null;
  const handlePaddingChange = (field: PaddingField) => (e: React.ChangeEvent<HTMLInputElement>): void => {
    const v = Number(e.target.value);
    if (isNaN(v)) return;
    onPaddingChange?.(field, v);
  };
  const PADDING_FIELDS: ReadonlyArray<{
    field: PaddingField;
    icon: React.FC<React.SVGProps<SVGSVGElement>>;
    side: string;
  }> = [
    { field: 'pt', icon: BorderTopIcon, side: '위' },
    { field: 'pr', icon: BorderRightIcon, side: '오른쪽' },
    { field: 'pb', icon: BorderBottomIcon, side: '아래' },
    { field: 'pl', icon: BorderLeftIcon, side: '왼쪽' },
  ];

  const [brushStyle, setBrushStyle] = React.useState<FrameBorderStyle>('solid');
  const [brushColor, setBrushColor] = React.useState<string | null>(null);
  const [bgColor, setBgColor] = React.useState<string | null>(null);
  const [bgOpacity, setBgOpacity] = React.useState<number>(100);

  React.useEffect(() => {
    if (colorOptions.length > 0 && brushColor === null) {
      setBrushColor(colorOptions[0]!.name);
    }
  }, [colorOptions, brushColor]);

  /** borderStyle, borderColor는 frameStyle에서 동기화한다. brushWidth는 툴바 내부 상태로만 관리한다. */
  React.useEffect(() => {
    if (!frameStyle) return;
    setBrushStyle(frameStyle.borderStyle ?? 'solid');
    setBrushColor(frameStyle.borderColor ?? null);
  }, [frameStyle?.borderStyle, frameStyle?.borderColor]);

  /** 배경 상태는 선택 변경 시에만 frameStyle에서 초기화한다. */
  const prevSelectedRef = React.useRef(selectedLayoutCount);
  React.useEffect(() => {
    if (!frameStyle) return;
    const prevCount = prevSelectedRef.current;
    prevSelectedRef.current = selectedLayoutCount;
    if (prevCount > 0 || selectedLayoutCount === 0) return;
    setBgColor(frameStyle.backgroundColor ?? null);
    setBgOpacity(frameStyle.backgroundOpacity != null ? Math.round(frameStyle.backgroundOpacity * 100) : 100);
  }, [frameStyle, selectedLayoutCount]);

  const injectBorder = React.useCallback(
    (side: 'Top' | 'Right' | 'Bottom' | 'Left'): void => {
      if (disabled) return;
      const widthKey = `border${side}Width` as keyof FrameStyle;
      const partial: PartialFrameStyle = {
        [widthKey]: brushWidth,
        borderStyle: brushStyle,
        borderColor: brushColor ?? colorOptions[0]?.name,
      };
      onFrameStyleChange(partial);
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

  return (
    <>
      <RibbonGroup label="위치">
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <Tabs
                value={positionValue}
                onValueChange={(value): void => {
                  if (value === null) return;
                  onPositionChange(value as FramePosition);
                }}
                className="flex-row gap-0 h-7"
              >
                <TooltipTrigger
                  render={
                    <TabsList className="h-7" aria-label="프레임 position 전환">
                      <TabsTrigger
                        value="static"
                        disabled={selectedLayoutCount === 0}
                        className="px-2 text-xs"
                      >
                        정적
                      </TabsTrigger>
                      <TabsTrigger
                        value="absolute"
                        disabled={selectedLayoutCount === 0}
                        className="px-2 text-xs"
                      >
                        절대
                      </TabsTrigger>
                    </TabsList>
                  }
                />
              </Tabs>
              <TooltipContent>프레임 위치 기준 (정적: 컬럼 그리드 / 절대: mm 좌표)</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <span className="w-4 shrink-0 text-[11px] text-muted-foreground">X</span>
            <UnitInput
              value={dimValue('x')}
              onChange={handleDimChange('x')}
              unit={xUnit}
              step={isStatic ? 1 : 0.1}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={dimDisabled}
              variant="compact"
              showStepButtons2
              className="w-[72px]"
            />
          </RibbonRow>
          <RibbonRow>
            <span className="w-4 shrink-0 text-[11px] text-muted-foreground">Y</span>
            <UnitInput
              value={dimValue('y')}
              onChange={handleDimChange('y')}
              unit={yUnit}
              step={isStatic ? 1 : 0.1}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={dimDisabled}
              variant="compact"
              showStepButtons2
              className="w-[72px]"
            />
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="크기">
        <RibbonStack>
          <RibbonRow>
            <span className="w-4 shrink-0 text-[11px] text-muted-foreground">W</span>
            <UnitInput
              value={dimValue('w')}
              onChange={handleDimChange('w')}
              unit={xUnit}
              step={isStatic ? 1 : 0.1}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={dimDisabled}
              variant="compact"
              showStepButtons2
              className="w-[72px]"
            />
          </RibbonRow>
          <RibbonRow>
            <span className="w-4 shrink-0 text-[11px] text-muted-foreground">H</span>
            <UnitInput
              value={dimValue('h')}
              onChange={handleDimChange('h')}
              unit={yUnit}
              step={isStatic ? 1 : 0.1}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={dimDisabled}
              variant="compact"
              showStepButtons2
              className="w-[72px]"
            />
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="테두리">
        <RibbonGrid cols={3}>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                disabled={disabled}
                className={cn('size-7', disabled && 'opacity-50')}
                aria-label="테두리 - 위쪽 적용"
              onClick={() => injectBorder('Top')}
            >
              <BorderTopIcon className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>위쪽 테두리 적용</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              className={cn('size-7', disabled && 'opacity-50')}
              aria-label="테두리 - 오른쪽 적용"
              onClick={() => injectBorder('Right')}
            >
              <BorderRightIcon className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>오른쪽 테두리 적용</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              className={cn('size-7', disabled && 'opacity-50')}
              aria-label="테두리 - 아래쪽 적용"
              onClick={() => injectBorder('Bottom')}
            >
              <BorderBottomIcon className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>아래쪽 테두리 적용</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              className={cn('size-7', disabled && 'opacity-50')}
              aria-label="테두리 - 왼쪽 적용"
              onClick={() => injectBorder('Left')}
            >
              <BorderLeftIcon className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>왼쪽 테두리 적용</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              className={cn('size-7', disabled && 'opacity-50')}
              aria-label="전체 테두리 적용"
              onClick={injectAll}
            >
              <BorderAllIcon className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>전체 테두리 적용</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              className={cn('size-7', disabled && 'opacity-50')}
              aria-label="테두리 지움"
              onClick={clearAll}
            >
              <BorderNoneIcon className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>테두리 지움</TooltipContent>
      </Tooltip>
        </RibbonGrid>
      <Separator orientation="vertical" />
      <RibbonStack>
        <RibbonRow>
        <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <IconCombo<FrameBorderStyle>
              {...props}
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
          )}
        />
        <TooltipContent>테두리 스타일</TooltipContent>
      </Tooltip>
        </RibbonRow>
        <RibbonRow>
        <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <IconCombo<string>
              {...props}
              value={brushColor}
              onValueChange={(v) => {
                setBrushColor(v);
                onFrameStyleChange({ borderColor: v ?? undefined });
              }}
              options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
              nullable
              nullLabel="없음"
              disabled={disabled}
              className="overflow-hidden"
              renderTrigger={() => (
                <span
                  className="inline-block size-5 border border-border"
                  style={{ backgroundColor: getColorHex(colorOptions, brushColor) }}
                />
              )}
              renderNullTrigger={() => (
                <span
                  className="inline-block size-5 border border-border border-dashed"
                />
              )}
              renderOption={(opt) => {
                const co = colorOptions.find((c) => c.name === opt.value);
                return (
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block size-5 border border-border"
                      style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }}
                    />
                    <span className="text-xs">{opt.label}</span>
                  </span>
                );
              }}
              columns={1}
            />
          )}
        />
        <TooltipContent>테두리 색상</TooltipContent>
      </Tooltip>
        </RibbonRow>
        <RibbonRow>
        <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <UnitInput
              {...props}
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
          )}
        />
        <TooltipContent>테두리 굵기</TooltipContent>
      </Tooltip>
        </RibbonRow>
      </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="배경">
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <IconCombo<string>
              {...props}
              value={bgColor}
              onValueChange={(v) => {
                setBgColor(v);
                onFrameStyleChange({ backgroundColor: v ?? undefined, backgroundOpacity: v != null ? bgOpacity / 100 : undefined });
              }}
              options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
              nullable
              nullLabel="없음"
              disabled={disabled}
              className="overflow-hidden"
              renderTrigger={() => (
                <span
                  className="inline-block size-5 border border-border"
                  style={{ backgroundColor: getColorHex(colorOptions, bgColor) }}
                />
              )}
              renderNullTrigger={() => (
                <span
                  className="inline-block size-5 border border-border border-dashed"
                />
              )}
              renderOption={(opt) => {
                const co = colorOptions.find((c) => c.name === opt.value);
                return (
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block size-5 border border-border"
                      style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }}
                    />
                    <span className="text-xs">{opt.label}</span>
                  </span>
                );
              }}
              columns={1}
            />
          )}
        />
        <TooltipContent>배경 색상</TooltipContent>
      </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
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
          )}
        />
        <TooltipContent>배경 투명도</TooltipContent>
      </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="여백">
        <RibbonGrid cols={2}>
          {PADDING_FIELDS.map(({ field, icon: Icon, side }) => (
            <div key={field} className="flex h-7 items-center gap-0.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={dimDisabled}
                className={cn('size-7 shrink-0', dimDisabled && 'opacity-50')}
                aria-label={`${side} 여백 적용`}
                onClick={() => onPaddingChange?.(field, paddingValue(field) === 0 ? 2 : 0)}
              >
                <Icon className="size-4" />
              </Button>
              <UnitInput
                value={paddingValue(field)}
                onChange={handlePaddingChange(field)}
                unit="mm"
                step={0.5}
                maxDecimalDigits={1}
                min={0}
                disabled={dimDisabled}
                variant="compact"
                showStepButtons2
                className="w-[64px]"
              />
            </div>
          ))}
        </RibbonGrid>
      </RibbonGroup>
      <RibbonGroup label="정렬">
        <RibbonGrid cols={2}>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onZIndexOrderChange('bring-to-front')}
                disabled={selectedLayoutCount === 0}
                className={cn('size-7', selectedLayoutCount === 0 && 'opacity-50')}
                aria-label="맨 앞으로"
              >
                <BringToFront className="size-4" />
              </Button>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>맨 앞으로</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>Shift</Kbd>
                <Kbd>]</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onZIndexOrderChange('send-to-back')}
                disabled={selectedLayoutCount === 0}
                className={cn('size-7', selectedLayoutCount === 0 && 'opacity-50')}
                aria-label="맨 뒤로"
              >
                <SendToBack size={4} />
              </Button>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>맨 뒤로</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>Shift</Kbd>
                <Kbd>[</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onZIndexOrderChange('bring-forward')}
                disabled={selectedLayoutCount === 0}
                className={cn('size-7', selectedLayoutCount === 0 && 'opacity-50')}
                aria-label="앞으로"
              >
                <BringForward />
              </Button>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>앞으로</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>]</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onZIndexOrderChange('send-backward')}
                disabled={selectedLayoutCount === 0}
                className={cn('size-7', selectedLayoutCount === 0 && 'opacity-50')}
                aria-label="뒤로"
              >
                <SendBackward size={4} />
              </Button>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>뒤로</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>[</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
        </RibbonGrid>
      </RibbonGroup>
      <RibbonGroup label="조작">
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={onFlipLayoutClick}
              className="size-7"
              aria-label="좌우 반전"
            >
              <FlipHorizontal className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>좌우 반전 (선택된 요소가 없으면 전체 반전)</TooltipContent>
      </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={onDeleteClick}
              disabled={selectedLayoutCount === 0}
              className={cn('size-7 text-destructive hover:text-destructive', selectedLayoutCount === 0 && 'opacity-50')}
              aria-label="요소 삭제"
            >
              <Trash2 className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>
          요소 삭제
          <KbdGroup>
            <Kbd>Del</Kbd>
          </KbdGroup>
        </TooltipContent>
      </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
    </>
  );
};

export const FrameToolbarGroup = React.memo(FrameToolbarGroupImpl);