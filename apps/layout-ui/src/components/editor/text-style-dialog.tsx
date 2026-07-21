import * as React from 'react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { UnitInput } from '@/components/ui/unit-input';
import { fetchApi } from '@/lib/api';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import type { FontInfoListResponse, ColorInfoListResponse } from '@paper-gen/dto';
import { DEFAULT_FONT_SIZE, DEFAULT_FONT_STYLE, DEFAULT_FONT_WEIGHT, DEFAULT_SPACE_RATIO, DEFAULT_LETTER_SPACING, DEFAULT_WIDTH_RATIO, LayoutDocument, DEFAULT_LINE_GAP, DEFAULT_TEXT_ALIGN, DEFAULT_VERTICAL_ALIGN } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import type { TextStyle } from 'layout-element/react';
import type { ParagraphStyle } from 'layout-element/react';
import type { TextAlign, VerticalAlign } from 'layout-element/react';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  FormatBold,
  FormatItalic,
  FormatLineSpacing,
  FormatSize,
  Palette,
  SpaceBar,
  TextIncrease,
  Title,
  VerticalAlignBottom,
  VerticalAlignCenter,
  VerticalAlignTop,
  WidthWide,
} from '@mui/icons-material';

/** @internal Font option returned from the font-info API. */
type FontOption = { name: string };

/** @internal Color option with CMYK values returned from the color-info API. */
type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

export type TextStyleSetting = Required<TextStyle>;
export type ParagraphStyleSetting = Required<ParagraphStyle>;

export const DEFAULT_TEXT_STYLE_SETTING: TextStyleSetting = {
  fontFamily: '',
  color: '',
  fontSize: DEFAULT_FONT_SIZE,
  fontWeight: DEFAULT_FONT_WEIGHT,
  fontStyle: DEFAULT_FONT_STYLE,
  letterSpacing: DEFAULT_LETTER_SPACING,
  widthRatio: DEFAULT_WIDTH_RATIO,
  spaceRatio: DEFAULT_SPACE_RATIO,
};

export const DEFAULT_PARAGRAPH_STYLE_SETTING: ParagraphStyleSetting = {
  lineGap: DEFAULT_LINE_GAP,
  textAlign: DEFAULT_TEXT_ALIGN,
  verticalAlign: DEFAULT_VERTICAL_ALIGN,
};

const FONT_WEIGHT_OPTIONS = [
  { value: '100', label: '100 (Thin)' },
  { value: '200', label: '200 (ExtraLight)' },
  { value: '300', label: '300 (Light)' },
  { value: '400', label: '400 (Regular)' },
  { value: '500', label: '500 (Medium)' },
  { value: '600', label: '600 (SemiBold)' },
  { value: '700', label: '700 (Bold)' },
  { value: '800', label: '800 (ExtraBold)' },
  { value: '900', label: '900 (Black)' },
] as const;

const TEXT_ALIGN_OPTIONS: { value: TextAlign; icon: React.ReactElement }[] = [
  { value: 'justify', icon: <FormatAlignJustify fontSize="small" /> },
  { value: 'left', icon: <FormatAlignLeft fontSize="small" /> },
  { value: 'center', icon: <FormatAlignCenter fontSize="small" /> },
  { value: 'right', icon: <FormatAlignRight fontSize="small" /> },
];

const VERTICAL_ALIGN_OPTIONS: { value: VerticalAlign; icon: React.ReactElement }[] = [
  { value: 'top', icon: <VerticalAlignTop fontSize="small" /> },
  { value: 'center', icon: <VerticalAlignCenter fontSize="small" /> },
  { value: 'bottom', icon: <VerticalAlignBottom fontSize="small" /> },
];

const PREVIEW_PAGE_WIDTH = 60;
const PREVIEW_PAGE_HEIGHT = 120;

const PREVIEW_TEXT = '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다. 용기가 곧 주며. 것이다.\n관현악이며, 방황하였으며. 날카로우나 없는 그러므로 봄바람이다. 것이다. 곧 너의 가지에 넣는 품에 튼튼하며. 타오르고 미묘한 새 불어 것이다. 굳세게 부패뿐이다, 미인을 같은 역사를 속에 있는 듣는다.\n가치를 인간은 풀이 이상 하여도 없으면. 스며들어 이상 인간의 되는 크고 그것은 관현악이며, 피에 때까지 위하여서. 따뜻한 생생하며, 가진 끝까지 품고 만천하의 천지는 생생하며. 구하지 같은 노년에게서 열락의 이상의 있으며, 인간이 것이다. 품고 꽃이 수 싹이 이상이 쓸쓸하랴? 가치를 가치를 황금시대를 꾸며 작고 웅대한 것이다.';

function parseNumericInput(e: React.ChangeEvent<HTMLInputElement>): number {
  const raw = e.target.value;
  if (raw === '' || raw === undefined || raw === null) return NaN;
  return Number(raw);
}

type TextStyleDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  textStyle: TextStyleSetting;
  onTextStyleChange: (style: TextStyleSetting) => void;
  paragraphStyle: ParagraphStyleSetting;
  onParagraphStyleChange: (style: ParagraphStyleSetting) => void;
};

export function TextStyleDialog({
  open,
  onOpenChange,
  textStyle: textStyleProp,
  onTextStyleChange,
  paragraphStyle: paragraphStyleProp,
  onParagraphStyleChange,
}: TextStyleDialogProps): React.ReactElement {
  // --- Font & Color options (fetched from API) ---
  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);

  // --- TextStyle state ---
  const [fontFamily, setFontFamily] = React.useState(textStyleProp.fontFamily ?? DEFAULT_TEXT_STYLE_SETTING.fontFamily);
  const [fontWeight, setFontWeight] = React.useState<number>(textStyleProp.fontWeight ?? DEFAULT_TEXT_STYLE_SETTING.fontWeight);
  const [fontSize, setFontSize] = React.useState<number>(textStyleProp.fontSize ?? DEFAULT_TEXT_STYLE_SETTING.fontSize);
  const [fontStyle, setFontStyle] = React.useState<string>(textStyleProp.fontStyle ?? DEFAULT_TEXT_STYLE_SETTING.fontStyle);
  const [color, setColor] = React.useState(textStyleProp.color ?? DEFAULT_TEXT_STYLE_SETTING.color);
  const [letterSpacing, setLetterSpacing] = React.useState<number>((textStyleProp.letterSpacing ?? DEFAULT_TEXT_STYLE_SETTING.letterSpacing) * 100);
  const [widthRatio, setWidthRatio] = React.useState<number>((textStyleProp.widthRatio ?? DEFAULT_TEXT_STYLE_SETTING.widthRatio) * 100);
  const [spaceRatio, setSpaceRatio] = React.useState<number>((textStyleProp.spaceRatio ?? DEFAULT_TEXT_STYLE_SETTING.spaceRatio) * 100);

  // --- ParagraphStyle state ---
  const [lineGap, setLineGap] = React.useState<number>((paragraphStyleProp.lineGap ?? DEFAULT_PARAGRAPH_STYLE_SETTING.lineGap) * 100);
  const [textAlign, setTextAlign] = React.useState<TextAlign>(paragraphStyleProp.textAlign ?? DEFAULT_PARAGRAPH_STYLE_SETTING.textAlign);
  const [verticalAlign, setVerticalAlign] = React.useState<VerticalAlign>(paragraphStyleProp.verticalAlign ?? DEFAULT_PARAGRAPH_STYLE_SETTING.verticalAlign);

  // Fetch font & color options when dialog opens
  React.useEffect(() => {
    if (!open) return;

    void fetchApi<FontInfoListResponse>('/code/font-info?isUse=true')
      .then((data) => {
        if (data) {
          const items = data.items.map((f) => ({ name: f.name }));
          setFontOptions(items);
          if (!fontFamily || !items.some((f) => f.name === fontFamily)) {
            setFontFamily(items[0]?.name ?? '');
          }
        }
      })
      .catch(() => { /* ignore — will show empty list */ });

    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (data) {
          const items = data.items.map((c) => ({ name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black }));
          setColorOptions(items);
          if (!color || !items.some((c) => c.name === color)) {
            setColor(items[0]?.name ?? '');
          }
        }
      })
      .catch(() => { /* ignore — will show empty list */ });
  }, [open]);

  // Sync from parent when dialog opens
  React.useEffect(() => {
    if (open) {
      setFontFamily(textStyleProp.fontFamily ?? DEFAULT_TEXT_STYLE_SETTING.fontFamily);
      setFontWeight(textStyleProp.fontWeight ?? DEFAULT_TEXT_STYLE_SETTING.fontWeight);
      setFontSize(textStyleProp.fontSize ?? DEFAULT_TEXT_STYLE_SETTING.fontSize);
      setFontStyle(textStyleProp.fontStyle ?? DEFAULT_TEXT_STYLE_SETTING.fontStyle);
      setColor(textStyleProp.color ?? DEFAULT_TEXT_STYLE_SETTING.color);
      setLetterSpacing((textStyleProp.letterSpacing ?? DEFAULT_TEXT_STYLE_SETTING.letterSpacing) * 100);
      setWidthRatio((textStyleProp.widthRatio ?? DEFAULT_TEXT_STYLE_SETTING.widthRatio) * 100);
      setSpaceRatio((textStyleProp.spaceRatio ?? DEFAULT_TEXT_STYLE_SETTING.spaceRatio) * 100);

      setLineGap((paragraphStyleProp.lineGap ?? DEFAULT_PARAGRAPH_STYLE_SETTING.lineGap) * 100);
      setTextAlign(paragraphStyleProp.textAlign ?? DEFAULT_PARAGRAPH_STYLE_SETTING.textAlign);
      setVerticalAlign(paragraphStyleProp.verticalAlign ?? DEFAULT_PARAGRAPH_STYLE_SETTING.verticalAlign);
    }
  }, [
    open,
    textStyleProp.fontFamily, textStyleProp.fontWeight, textStyleProp.fontSize,
    textStyleProp.fontStyle, textStyleProp.color, textStyleProp.letterSpacing,
    textStyleProp.widthRatio, textStyleProp.spaceRatio,
    paragraphStyleProp.lineGap, paragraphStyleProp.textAlign, paragraphStyleProp.verticalAlign,
  ]);

  const previewDocumentData = React.useMemo((): DocumentData | null => {
    const textStyleValue: TextStyle = {
      ...(fontFamily !== '' && { fontFamily }),
      fontSize,
      fontWeight,
      fontStyle: fontStyle as 'normal' | 'italic',
      letterSpacing: letterSpacing / 100,
      widthRatio: widthRatio / 100,
      spaceRatio: spaceRatio / 100,
      ...(color !== '' && { color }),
    };

    const paragraphStyleValue: ParagraphStyle = {
      lineGap: lineGap / 100,
      textAlign,
      verticalAlign,
    };

    return {
      width: PREVIEW_PAGE_WIDTH,
      height: PREVIEW_PAGE_HEIGHT,
      paddingTop: 2,
      paddingBottom: 2,
      paddingLeft: 2,
      paddingRight: 2,
      columns: 1,
      gap: 0,
      paragraphStyle: paragraphStyleValue,
      textStyle: textStyleValue,
      children: [{
        type: 'box',
        left: 0,
        top: 0,
        width: 1,
        height: 100,
        children: {
          type: 'paragraph',
          content: PREVIEW_TEXT,
          paragraphStyle: paragraphStyleValue,
          textStyle: textStyleValue,
        },
      }],
    };
  }, [fontFamily, fontWeight, fontSize, fontStyle, color, letterSpacing, widthRatio, spaceRatio, lineGap, textAlign, verticalAlign]);

  const handleConfirm = React.useCallback(() => {
    const textStyleResult: TextStyleSetting = {
      fontFamily,
      fontSize,
      fontWeight,
      fontStyle: fontStyle as 'normal' | 'italic',
      letterSpacing: letterSpacing / 100,
      widthRatio: widthRatio / 100,
      spaceRatio: spaceRatio / 100,
      color,
    };
    onTextStyleChange(textStyleResult);

    const paragraphStyleResult: ParagraphStyleSetting = {
      lineGap: lineGap / 100,
      textAlign,
      verticalAlign,
    };
    onParagraphStyleChange(paragraphStyleResult);

    onOpenChange(false);
  }, [fontFamily, fontWeight, fontSize, fontStyle, color, letterSpacing, widthRatio, spaceRatio, lineGap, textAlign, verticalAlign, onTextStyleChange, onParagraphStyleChange, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>글자 스타일</DialogTitle>
          <DialogDescription>
            글자와 문단 속성을 설정합니다.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[5fr_4fr] gap-6 py-2">
          {/* Left: inline text style fields */}
          <div className="flex flex-col gap-3">
            {/* fontFamily */}
            <div className="flex items-center gap-2">
              <Title fontSize="small" className="shrink-0 text-muted-foreground" />
              <Select
                value={fontFamily}
                onValueChange={(value) => setFontFamily(value ?? '')}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue placeholder="폰트 선택" />
                </SelectTrigger>
                <SelectContent>
                  {fontOptions.map((opt) => (
                    <SelectItem key={opt.name} value={opt.name}>
                      {opt.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* fontWeight */}
            <div className="flex items-center gap-2">
              <FormatBold fontSize="small" className="shrink-0 text-muted-foreground" />
              <Select
                value={String(fontWeight)}
                onValueChange={(value) => setFontWeight(Number(value))}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue>
                    {(FONT_WEIGHT_OPTIONS.find((o) => o.value === String(fontWeight))?.label ?? '400 (Regular)')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {FONT_WEIGHT_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* fontSize | lineGap */}
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-center gap-2">
                <FormatSize fontSize="small" className="shrink-0 text-muted-foreground" />
                <UnitInput
                  value={fontSize}
                  onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setFontSize(Math.max(1, v)); }}
                  unit="mm"
                  step={0.5}
                  min={1}
                  max={72}
                  showStepButtons
                  className="flex-1"
                />
              </div>
              <div className="flex items-center gap-2">
                <FormatLineSpacing fontSize="small" className="shrink-0 text-muted-foreground" />
                <UnitInput
                  value={lineGap}
                  onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setLineGap(Math.max(50, Math.min(300, v))); }}
                  unit="%"
                  step={1}
                  min={50}
                  max={300}
                  showStepButtons
                  className="flex-1"
                />
              </div>
            </div>

            {/* letterSpacing | widthRatio */}
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-center gap-2">
                <TextIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
                <UnitInput
                  value={letterSpacing}
                  onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setLetterSpacing(v); }}
                  unit="%"
                  step={1}
                  showStepButtons
                  className="flex-1"
                />
              </div>
              <div className="flex items-center gap-2">
                <WidthWide fontSize="small" className="shrink-0 text-muted-foreground" />
                <UnitInput
                  value={widthRatio}
                  onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setWidthRatio(Math.max(10, Math.min(200, v))); }}
                  unit="%"
                  step={1}
                  min={10}
                  max={200}
                  showStepButtons
                  className="flex-1"
                />
              </div>
            </div>

            {/* Separator */}
            <div className="border-t" />

            {/* fontStyle | textAlign | verticalAlign — button group */}
            <ButtonGroup>
              <Button
                className="py-4"
                type="button"
                variant={fontStyle === 'italic' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setFontStyle(fontStyle === 'italic' ? 'normal' : 'italic')}
                aria-label="이탤릭"
              >
                <FormatItalic fontSize="small" />
              </Button>
              {TEXT_ALIGN_OPTIONS.map((opt) => (
                <Button
                  key={opt.value}
                  className="py-4"
                  type="button"
                  variant={textAlign === opt.value ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setTextAlign(opt.value)}
                  aria-label={opt.value}
                >
                  {opt.icon}
                </Button>
              ))}
              {VERTICAL_ALIGN_OPTIONS.map((opt) => (
                <Button
                  key={opt.value}
                  className="py-4"
                  type="button"
                  variant={verticalAlign === opt.value ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setVerticalAlign(opt.value)}
                  aria-label={opt.value}
                >
                  {opt.icon}
                </Button>
              ))}
            </ButtonGroup>

            {/* color */}
            <div className="flex items-center gap-2">
              <Palette fontSize="small" className="shrink-0 text-muted-foreground" />
              <Select
                value={color}
                onValueChange={(value) => setColor(value ?? '')}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue placeholder="색상 선택" />
                </SelectTrigger>
                <SelectContent>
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

            {/* Separator */}
            <div className="border-t" />

            {/* spaceRatio */}
            <div className="flex items-center gap-2">
              <SpaceBar fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                value={spaceRatio}
                onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setSpaceRatio(Math.max(5, Math.min(100, v))); }}
                unit="%"
                step={1}
                min={5}
                max={100}
                showStepButtons
                className="flex-1"
              />
            </div>
          </div>

          {/* Right: live preview */}
          <div className="flex flex-col gap-2">
            <div
              className="flex-1 rounded border bg-muted/50 p-3 flex items-center justify-center overflow-auto"
            >
              {previewDocumentData ? (
                <div
                  style={{
                    boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
                    width: `${PREVIEW_PAGE_WIDTH}mm`,
                    height: `${PREVIEW_PAGE_HEIGHT}mm`,
                    overflow: 'hidden',
                  }}
                >
                  <LayoutDocument data={previewDocumentData} />
                </div>
              ) : (
                <span className="text-sm text-muted-foreground">글자 스타일을 설정하세요</span>
              )}
            </div>
          </div>
        </div>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="button" onClick={handleConfirm}>
            확인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}