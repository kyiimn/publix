import * as React from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Kbd,
  KbdGroup,
  cmykToHex,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  RibbonGroup,
  RibbonStack,
  RibbonRow,
  RibbonGrid,
  RibbonButton,
  RibbonLargeButton,
  RibbonLabelButton,
  RibbonUnitInput,
  RibbonOpacityInput,
  RibbonComboBox,
} from '@publix/ui';
import { Trash2, FlipHorizontal, Droplet, Droplets, Pin, PinOff, X, ArrowUpToLineIcon, ArrowRightToLineIcon, ArrowDownToLineIcon, ArrowLeftToLineIcon, Group as GroupIcon, Ungroup, PenLine, Minus, SquareRoundCorner, Circle, Square } from 'lucide-react';
import type { FramePosition, FrameBorderStyle } from 'layout-element/react';
import {
  BringForward,
  BringToFront,
  SendBackward,
  SendToBack,
  AngleIcon,
  BorderTopIcon,
  BorderRightIcon,
  BorderBottomIcon,
  BorderLeftIcon,
  BorderAllIcon,
  BorderNoneIcon,
  BorderStyleSolidIcon,
  BorderStyleDottedIcon,
  BorderStyleDashedIcon,
} from '../../icons';
import type { ZIndexOrder } from 'layout-element';
import { type RibbonColorOption, getColorHex } from './shared';
import { RibbonColorMenuItems } from './ribbon-color-menu-items';
import { AlignRibbonGroup } from './align-ribbon-group';
import { LineRibbonControls } from './line-ribbon-controls';
import { type PartialFrameStyle, type FrameStyle, toBulkRadius } from '../frame';
import type { FrameDimensions } from '../util/layout-editor-utils';
import type { UseAlignActionsResult } from '../../hooks/use-align-actions';

const SHAPE_CONTROL_WIDTH_CLASS = 'w-[72px]';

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

type FrameRibbonGroupProps = {
  positionValue: FramePosition | null;
  onPositionChange: (position: FramePosition) => void;
  selectedLayoutCount: number;
  onDeleteClick: () => void;
  onZIndexOrderChange: (order: ZIndexOrder) => void;
  lockupSelected: boolean;
  lockupMemberSelected: boolean;
  canCreateLockup: boolean;
  onCreateLockup: () => void;
  onDisbandLockup: () => void;
  onFlipLayoutClick: () => void;
  onFrameStyleChange: (partial: PartialFrameStyle) => void;
  frameStyle: PartialFrameStyle | undefined;
  /** 공유 색상 옵션 (EditorRibbon에서 로드). 그룹 언마운트 시에도 유지된다. */
  colorOptions: RibbonColorOption[];
  /** 프레임 테두리 브러시 굵기 — 셀/프레임 선택과 동기화하지 않는 로컬 값. EditorRibbon에서 유지한다. */
  brushWidth: number;
  onBrushWidthChange: (width: number) => void;
  frameDimensions?: FrameDimensions;
  onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  onPaddingChange?: (field: 'pt' | 'pr' | 'pb' | 'pl', value: number) => void;
  /** 정렬·분배 액션 파사드 (useAlignActions). 미지정 시 객체정렬 그룹 미렌더. */
  alignActions?: UseAlignActionsResult;
};

const FrameRibbonGroupImpl = ({
  positionValue,
  onPositionChange,
  selectedLayoutCount,
  onDeleteClick,
  onZIndexOrderChange,
  lockupSelected,
  lockupMemberSelected,
  canCreateLockup,
  onCreateLockup,
  onDisbandLockup,
  onFlipLayoutClick,
  onFrameStyleChange,
  frameStyle,
  colorOptions,
  brushWidth,
  onBrushWidthChange,
  frameDimensions,
  onFrameDimensionChange,
  onPaddingChange,
  alignActions,
}: FrameRibbonGroupProps): React.ReactElement => {
  const disabled = selectedLayoutCount === 0 || lockupMemberSelected;
  const zOrderDisabled = selectedLayoutCount === 0 || (lockupMemberSelected && !lockupSelected);

  const isStatic = frameDimensions && !frameDimensions.mixedPosition && frameDimensions.position === 'static';
  const xUnit = isStatic ? '단' : 'mm';
  const yUnit = isStatic ? '라인' : 'mm';
  const dimDisabled = !frameDimensions || frameDimensions.mixedPosition || lockupMemberSelected;
  const dimValue = (field: 'x' | 'y' | 'w' | 'h'): number | null =>
    frameDimensions && !frameDimensions.mixedPosition ? (frameDimensions[field] ?? null) : null;
  const handleDimChange = (field: 'x' | 'y' | 'w' | 'h') => (v: number | null): void => {
    if (v === null) return;
    onFrameDimensionChange?.(field, v);
  };
  type PaddingField = 'pt' | 'pr' | 'pb' | 'pl';
  const paddingValue = (field: PaddingField): number | null =>
    frameDimensions && !frameDimensions.mixedPosition ? (frameDimensions[field] ?? null) : null;
  const handlePaddingChange = (field: PaddingField) => (v: number | null): void => {
    if (v === null) return;
    onPaddingChange?.(field, v);
  };
  const PADDING_FIELDS: ReadonlyArray<{
    field: PaddingField;
    icon: React.FC<React.SVGProps<SVGSVGElement>>;
    side: string;
  }> = [
      { field: 'pt', icon: ArrowUpToLineIcon, side: '위' },
      { field: 'pr', icon: ArrowRightToLineIcon, side: '오른쪽' },
      { field: 'pb', icon: ArrowDownToLineIcon, side: '아래' },
      { field: 'pl', icon: ArrowLeftToLineIcon, side: '왼쪽' },
    ];

  const [brushStyle, setBrushStyle] = React.useState<FrameBorderStyle>('solid');
  const [brushColor, setBrushColor] = React.useState<string | null>(null);
  const [bgColor, setBgColor] = React.useState<string | null>(null);
  const [bgOpacity, setBgOpacity] = React.useState<number>(100);
  const [frameOpacity, setFrameOpacity] = React.useState<number>(100);

  React.useEffect(() => {
    if (colorOptions.length > 0 && brushColor === null) {
      setBrushColor(colorOptions[0]!.name);
    }
  }, [colorOptions, brushColor]);

  /** borderStyle, borderColor는 frameStyle에서 동기화한다. brushWidth는 리본 내부 상태로만 관리한다. */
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
    setFrameOpacity(frameStyle.opacity != null ? Math.round(frameStyle.opacity * 100) : 100);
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
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={positionValue === 'absolute' ? <PinOff className="size-6" /> : <Pin className="size-6" />}
                label={positionValue === 'absolute' ? '절대' : '정적'}
                active={positionValue === 'absolute'}
                onClick={() => onPositionChange(positionValue === 'absolute' ? 'static' : 'absolute')}
                disabled={selectedLayoutCount === 0}
              />
            )}
          />
          <TooltipContent>프레임 위치 기준 (정적: 컬럼 그리드 / 절대: mm 좌표)</TooltipContent>
        </Tooltip>
        <RibbonStack>
          <RibbonRow>
            <span className="mr-0.5 w-4 shrink-0 text-right text-[11px] text-muted-foreground">X</span>
            <RibbonUnitInput
              value={dimValue('x')}
              onValueChange={handleDimChange('x')}
              unit={xUnit}
              step={isStatic ? 1 : 0.1}
              min={0}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={dimDisabled}
              className="w-[72px]"
              aria-label="X 위치"
            />
          </RibbonRow>
          <RibbonRow>
            <span className="mr-0.5 w-4 shrink-0 text-right text-[11px] text-muted-foreground">Y</span>
            <RibbonUnitInput
              value={dimValue('y')}
              onValueChange={handleDimChange('y')}
              unit={yUnit}
              step={isStatic ? 1 : 0.1}
              min={0}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={dimDisabled}
              className="w-[72px]"
              aria-label="Y 위치"
            />
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="크기">
        <RibbonStack>
          <RibbonRow>
            <span className="mr-0.5 w-4 shrink-0 text-right text-[11px] text-muted-foreground">W</span>
            <RibbonUnitInput
              value={dimValue('w')}
              onValueChange={handleDimChange('w')}
              unit={xUnit}
              step={isStatic ? 1 : 0.1}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={dimDisabled}
              className="w-[72px]"
            />
          </RibbonRow>
          {frameStyle?.shape !== 'line' && (
            <RibbonRow>
              <span className="mr-0.5 w-4 shrink-0 text-right text-[11px] text-muted-foreground">H</span>
              <RibbonUnitInput
                value={dimValue('h')}
                onValueChange={handleDimChange('h')}
                unit={yUnit}
                step={isStatic ? 1 : 0.1}
                maxDecimalDigits={isStatic ? 0 : 2}
                disabled={dimDisabled}
                className="w-[72px]"
              />
            </RibbonRow>
          )}
        </RibbonStack>
      </RibbonGroup>
      {frameStyle?.shape === 'line' ? (
        <LineRibbonControls
          frameStyle={frameStyle}
          onFrameStyleChange={onFrameStyleChange}
          colorOptions={colorOptions}
          disabled={disabled}
        />
      ) : (
      <>
      <RibbonGroup label="테두리">
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<BorderAllIcon className="size-6" />}
                label="그리기"
                chevron
                disabled={disabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <DropdownMenuItem onClick={injectAll}>
              <BorderAllIcon className="size-4" />
              <span>전체</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => injectBorder('Top')}>
              <BorderTopIcon className="size-4" />
              <span>위쪽</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => injectBorder('Right')}>
              <BorderRightIcon className="size-4" />
              <span>오른쪽</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => injectBorder('Bottom')}>
              <BorderBottomIcon className="size-4" />
              <span>아래쪽</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => injectBorder('Left')}>
              <BorderLeftIcon className="size-4" />
              <span>왼쪽</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={clearAll}>
              <BorderNoneIcon className="size-4" />
              <span>지움</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={
                  brushColor === null ? (
                    <span className="inline-flex size-6 items-center justify-center text-muted-foreground"><X className="size-4" /></span>
                  ) : (
                    <span
                      className="inline-block size-6 border border-border"
                      style={{ backgroundColor: getColorHex(colorOptions, brushColor) }}
                    />
                  )
                }
                label="색상"
                chevron
                disabled={disabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <RibbonColorMenuItems
              colorOptions={colorOptions}
              onClearColor={() => {
                setBrushColor(null);
                onFrameStyleChange({ borderColor: undefined });
              }}
              onSelectColor={(name) => {
                setBrushColor(name);
                onFrameStyleChange({ borderColor: name });
              }}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <PenLine className="size-4 shrink-0 text-muted-foreground" />
                    <RibbonComboBox<FrameBorderStyle>
                      value={brushStyle}
                      onValueChange={(v) => {
                        if (v !== null) {
                          setBrushStyle(v);
                          onFrameStyleChange({ borderStyle: v });
                        }
                      }}
                      options={BOX_BORDER_STYLE_OPTIONS}
                      disabled={disabled}
                      className="h-[22px] w-20 justify-start px-1.5"
                      renderTrigger={(opt) => {
                        const Icon = STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
                        return (
                          <span className="flex items-center gap-1">
                            <Icon width={16} height={16} />
                            <span className="text-xs">{opt.label}</span>
                          </span>
                        );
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
                  </div>
                )}
              />
              <TooltipContent>테두리 스타일</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <Minus className="size-4 shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      disabled={disabled}
                      value={brushWidth}
                      onValueChange={(v) => onBrushWidthChange(v === null ? 0 : Math.max(0, v))}
                      unit="mm"
                      step={0.1}
                      min={0}
                      className="w-20"
                    />
                  </div>
                )}
              />
              <TooltipContent>테두리 굵기</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <SquareRoundCorner className="size-4 shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      disabled={disabled}
                      value={frameStyle?.borderRadius === undefined ? 0 : toBulkRadius(frameStyle.borderRadius)}
                      onValueChange={(v) =>
                        onFrameStyleChange({ borderRadius: v === null ? 0 : Math.max(0, v) })
                      }
                      unit="mm"
                      step={0.5}
                      min={0}
                      aria-label="모서리 둥글기"
                      className="w-20"
                    />
                  </div>
                )}
              />
              <TooltipContent>모서리 둥글기</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="배경">
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={
                  bgColor === null ? (
                    <span className="inline-flex size-6 items-center justify-center text-muted-foreground"><X className="size-4" /></span>
                  ) : (
                    <span
                      className="inline-block size-6 border border-border"
                      style={{ backgroundColor: getColorHex(colorOptions, bgColor) }}
                    />
                  )
                }
                label="색상"
                chevron
                disabled={disabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <RibbonColorMenuItems
              colorOptions={colorOptions}
              onClearColor={() => {
                setBgColor(null);
                onFrameStyleChange({ backgroundColor: undefined, backgroundOpacity: undefined });
              }}
              onSelectColor={(name) => {
                setBgColor(name);
                onFrameStyleChange({ backgroundColor: name, backgroundOpacity: bgOpacity / 100 });
              }}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <Droplets className="size-3.5 shrink-0 text-muted-foreground" />
                    <RibbonOpacityInput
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
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <Droplet className="size-3.5 shrink-0 text-muted-foreground" />
                    <RibbonOpacityInput
                      value={frameOpacity}
                      onValueChange={(v) => {
                        setFrameOpacity(v);
                        onFrameStyleChange({ opacity: v / 100 });
                      }}
                      disabled={disabled}
                    />
                  </div>
                )}
              />
              <TooltipContent>전체 투명도</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      </>
      )}
      <RibbonGroup label="모양">
        <RibbonStack>
          <RibbonRow>
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={disabled}
                render={(props) => {
                  const isEllipse = (frameStyle?.shape ?? 'rect') === 'ellipse';
                  return (
                    <RibbonLabelButton
                      {...props}
                      icon={isEllipse ? <Circle className="size-4" /> : <Square className="size-4" />}
                      label={isEllipse ? '타원' : '사각형'}
                      chevron
                      disabled={disabled}
                      aria-label="모양 선택"
                      className={`${SHAPE_CONTROL_WIDTH_CLASS} justify-center gap-0.5 px-1`}
                    />
                  );
                }}
              />
              <DropdownMenuContent align="start" side="bottom">
                <DropdownMenuRadioGroup
                  value={(frameStyle?.shape ?? 'rect') === 'ellipse' ? 'ellipse' : 'rect'}
                  onValueChange={(value: unknown): void => {
                    if (value === 'rect' || value === 'ellipse') {
                      onFrameStyleChange({ shape: value });
                    }
                  }}
                >
                  <DropdownMenuRadioItem value="rect">
                    <Square className="size-4" />
                    <span>사각형</span>
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="ellipse">
                    <Circle className="size-4" />
                    <span>타원</span>
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </RibbonRow>
          <RibbonRow>
            <div className={`flex ${SHAPE_CONTROL_WIDTH_CLASS} items-center gap-0.5`}>
              <AngleIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <RibbonUnitInput
                value={frameStyle?.rotation ?? null}
                onValueChange={(v) => {
                  if (v !== null) onFrameStyleChange({ rotation: v });
                }}
                min={-360}
                max={360}
                step={1}
                unit="°"
                disabled={disabled}
                className="w-14"
                aria-label="프레임 회전 각도"
              />
            </div>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="여백">
        <RibbonGrid cols={2}>
          {PADDING_FIELDS.map(({ field, icon: Icon, side }) => (
            <div key={field} className="flex h-[22px] items-center gap-0.5">
              <RibbonButton
                disabled={dimDisabled}
                aria-label={`${side} 여백 적용`}
                onClick={() => onPaddingChange?.(field, paddingValue(field) === 0 ? 2 : 0)}
              >
                <Icon className="size-4" />
              </RibbonButton>
              <RibbonUnitInput
                value={paddingValue(field)}
                onValueChange={handlePaddingChange(field)}
                unit="mm"
                step={0.5}
                maxDecimalDigits={1}
                min={0}
                disabled={dimDisabled}
                className="w-[64px]"
              />
            </div>
          ))}
        </RibbonGrid>
      </RibbonGroup>
      {alignActions && (
        <AlignRibbonGroup
          capability={alignActions.capability}
          reference={alignActions.reference}
          onReferenceChange={alignActions.setReference}
          spacingEnabled={alignActions.spacingEnabled}
          onSpacingEnabledChange={alignActions.setSpacingEnabled}
          spacingMm={alignActions.spacingMm}
          onSpacingMmChange={alignActions.setSpacingMm}
          onAlign={alignActions.align}
          onDistribute={alignActions.distribute}
        />
      )}
      <RibbonGroup label="조작">
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={zOrderDisabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<BringToFront className="size-6" />}
                label="순서"
                chevron
                disabled={zOrderDisabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <DropdownMenuItem onClick={() => onZIndexOrderChange('bring-to-front')}>
              <BringToFront className="size-4" />
              <span>맨 앞으로</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onZIndexOrderChange('bring-forward')}>
              <BringForward className="size-4" />
              <span>앞으로</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onZIndexOrderChange('send-backward')}>
              <SendBackward className="size-4" />
              <span>뒤로</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onZIndexOrderChange('send-to-back')}>
              <SendToBack className="size-4" />
              <span>맨 뒤로</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={lockupSelected ? <GroupIcon className="size-6" /> : <Ungroup className="size-6" />}
                label="묶음"
                active={lockupSelected}
                onClick={lockupSelected ? onDisbandLockup : onCreateLockup}
                disabled={lockupSelected ? false : !canCreateLockup}
              />
            )}
          />
          <TooltipContent>
            {lockupSelected ? '묶음 풀기' : '묶음 만들기'}
            <KbdGroup>
              <Kbd>Ctrl</Kbd>
              {lockupSelected ? (
                <>
                  <Kbd>Shift</Kbd>
                  <Kbd>G</Kbd>
                </>
              ) : (
                <Kbd>G</Kbd>
              )}
            </KbdGroup>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<FlipHorizontal className="size-6" />}
                label="좌우 반전"
                onClick={onFlipLayoutClick}
              />
            )}
          />
          <TooltipContent>좌우 반전 (선택된 요소가 없으면 전체 반전)</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Trash2 className="size-6" />}
                label="삭제"
                onClick={onDeleteClick}
                disabled={selectedLayoutCount === 0}
                destructive
              />
            )}
          />
          <TooltipContent>
            요소 삭제
            <KbdGroup>
              <Kbd>Del</Kbd>
            </KbdGroup>
          </TooltipContent>
        </Tooltip>
      </RibbonGroup>
    </>
  );
};

export const FrameRibbonGroup = React.memo(FrameRibbonGroupImpl);