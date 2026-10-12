import * as React from 'react';
import {
  Button,
  ButtonGroup,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  UnitInput,
} from '@publix/ui';
import { useUnits } from '@/contexts/unit-context';
import { DEFAULT_FONT_SIZE, type ParagraphStyle, type TextAlign, type VerticalAlign } from 'layout-element/react';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  FormatIndentIncrease,
  FormatLineSpacing,
  VerticalAlignBottom,
  VerticalAlignCenter,
  VerticalAlignTop,
} from '@mui/icons-material';

const TEXT_ALIGN_OPTIONS: { value: TextAlign; label: string; icon: React.ReactElement }[] = [
  { value: 'justify', label: '양쪽정렬', icon: <FormatAlignJustify fontSize="small" /> },
  { value: 'left', label: '왼쪽정렬', icon: <FormatAlignLeft fontSize="small" /> },
  { value: 'center', label: '가운데정렬', icon: <FormatAlignCenter fontSize="small" /> },
  { value: 'right', label: '오른쪽정렬', icon: <FormatAlignRight fontSize="small" /> },
];

const VERTICAL_ALIGN_OPTIONS: { value: VerticalAlign; label: string; icon: React.ReactElement }[] = [
  { value: 'top', label: '위쪽정렬', icon: <VerticalAlignTop fontSize="small" /> },
  { value: 'center', label: '가운데정렬', icon: <VerticalAlignCenter fontSize="small" /> },
  { value: 'bottom', label: '아래쪽정렬', icon: <VerticalAlignBottom fontSize="small" /> },
];

function buildPartialParagraphStyle(field: keyof ParagraphStyle, value: number | string | null): Partial<ParagraphStyle> {
  const partial: Partial<ParagraphStyle> = {};
  (partial as Record<string, number | string | undefined>)[field] = value === null ? undefined : value;
  return partial;
}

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

type ParagraphSectionProps = {
  paragraphStyle: Partial<ParagraphStyle> | undefined;
  onParagraphStyleChange: (style: Partial<ParagraphStyle>) => void;
  /** 행간 크로스 도메인 표시 기준 글자크기 (mm). */
  lineGapBaseFontSizeMm: number;
  selectionKey: string;
};

export function ParagraphSection({
  paragraphStyle: paragraphStyleProp,
  onParagraphStyleChange,
  lineGapBaseFontSizeMm,
  selectionKey,
}: ParagraphSectionProps): React.ReactElement {
  const unitContext = useUnits();
  const paragraphStyleDisabled = paragraphStyleProp === undefined;

  const [lineGap, setLineGap] = React.useState<number | null>(() =>
    paragraphStyleProp?.lineGap != null ? unitContext.lineGapToUi(paragraphStyleProp.lineGap, paragraphStyleProp.lineGapMode ?? 'ratio', lineGapBaseFontSizeMm) : null,
  );
  const [indent, setIndent] = React.useState<number | null>(() =>
    paragraphStyleProp?.indent != null ? paragraphStyleProp.indent * 100 : null,
  );

  const prevKeyRef = React.useRef(selectionKey);
  React.useEffect(() => {
    if (prevKeyRef.current === selectionKey) return;
    prevKeyRef.current = selectionKey;
    setLineGap(paragraphStyleProp?.lineGap != null ? unitContext.lineGapToUi(paragraphStyleProp.lineGap, paragraphStyleProp.lineGapMode ?? 'ratio', lineGapBaseFontSizeMm) : null);
    setIndent(paragraphStyleProp?.indent != null ? paragraphStyleProp.indent * 100 : null);
  }, [selectionKey, paragraphStyleProp, unitContext, lineGapBaseFontSizeMm]);

  const handleParagraphStyleChange = React.useCallback(
    (field: keyof ParagraphStyle, value: number | string | null): void => {
      onParagraphStyleChange(buildPartialParagraphStyle(field, value));
    },
    [onParagraphStyleChange],
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <ButtonGroup>
          {TEXT_ALIGN_OPTIONS.map((opt) => (
            <Tooltip key={opt.value}>
              <TooltipTrigger
                render={(props) => (
                  <Button
                    {...props}
                    type="button"
                    variant={paragraphStyleProp?.textAlign === undefined ? 'secondary' : paragraphStyleProp.textAlign === opt.value ? 'default' : 'outline'}
                    size="icon"
                    className="size-7"
                    disabled={paragraphStyleDisabled}
                    onMouseDown={preventFocus}
                    onClick={() => handleParagraphStyleChange('textAlign', paragraphStyleProp?.textAlign === opt.value ? null : opt.value)}
                    aria-label={opt.label}
                  >
                    {opt.icon}
                  </Button>
                )}
              />
              <TooltipContent>{opt.label}</TooltipContent>
            </Tooltip>
          ))}
        </ButtonGroup>
        <ButtonGroup>
          {VERTICAL_ALIGN_OPTIONS.map((opt) => (
            <Tooltip key={opt.value}>
              <TooltipTrigger
                render={(props) => (
                  <Button
                    {...props}
                    type="button"
                    variant={paragraphStyleProp?.verticalAlign === undefined ? 'secondary' : paragraphStyleProp.verticalAlign === opt.value ? 'default' : 'outline'}
                    size="icon"
                    className="size-7"
                    disabled={paragraphStyleDisabled}
                    onMouseDown={preventFocus}
                    onClick={() => handleParagraphStyleChange('verticalAlign', paragraphStyleProp?.verticalAlign === opt.value ? null : opt.value)}
                    aria-label={opt.label}
                  >
                    {opt.icon}
                  </Button>
                )}
              />
              <TooltipContent>{opt.label}</TooltipContent>
            </Tooltip>
          ))}
        </ButtonGroup>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-1">
          <FormatLineSpacing fontSize="small" className="shrink-0 text-muted-foreground" />
          <UnitInput
            disabled={paragraphStyleDisabled}
            value={lineGap}
            onChange={nullableUnitChange((v) => {
              setLineGap(v);
              if (v === null) { handleParagraphStyleChange('lineGap', null); return; }
              const { lineGap: lg, lineGapMode } = unitContext.lineGapToStyle(v);
              handleParagraphStyleChange('lineGap', lg);
              handleParagraphStyleChange('lineGapMode', lineGapMode);
            })}
            unit={unitContext.labels.lineGap}
            step={1}
            maxDecimalDigits={2}
            showStepButtons2
            variant="compact"
            className="flex-1"
          />
        </div>
        <div className="flex items-center gap-1">
          <FormatIndentIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
          <UnitInput
            disabled={paragraphStyleDisabled}
            value={indent}
            onChange={nullableUnitChange((v) => {
              setIndent(v !== null ? Math.max(0, Math.min(100, v)) : null);
              handleParagraphStyleChange('indent', v !== null ? Math.max(0, Math.min(100, v)) / 100 : null);
            })}
            unit="%"
            step={1}
            min={0}
            max={100}
            showStepButtons2
            variant="compact"
            className="flex-1"
          />
        </div>
      </div>
    </div>
  );
}
