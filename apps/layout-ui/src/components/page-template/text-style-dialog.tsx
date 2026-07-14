import * as React from 'react';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { UnitInput } from '@/components/ui/unit-input';
import { ButtonGroup } from '@/components/ui/button-group';
import { fetchApi } from '@/lib/api';
import type { FontInfoListResponse, ColorInfoListResponse } from '@paper-gen/dto';
import { LayoutDocument } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import type { BoxData } from 'layout-element/react';
import type { ParagraphData } from 'layout-element/react';
import type { TextStyle } from 'layout-element/react';
import type { ParagraphStyle } from 'layout-element/react';
import type { TextAlign, VerticalAlign } from 'layout-element/react';

export type TextStyleSetting = TextStyle;
export type ParagraphStyleSetting = ParagraphStyle;

export const DEFAULT_TEXT_STYLE_SETTING: TextStyleSetting = {
  fontSize: 4,
  fontWeight: 400,
  fontStyle: 'normal',
  letterSpacing: 0,
  widthRatio: 100,
  spaceRatio: 15,
};

export const DEFAULT_PARAGRAPH_STYLE_SETTING: ParagraphStyleSetting = {
  lineGap: 100,
  textAlign: 'justify',
  verticalAlign: 'top',
};

const MM_TO_PX = 3.7795275591;
const PREVIEW_WIDTH = 400;
const PREVIEW_HEIGHT = 500;
const PREVIEW_PADDING = 16;
const PREVIEW_PAGE_WIDTH = 60;
const PREVIEW_PAGE_HEIGHT = 120;

const PREVIEW_TEXT = '가나다라마바사아자차카타파하\n이것은 글자 스타일 미리보기입니다.\nABCDEFGHIJKLMNOPQRSTUVWXYZ\n0123456789';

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
];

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
  const [fontOptions, setFontOptions] = React.useState<{ name: string }[]>([]);
  const [colorOptions, setColorOptions] = React.useState<{ name: string; cyan: number; magenta: number; yellow: number; black: number }[]>([]);

  // --- TextStyle state ---
  const [fontFamily, setFontFamily] = React.useState(textStyleProp.fontFamily ?? '');
  const [fontWeight, setFontWeight] = React.useState<number>(textStyleProp.fontWeight ?? 400);
  const [fontSize, setFontSize] = React.useState<number>(textStyleProp.fontSize ?? 4);
  const [fontStyle, setFontStyle] = React.useState<string>(textStyleProp.fontStyle ?? 'normal');
  const [color, setColor] = React.useState(textStyleProp.color ?? '');
  const [letterSpacing, setLetterSpacing] = React.useState<number>(textStyleProp.letterSpacing ?? 0);
  const [widthRatio, setWidthRatio] = React.useState<number>(textStyleProp.widthRatio ?? 100);
  const [spaceRatio, setSpaceRatio] = React.useState<number>(textStyleProp.spaceRatio ?? 15);

  // --- ParagraphStyle state ---
  const [lineGap, setLineGap] = React.useState<number>(paragraphStyleProp.lineGap ?? 100);
  const [textAlign, setTextAlign] = React.useState<TextAlign>(paragraphStyleProp.textAlign ?? 'justify');
  const [verticalAlign, setVerticalAlign] = React.useState<VerticalAlign>(paragraphStyleProp.verticalAlign ?? 'top');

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
      setFontFamily(textStyleProp.fontFamily ?? '');
      setFontWeight(textStyleProp.fontWeight ?? 400);
      setFontSize(textStyleProp.fontSize ?? 4);
      setFontStyle(textStyleProp.fontStyle ?? 'normal');
      setColor(textStyleProp.color ?? '');
      setLetterSpacing(textStyleProp.letterSpacing ?? 0);
      setWidthRatio(textStyleProp.widthRatio ?? 100);
      setSpaceRatio(textStyleProp.spaceRatio ?? 15);

      setLineGap(paragraphStyleProp.lineGap ?? 100);
      setTextAlign(paragraphStyleProp.textAlign ?? 'justify');
      setVerticalAlign(paragraphStyleProp.verticalAlign ?? 'top');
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

    const paragraph: ParagraphData = {
      type: 'paragraph',
      content: PREVIEW_TEXT,
      paragraphStyle: paragraphStyleValue,
      textStyle: textStyleValue,
    };

    const box: BoxData = {
      type: 'box',
      left: 0,
      top: 0,
      width: 1,
      height: 1,
      children: [paragraph],
    };

    return {
      width: PREVIEW_PAGE_WIDTH,
      height: PREVIEW_PAGE_HEIGHT,
      paddingTop: 0,
      paddingBottom: 0,
      paddingLeft: 0,
      paddingRight: 0,
      columns: 1,
      gap: 0,
      paragraphStyle: paragraphStyleValue,
      textStyle: textStyleValue,
      children: [box],
    };
  }, [fontFamily, fontWeight, fontSize, fontStyle, color, letterSpacing, widthRatio, spaceRatio, lineGap, textAlign, verticalAlign]);

  const handleConfirm = React.useCallback(() => {
    const textStyleResult: TextStyleSetting = {
      ...(fontFamily !== '' && { fontFamily }),
      fontSize,
      fontWeight,
      fontStyle: fontStyle as 'normal' | 'italic',
      letterSpacing: letterSpacing / 100,
      widthRatio: widthRatio / 100,
      spaceRatio: spaceRatio / 100,
      ...(color !== '' && { color }),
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

  const previewScale = React.useMemo(() => {
    const maxW = PREVIEW_WIDTH - PREVIEW_PADDING * 2;
    const maxH = PREVIEW_HEIGHT - PREVIEW_PADDING * 2;
    const docPxW = PREVIEW_PAGE_WIDTH * MM_TO_PX;
    const docPxH = PREVIEW_PAGE_HEIGHT * MM_TO_PX;
    const scaleX = maxW / docPxW;
    const scaleY = maxH / docPxH;
    return Math.max(0.05, Math.min(scaleX, scaleY));
  }, []);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>글자 스타일</DialogTitle>
          <DialogDescription>
            글자와 문단 속성을 설정합니다.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[5fr_4fr] gap-6 py-2">
          {/* Left: controls */}
          <div className="flex flex-col gap-3">

            {/* fontFamily */}
            <div className="flex items-center gap-2">
              <Title fontSize="small" className="shrink-0 text-muted-foreground" />
              <Select
                value={fontFamily}
                onValueChange={(value) => setFontFamily(value ?? fontOptions[0]?.name ?? '')}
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
                onValueChange={(value) => setFontWeight(Number(value ?? '400'))}
              >
                <SelectTrigger className="flex-1">
                  <SelectValue>
                    {FONT_WEIGHT_OPTIONS.find((o) => o.value === String(fontWeight))?.label ?? '400 (Regular)'}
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
                  onChange={(e) => setFontSize(Math.max(1, Number(e.target.value)))}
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
                  onChange={(e) => setLineGap(Math.max(50, Math.min(300, Number(e.target.value))))}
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
                  onChange={(e) => setLetterSpacing(Number(e.target.value))}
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
                  onChange={(e) => setWidthRatio(Math.max(10, Math.min(200, Number(e.target.value))))}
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
                onValueChange={(value) => setColor(value ?? colorOptions[0]?.name ?? '')}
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
                          style={{ backgroundColor: `cmyk(${opt.cyan}%, ${opt.magenta}%, ${opt.yellow}%, ${opt.black}%)` }}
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
                onChange={(e) => setSpaceRatio(Math.max(5, Math.min(100, Number(e.target.value))))}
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
              className="flex-1 rounded border bg-muted/50 p-3 flex items-center justify-center"
              style={{ minHeight: `${PREVIEW_HEIGHT}px` }}
            >
              {previewDocumentData ? (
                <div
                  className="flex items-center justify-center"
                  style={{ width: `${PREVIEW_WIDTH}px`, height: `${PREVIEW_HEIGHT}px` }}
                >
                  <div
                    style={{
                      boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
                      width: `${PREVIEW_PAGE_WIDTH * previewScale}mm`,
                      height: `${PREVIEW_PAGE_HEIGHT * previewScale}mm`,
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      className="overflow-hidden"
                      style={{
                        width: `${PREVIEW_PAGE_WIDTH}mm`,
                        height: `${PREVIEW_PAGE_HEIGHT}mm`,
                        transform: `scale(${previewScale})`,
                        transformOrigin: 'top left',
                      }}
                    >
                      <LayoutDocument data={previewDocumentData} />
                    </div>
                  </div>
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