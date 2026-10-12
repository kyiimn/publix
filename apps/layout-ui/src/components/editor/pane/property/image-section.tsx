import * as React from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
  ButtonGroup,
  Button,
} from '@publix/ui';
import type { ImageObjectFit, TextWrapMode } from 'layout-element/react';
import type { PartialImageStyle, TextWrapOffset } from '@/components/editor/popover';
import { WrapContourIcon, WrapBoundingBoxIcon, WrapNoneIcon } from '@/icons';
import { ChevronsDownUpIcon } from 'lucide-react';

const OBJECT_FIT_OPTIONS: ReadonlyArray<{ value: ImageObjectFit; label: string }> = [
  { value: 'cover', label: '채우기' },
  { value: 'contain', label: '맞추기' },
  { value: 'fill', label: '늘리기' },
  { value: 'none', label: '사용자정의' },
];

const OVERLAP_MODE_ICONS: ReadonlyArray<{ value: TextWrapMode; label: string; Icon: React.FC<React.SVGProps<SVGSVGElement>> }> = [
  { value: 'contour', label: '윤곽', Icon: WrapContourIcon },
  { value: 'bounding-box', label: '테두리 상자', Icon: WrapBoundingBoxIcon },
  { value: 'none', label: '없음', Icon: WrapNoneIcon },
];

const NULL_VALUE = '__null__';

function buildPartialImageStyle(field: keyof ImageStyle, value: number | string | TextWrapOffset | TextWrapMode | null): PartialImageStyle {
  const partial: PartialImageStyle = {};
  (partial as Record<string, number | string | TextWrapOffset | TextWrapMode | undefined>)[field] = value === null ? undefined : value;
  return partial;
}

type ImageStyle = {
  objectFit: ImageObjectFit;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  textWrapMode: TextWrapMode;
  textWrapOffset: TextWrapOffset;
};

function nullableUnitChange(handler: (value: number | null) => void): React.ChangeEventHandler<HTMLInputElement> {
  return (e) => {
    const raw = e.target.value;
    if (raw === '' || raw === undefined || raw === null) handler(null);
    else handler(Number(raw));
  };
}

function preventFocus(e: React.MouseEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

type ImageSectionProps = {
  imageStyle: PartialImageStyle | undefined;
  onImageStyleChange: (style: PartialImageStyle) => void;
  imageFrameCount: number;
  selectionKey: string;
};

export function ImageSection({
  imageStyle: imageStyleProp,
  onImageStyleChange,
  imageFrameCount,
  selectionKey,
}: ImageSectionProps): React.ReactElement {
  const disabled = imageStyleProp === undefined;
  const showNullOption = imageFrameCount !== 1;
  const positionEditable = imageStyleProp?.objectFit === 'none';

  const [x, setX] = React.useState<number | null>(() => imageStyleProp?.x ?? null);
  const [y, setY] = React.useState<number | null>(() => imageStyleProp?.y ?? null);
  const [width, setWidth] = React.useState<number | null>(() => imageStyleProp?.width ?? null);
  const [height, setHeight] = React.useState<number | null>(() => imageStyleProp?.height ?? null);
  const [textWrapOffset, setTextWrapOffset] = React.useState<number | null>(() => {
    const p = imageStyleProp?.textWrapOffset;
    if (p && p.top === p.right && p.right === p.bottom && p.bottom === p.left) return p.top;
    return null;
  });

  const prevKeyRef = React.useRef(selectionKey);
  React.useEffect(() => {
    if (prevKeyRef.current === selectionKey) return;
    prevKeyRef.current = selectionKey;
    setX(imageStyleProp?.x ?? null);
    setY(imageStyleProp?.y ?? null);
    setWidth(imageStyleProp?.width ?? null);
    setHeight(imageStyleProp?.height ?? null);
    const p = imageStyleProp?.textWrapOffset;
    setTextWrapOffset(p && p.top === p.right && p.right === p.bottom && p.bottom === p.left ? p.top : null);
  }, [selectionKey, imageStyleProp]);

  const handleChange = React.useCallback(
    (field: keyof ImageStyle, value: number | string | TextWrapOffset | TextWrapMode | null): void => {
      onImageStyleChange(buildPartialImageStyle(field, value));
    },
    [onImageStyleChange],
  );

  const handleTextWrapOffsetChange = React.useCallback(
    (value: number | null): void => {
      setTextWrapOffset(value);
      if (value === null) onImageStyleChange({ textWrapOffset: undefined });
      else onImageStyleChange({ textWrapOffset: { top: value, right: value, bottom: value, left: value } });
    },
    [onImageStyleChange],
  );

  const dimField = (label: string, value: number | null, setter: React.Dispatch<React.SetStateAction<number | null>>, field: 'x' | 'y' | 'width' | 'height'): React.ReactElement => (
    <div className="flex items-center gap-1">
      <span className="w-4 shrink-0 text-xs text-muted-foreground">{label}</span>
      <UnitInput
        disabled={disabled || !positionEditable}
        value={value}
        onChange={nullableUnitChange((v) => { setter(v); handleChange(field, v); })}
        unit="mm"
        step={0.1}
        maxDecimalDigits={2}
        showStepButtons2
        variant="compact"
        className="flex-1"
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-2">
      <Select
        disabled={disabled}
        value={imageStyleProp?.objectFit ?? NULL_VALUE}
        onValueChange={(value): void => {
          handleChange('objectFit', value === NULL_VALUE ? null : (value as ImageObjectFit));
        }}
      >
        <SelectTrigger className="max-h-7 text-xs" onMouseDown={preventFocus}>
          <SelectValue>{imageStyleProp?.objectFit != null
            ? (OBJECT_FIT_OPTIONS.find((o) => o.value === imageStyleProp.objectFit)?.label ?? '채우기')
            : '선택안함'}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
          {OBJECT_FIT_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="grid grid-cols-2 gap-4">
        {dimField('X', x, setX, 'x')}
        {dimField('Y', y, setY, 'y')}
        {dimField('W', width, setWidth, 'width')}
        {dimField('H', height, setHeight, 'height')}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">오버랩</span>
        <ButtonGroup>
          {OVERLAP_MODE_ICONS.map((opt) => (
            <Tooltip key={opt.value}>
              <TooltipTrigger
                render={(props) => (
                  <Button
                    {...props}
                    type="button"
                    variant={imageStyleProp?.textWrapMode === undefined ? 'secondary' : imageStyleProp.textWrapMode === opt.value ? 'default' : 'outline'}
                    size="icon"
                    className="size-7"
                    disabled={disabled}
                    onMouseDown={preventFocus}
                    onClick={() => handleChange('textWrapMode', imageStyleProp?.textWrapMode === opt.value ? null : opt.value)}
                    aria-label={opt.label}
                  >
                    <opt.Icon className="size-5" />
                  </Button>
                )}
              />
              <TooltipContent>{opt.label}</TooltipContent>
            </Tooltip>
          ))}
        </ButtonGroup>
        <div className="flex items-center gap-1">
          <ChevronsDownUpIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <UnitInput
            disabled={disabled}
            value={textWrapOffset}
            onChange={nullableUnitChange((v) => handleTextWrapOffsetChange(v !== null ? Math.max(0, v) : null))}
            unit="mm"
            step={0.1}
            min={0}
            maxDecimalDigits={2}
            showStepButtons2
            variant="compact"
            className="flex-1"
          />
        </div>
      </div>
    </div>
  );
}
