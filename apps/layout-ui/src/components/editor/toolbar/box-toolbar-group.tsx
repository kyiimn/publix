import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Separator } from '@/components/ui/separator';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { IconCombo } from '@/components/ui/icon-combo';
import { OpacityInput } from '@/components/ui/opacity-input';
import { UnitInput } from '@/components/ui/unit-input';
import { Trash2, FlipHorizontal, Droplets } from 'lucide-react';
import { fetchApi } from '@/lib/api';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import type { ColorInfoListResponse } from '@paper-gen/dto';
import type { BoxPosition, BoxBorderStyle } from 'layout-element/react';
import { BringForward, BringToFront, SendBackward, SendToBack } from '../icons';
import {
  BorderTopIcon,
  BorderRightIcon,
  BorderBottomIcon,
  BorderLeftIcon,
  BorderAllIcon,
  BorderNoneIcon,
  BorderStyleSolidIcon,
  BorderStyleDottedIcon,
  BorderStyleDashedIcon,
} from '@/components/editor/icons';
import type { ZIndexOrder } from '../editor-toolbar';
import { type PartialBoxStyle, type BoxStyle } from '@/components/editor/popover/box-style-popover';

const NULL_VALUE = '__null__';

const BOX_BORDER_STYLE_OPTIONS: ReadonlyArray<{ value: BoxBorderStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
];

const STYLE_ICON_MAP: Record<BoxBorderStyle, React.FC<React.SVGProps<SVGSVGElement>>> = {
  solid: BorderStyleSolidIcon,
  dotted: BorderStyleDottedIcon,
  dashed: BorderStyleDashedIcon,
};

type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

type BoxToolbarGroupProps = {
  positionValue: BoxPosition | null;
  onPositionChange: (position: BoxPosition) => void;
  selectedLayoutCount: number;
  onDeleteClick: () => void;
  onZIndexOrderChange: (order: ZIndexOrder) => void;
  onFlipLayoutClick: () => void;
  onBoxStyleChange: (partial: PartialBoxStyle) => void;
  boxStyle: PartialBoxStyle | undefined;
};

const BoxToolbarGroupImpl = ({
  positionValue,
  onPositionChange,
  selectedLayoutCount,
  onDeleteClick,
  onZIndexOrderChange,
  onFlipLayoutClick,
  onBoxStyleChange,
  boxStyle,
}: BoxToolbarGroupProps): React.ReactElement => {
  const disabled = selectedLayoutCount === 0;

  const [brushStyle, setBrushStyle] = React.useState<BoxBorderStyle>('solid');
  const [brushWidth, setBrushWidth] = React.useState<number>(0.5);
  const [brushColor, setBrushColor] = React.useState<string | null>(null);
  const [bgColor, setBgColor] = React.useState<string | null>(null);
  const [bgOpacity, setBgOpacity] = React.useState<number>(100);

  React.useEffect(() => {
    if (!boxStyle) return;
    setBrushStyle(boxStyle.borderStyle ?? 'solid');
    setBrushWidth(boxStyle.borderTopWidth ?? 0.5);
    setBrushColor(boxStyle.borderColor ?? null);
    setBgColor(boxStyle.backgroundColor ?? null);
    setBgOpacity(boxStyle.backgroundOpacity != null ? Math.round(boxStyle.backgroundOpacity * 100) : 100);
  }, [boxStyle?.borderStyle, boxStyle?.borderTopWidth, boxStyle?.borderColor, boxStyle?.backgroundColor, boxStyle?.backgroundOpacity]);

  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);

  React.useEffect(() => {
    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (data) {
          setColorOptions(
            data.items.map((c) => ({
              name: c.name,
              cyan: c.cyan,
              magenta: c.magenta,
              yellow: c.yellow,
              black: c.black,
            })),
          );
        }
      })
      .catch(() => { });
  }, []);

  const injectBorder = React.useCallback(
    (side: 'Top' | 'Right' | 'Bottom' | 'Left'): void => {
      if (disabled) return;
      const widthKey = `border${side}Width` as keyof BoxStyle;
      const partial: PartialBoxStyle = {
        [widthKey]: brushWidth,
        borderStyle: brushStyle,
        borderColor: brushColor ?? undefined,
      };
      onBoxStyleChange(partial);
    },
    [disabled, brushStyle, brushWidth, brushColor, onBoxStyleChange],
  );

  const injectAll = React.useCallback((): void => {
    if (disabled) return;
    onBoxStyleChange({
      borderTopWidth: brushWidth,
      borderRightWidth: brushWidth,
      borderBottomWidth: brushWidth,
      borderLeftWidth: brushWidth,
      borderStyle: brushStyle,
      borderColor: brushColor ?? undefined,
    });
  }, [disabled, brushStyle, brushWidth, brushColor, onBoxStyleChange]);

  const clearAll = React.useCallback((): void => {
    if (disabled) return;
    onBoxStyleChange({
      borderTopWidth: undefined,
      borderRightWidth: undefined,
      borderBottomWidth: undefined,
      borderLeftWidth: undefined,
      borderStyle: undefined,
      borderColor: undefined,
    });
  }, [disabled, onBoxStyleChange]);

  return (
    <div className="flex flex-nowrap items-center gap-1.5" role="group" aria-label="박스">
      <label className="text-sm pl-1">박스</label>
      <Tooltip>
        <Tabs
          value={positionValue}
          onValueChange={(value): void => {
            if (value === null) return;
            onPositionChange(value as BoxPosition);
          }}
          className="flex-row gap-0 h-7"
        >
          <TooltipTrigger
            render={
              <TabsList className="h-7" aria-label="박스 position 전환">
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
        <TooltipContent>박스 위치 기준 (정적: 컬럼 그리드 / 절대: mm 좌표)</TooltipContent>
      </Tooltip>
      <Separator orientation="vertical" />
      <label className="text-sm pl-1">테두리</label>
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
      <Separator orientation="vertical" />
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <IconCombo<BoxBorderStyle>
              {...props}
              value={brushStyle}
              onValueChange={(v) => {
                if (v !== null) {
                  setBrushStyle(v);
                  onBoxStyleChange({ borderStyle: v });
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
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <IconCombo<string>
              {...props}
              value={brushColor}
              onValueChange={(v) => {
                setBrushColor(v);
                onBoxStyleChange({ borderColor: v ?? undefined });
              }}
              options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
              nullable
              nullLabel="없음"
              disabled={disabled}
              className="overflow-hidden"
              renderTrigger={() => (
                <span
                  className="inline-block size-5 rounded-sm border border-border"
                  style={{ backgroundColor: getColorHex(colorOptions, brushColor) }}
                />
              )}
              renderNullTrigger={() => (
                <span
                  className="inline-block size-5 rounded-sm border border-border border-dashed"
                />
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
          )}
        />
        <TooltipContent>테두리 색상</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <UnitInput
              {...props}
              disabled={disabled}
              value={brushWidth}
              onChange={(e) => {
                const v = Number(e.target.value);
                setBrushWidth(isNaN(v) ? 0 : Math.max(0, v));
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
      <Separator orientation="vertical" />
      <label className="text-sm pl-1">배경</label>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <IconCombo<string>
              {...props}
              value={bgColor}
              onValueChange={(v) => {
                setBgColor(v);
                onBoxStyleChange({ backgroundColor: v ?? undefined, backgroundOpacity: v != null ? bgOpacity / 100 : undefined });
              }}
              options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
              nullable
              nullLabel="없음"
              disabled={disabled}
              className="overflow-hidden"
              renderTrigger={() => (
                <span
                  className="inline-block size-5 rounded-sm border border-border"
                  style={{ backgroundColor: getColorHex(colorOptions, bgColor) }}
                />
              )}
              renderNullTrigger={() => (
                <span
                  className="inline-block size-5 rounded-sm border border-border border-dashed"
                />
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
          )}
        />
        <TooltipContent>배경 색상</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
              <Droplets className="size-3.5 shrink-0 text-muted-foreground" />
              <OpacityInput
                value={bgOpacity}
                onValueChange={(v) => {
                  setBgOpacity(v);
                  onBoxStyleChange({ backgroundColor: bgColor ?? undefined, backgroundOpacity: bgColor != null ? v / 100 : undefined });
                }}
                disabled={disabled || bgColor === null}
              />
            </div>
          )}
        />
        <TooltipContent>배경 투명도</TooltipContent>
      </Tooltip>
      <Separator orientation="vertical" />
      <div className="flex items-center" role="group" aria-label="z-index 순서 변경">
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
      </div>
      <Separator orientation="vertical" />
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
      <Separator orientation="vertical" />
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
    </div>
  );
};

function getColorHex(options: ColorOption[], name: string | null): string {
  if (!name) return 'transparent';
  const found = options.find((o) => o.name === name);
  if (!found) return name;
  return cmykToHex(found.cyan, found.magenta, found.yellow, found.black);
}

export const BoxToolbarGroup = React.memo(BoxToolbarGroupImpl);