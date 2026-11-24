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
  RibbonGroup,
  RibbonStack,
  RibbonRow,
  RibbonGrid,
  RibbonButton,
  RibbonLargeButton,
  RibbonUnitInput,
  RibbonOpacityInput,
  RibbonSliderInput,
  RibbonComboBox,
} from '@publix/ui';
import { Trash2, FlipHorizontal, Droplets, Layers, Pin, X, ArrowUpToLineIcon, ArrowRightToLineIcon, ArrowDownToLineIcon, ArrowLeftToLineIcon, Group as GroupIcon, Ungroup, LockOpen, FileText, Image as ImageIcon } from 'lucide-react';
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
import { type PartialFrameStyle, type FrameStyle } from '../dialog';
import type { FrameDimensions } from '../util/layout-editor-utils';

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
  isMasterEditing?: boolean;
  selectedFrameContentType?: 'frame' | 'image' | 'text-frame' | 'table' | null | undefined;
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
  isMasterEditing = false,
  selectedFrameContentType,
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
                icon={<Pin className="size-6" />}
                label="절대"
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
        </RibbonStack>
      </RibbonGroup>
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
            <DropdownMenuItem
              onClick={() => {
                setBrushColor(null);
                onFrameStyleChange({ borderColor: undefined });
              }}
            >
              <span className="inline-block size-4 border border-dashed border-border" />
              <span>없음</span>
            </DropdownMenuItem>
            {colorOptions.map((c) => (
              <DropdownMenuItem
                key={c.name}
                onClick={() => {
                  setBrushColor(c.name);
                  onFrameStyleChange({ borderColor: c.name });
                }}
              >
                <span
                  className="inline-block size-4 border border-border"
                  style={{ backgroundColor: cmykToHex(c.cyan, c.magenta, c.yellow, c.black) }}
                />
                <span>{c.name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonComboBox<FrameBorderStyle>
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
                )}
              />
              <TooltipContent>테두리 스타일</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonUnitInput
                    {...props}
                    disabled={disabled}
                    value={brushWidth}
                    onValueChange={(v) => onBrushWidthChange(v === null ? 0 : Math.max(0, v))}
                    unit="mm"
                    step={0.1}
                    min={0}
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
            <DropdownMenuItem
              onClick={() => {
                setBgColor(null);
                onFrameStyleChange({ backgroundColor: undefined, backgroundOpacity: undefined });
              }}
            >
              <span className="inline-block size-4 border border-dashed border-border" />
              <span>없음</span>
            </DropdownMenuItem>
            {colorOptions.map((c) => (
              <DropdownMenuItem
                key={c.name}
                onClick={() => {
                  setBgColor(c.name);
                  onFrameStyleChange({ backgroundColor: c.name, backgroundOpacity: bgOpacity / 100 });
                }}
              >
                <span
                  className="inline-block size-4 border border-border"
                  style={{ backgroundColor: cmykToHex(c.cyan, c.magenta, c.yellow, c.black) }}
                />
                <span>{c.name}</span>
              </DropdownMenuItem>
            ))}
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
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="회전">
        <RibbonStack>
          <RibbonRow>
            <div className="flex items-center gap-0.5">
              <AngleIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <RibbonSliderInput
                value={frameStyle?.rotation ?? null}
                onValueChange={(v) => onFrameStyleChange({ rotation: v })}
                min={0}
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
      <RibbonGroup label="조작">
        {isMasterEditing && (
          <>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonLargeButton
                    {...props}
                    icon={<Layers className="size-6" />}
                    label="전면"
                    active={frameStyle?.masterLayer === 'overlay'}
                    onClick={() =>
                      onFrameStyleChange({
                        masterLayer: frameStyle?.masterLayer === 'overlay' ? 'underlay' : 'overlay',
                      })
                    }
                    disabled={disabled}
                  />
                )}
              />
              <TooltipContent>마스터 레이어 전환 (전면: 일반 프레임 위 / 바탕: 일반 프레임 뒤)</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonLargeButton
                    {...props}
                    icon={<LockOpen className="size-6" />}
                    label="해제허용"
                    active={frameStyle?.allowMasterOverride !== false}
                    onClick={() =>
                      onFrameStyleChange({
                        allowMasterOverride: frameStyle?.allowMasterOverride === false ? true : false,
                      })
                    }
                    disabled={disabled || frameStyle?.primaryFlow !== undefined}
                  />
                )}
              />
              <TooltipContent>
                {frameStyle?.primaryFlow !== undefined
                  ? '기본 흐름(Primary) 지정 프레임은 항상 잠금 해제 허용됩니다'
                  : '일반 페이지에서 마스터 항목 잠금 해제(Override) 허용 여부'}
              </TooltipContent>
            </Tooltip>
            {selectedFrameContentType === 'text-frame' && (
              <Tooltip>
                <TooltipTrigger
                  render={(props) => (
                    <RibbonLargeButton
                      {...props}
                      icon={<FileText className="size-6" />}
                      label="기본 텍스트"
                      active={frameStyle?.primaryFlow === 'text'}
                      onClick={() =>
                        onFrameStyleChange({
                          primaryFlow: frameStyle?.primaryFlow === 'text' ? undefined : 'text',
                        })
                      }
                      disabled={disabled}
                    />
                  )}
                />
                <TooltipContent>기본 텍스트 프레임(Primary Text Frame)으로 지정/해제</TooltipContent>
              </Tooltip>
            )}
            {selectedFrameContentType === 'image' && (
              <Tooltip>
                <TooltipTrigger
                  render={(props) => (
                    <RibbonLargeButton
                      {...props}
                      icon={<ImageIcon className="size-6" />}
                      label="기본 이미지"
                      active={frameStyle?.primaryFlow === 'image'}
                      onClick={() =>
                        onFrameStyleChange({
                          primaryFlow: frameStyle?.primaryFlow === 'image' ? undefined : 'image',
                        })
                      }
                      disabled={disabled}
                    />
                  )}
                />
                <TooltipContent>기본 이미지 프레임(Primary Image Frame)으로 지정/해제</TooltipContent>
              </Tooltip>
            )}
          </>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={zOrderDisabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<BringToFront className="size-6" />}
                label="정렬"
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
                icon={<GroupIcon className="size-6" />}
                label="묶음"
                onClick={onCreateLockup}
                disabled={!canCreateLockup}
              />
            )}
          />
          <TooltipContent>
            묶음 만들기
            <KbdGroup>
              <Kbd>Ctrl</Kbd>
              <Kbd>G</Kbd>
            </KbdGroup>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Ungroup className="size-6" />}
                label="묶음 풀기"
                onClick={onDisbandLockup}
                disabled={!lockupSelected}
              />
            )}
          />
          <TooltipContent>
            묶음 풀기
            <KbdGroup>
              <Kbd>Ctrl</Kbd>
              <Kbd>Shift</Kbd>
              <Kbd>G</Kbd>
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