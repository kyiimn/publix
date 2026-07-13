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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { LayoutDocument } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import type { TextStyle } from 'layout-element/react';

/** TextStyle state managed by the parent form */
export type TextStyleSetting = TextStyle;

/** Default text style setting */
export const DEFAULT_TEXT_STYLE_SETTING: TextStyleSetting = {
  fontSize: 4,
  fontWeight: 400,
  fontStyle: 'normal',
  letterSpacing: 0,
  widthRatio: 1,
  spaceRatio: 0.15,
};

const MM_TO_PX = 3.7795275591;
const PREVIEW_WIDTH = 400;
const PREVIEW_HEIGHT = 500;
const PREVIEW_PADDING = 16;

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

const FONT_STYLE_OPTIONS = [
  { value: 'normal', label: '보통' },
  { value: 'italic', label: '이탤릭' },
];

type TextStyleDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Current text style state */
  setting: TextStyleSetting;
  /** Callback when the user confirms the setting */
  onConfirm: (setting: TextStyleSetting) => void;
  /** Page struct width (mm) */
  pageWidth: number;
  /** Page struct height (mm) */
  pageHeight: number;
  /** Page struct top padding (mm) */
  paddingTop: number;
  /** Page struct bottom padding (mm) */
  paddingBottom: number;
  /** Page struct left padding (mm) */
  paddingLeft: number;
  /** Page struct right padding (mm) */
  paddingRight: number;
  /** Current column setting for preview */
  columnSetting: {
    columnCount: number;
    columnWidths: number[];
    gap: number;
  };
};

/**
 * 글자 스타일(TextStyle) 설정 다이얼로그.
 *
 * 폰트 크기, 굵기, 스타일, 색상, 자간, 장평 비율, 공백 비율을 편집하고
 * 실시간 미리보기를 통해 결과를 확인할 수 있다.
 *
 * @param props - 다이얼로그 속성
 * @param props.open - 다이얼로그 열림 상태
 * @param props.onOpenChange - 다이얼로그 열림 상태 변경 콜백
 * @param props.setting - 현재 글자 스타일 설정
 * @param props.onConfirm - 확인 시 호출되는 콜백
 * @param props.pageWidth - 지면 너비 (mm)
 * @param props.pageHeight - 지면 높이 (mm)
 * @param props.paddingTop - 상단 패딩 (mm)
 * @param props.paddingBottom - 하단 패딩 (mm)
 * @param props.paddingLeft - 좌측 패딩 (mm)
 * @param props.paddingRight - 우측 패딩 (mm)
 * @param props.columnSetting - 미리보기용 단 설정
 * @returns 글자 스타일 설정 다이얼로그 React 요소
 *
 * @example
 * <TextStyleDialog
 *   open={textStyleOpen}
 *   onOpenChange={setTextStyleOpen}
 *   setting={textStyle}
 *   onConfirm={(style) => { setTextStyle(style); setTextStyleOpen(false); }}
 *   pageWidth={210}
 *   pageHeight={297}
 *   paddingTop={10}
 *   paddingBottom={10}
 *   paddingLeft={10}
 *   paddingRight={10}
 *   columnSetting={{ columnCount: 2, columnWidths: [90, 90], gap: 5 }}
 * />
 */
export function TextStyleDialog({
  open,
  onOpenChange,
  setting,
  onConfirm,
  pageWidth,
  pageHeight,
  paddingTop,
  paddingBottom,
  paddingLeft,
  paddingRight,
  columnSetting,
}: TextStyleDialogProps): React.ReactElement {
  const [fontSize, setFontSize] = React.useState<number>(setting.fontSize ?? DEFAULT_TEXT_STYLE_SETTING.fontSize!);
  const [fontWeight, setFontWeight] = React.useState<number>(setting.fontWeight ?? DEFAULT_TEXT_STYLE_SETTING.fontWeight!);
  const [fontStyle, setFontStyle] = React.useState<string>(setting.fontStyle ?? DEFAULT_TEXT_STYLE_SETTING.fontStyle!);
  const [color, setColor] = React.useState<string>(setting.color ?? '');
  const [letterSpacing, setLetterSpacing] = React.useState<number>(setting.letterSpacing ?? DEFAULT_TEXT_STYLE_SETTING.letterSpacing!);
  const [widthRatio, setWidthRatio] = React.useState<number>(setting.widthRatio ?? DEFAULT_TEXT_STYLE_SETTING.widthRatio!);
  const [spaceRatio, setSpaceRatio] = React.useState<number>(setting.spaceRatio ?? DEFAULT_TEXT_STYLE_SETTING.spaceRatio!);

  // Sync from parent when dialog opens
  React.useEffect(() => {
    if (open) {
      setFontSize(setting.fontSize ?? DEFAULT_TEXT_STYLE_SETTING.fontSize!);
      setFontWeight(setting.fontWeight ?? DEFAULT_TEXT_STYLE_SETTING.fontWeight!);
      setFontStyle(setting.fontStyle ?? DEFAULT_TEXT_STYLE_SETTING.fontStyle!);
      setColor(setting.color ?? '');
      setLetterSpacing(setting.letterSpacing ?? DEFAULT_TEXT_STYLE_SETTING.letterSpacing!);
      setWidthRatio(setting.widthRatio ?? DEFAULT_TEXT_STYLE_SETTING.widthRatio!);
      setSpaceRatio(setting.spaceRatio ?? DEFAULT_TEXT_STYLE_SETTING.spaceRatio!);
    }
  }, [open, setting.fontSize, setting.fontWeight, setting.fontStyle, setting.color, setting.letterSpacing, setting.widthRatio, setting.spaceRatio]);

  /** Build DocumentData for the preview */
  const previewDocumentData = React.useMemo((): DocumentData | null => {
    const columns: number | number[] =
      columnSetting.columnWidths.length === columnSetting.columnCount
        ? columnSetting.columnWidths
        : columnSetting.columnCount;

    const textStyleValue: TextStyle = {
      fontSize,
      fontWeight,
      fontStyle: fontStyle as 'normal' | 'italic',
      ...(color !== '' && { color }),
      letterSpacing,
      widthRatio,
      spaceRatio,
    };

    return {
      width: pageWidth,
      height: pageHeight,
      paddingTop,
      paddingBottom,
      paddingLeft,
      paddingRight,
      columns,
      gap: columnSetting.gap,
      paragraphStyle: {},
      textStyle: textStyleValue,
      children: [],
    };
  }, [pageWidth, pageHeight, paddingTop, paddingBottom, paddingLeft, paddingRight, columnSetting, fontSize, fontWeight, fontStyle, color, letterSpacing, widthRatio, spaceRatio]);

  const handleConfirm = React.useCallback(() => {
    const result: TextStyleSetting = {
      fontSize,
      fontWeight,
      fontStyle: fontStyle as 'normal' | 'italic',
      ...(color !== '' && { color }),
      letterSpacing,
      widthRatio,
      spaceRatio,
    };
    onConfirm(result);
    onOpenChange(false);
  }, [fontSize, fontWeight, fontStyle, color, letterSpacing, widthRatio, spaceRatio, onConfirm, onOpenChange]);

  const previewScale = React.useMemo(() => {
    const maxW = PREVIEW_WIDTH - PREVIEW_PADDING * 2;
    const maxH = PREVIEW_HEIGHT - PREVIEW_PADDING * 2;
    const docPxW = pageWidth * MM_TO_PX;
    const docPxH = pageHeight * MM_TO_PX;
    const scaleX = maxW / docPxW;
    const scaleY = maxH / docPxH;
    return Math.max(0.05, Math.min(scaleX, scaleY));
  }, [pageWidth, pageHeight]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>글자 스타일</DialogTitle>
          <DialogDescription>
            글자의 크기, 굵기, 스타일, 색상, 자간, 장평 등을 설정합니다.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[2fr_3fr] gap-6 py-2">
          {/* Left: controls */}
          <div className="flex flex-col gap-4">
            {/* Font size */}
            <div className="grid gap-2">
              <Label htmlFor="text-style-font-size">글자 크기 (mm)</Label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setFontSize((prev) => Math.max(1, Math.round((prev! - 0.5) * 10) / 10))}
                  aria-label="글자 크기 감소"
                >
                  −
                </Button>
                <Input
                  id="text-style-font-size"
                  type="number"
                  min={1}
                  step={0.5}
                  value={fontSize}
                  onChange={(e) => setFontSize(Math.max(1, Number(e.target.value)))}
                  className="w-20 text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setFontSize((prev) => Math.min(72, Math.round((prev! + 0.5) * 10) / 10))}
                  aria-label="글자 크기 증가"
                >
                  +
                </Button>
              </div>
            </div>

            {/* Font weight */}
            <div className="grid gap-2">
              <Label htmlFor="text-style-font-weight">글자 굵기</Label>
              <Select
                value={String(fontWeight)}
                onValueChange={(value) => setFontWeight(Number(value ?? '400'))}
              >
                <SelectTrigger id="text-style-font-weight" className="w-full">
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

            {/* Font style */}
            <div className="grid gap-2">
              <Label htmlFor="text-style-font-style">글자 스타일</Label>
              <Select
                value={fontStyle}
                onValueChange={(value) => setFontStyle(value ?? 'normal')}
              >
                <SelectTrigger id="text-style-font-style" className="w-full">
                  <SelectValue>
                    {FONT_STYLE_OPTIONS.find((o) => o.value === fontStyle)?.label ?? '보통'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {FONT_STYLE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Color */}
            <div className="grid gap-2">
              <Label htmlFor="text-style-color">글자 색상</Label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={color || '#000000'}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-8 w-8 cursor-pointer rounded border border-input bg-transparent p-0.5"
                />
                <Input
                  id="text-style-color"
                  type="text"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  placeholder="#000000"
                  className="flex-1"
                />
              </div>
            </div>

            {/* Letter spacing */}
            <div className="grid gap-2">
              <Label htmlFor="text-style-letter-spacing">자간 (em)</Label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setLetterSpacing((prev) => Math.round((prev! - 0.01) * 100) / 100)}
                  aria-label="자간 감소"
                >
                  −
                </Button>
                <Input
                  id="text-style-letter-spacing"
                  type="number"
                  step={0.01}
                  value={Math.round(letterSpacing * 100) / 100}
                  onChange={(e) => setLetterSpacing(Number(e.target.value))}
                  className="w-20 text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setLetterSpacing((prev) => Math.round((prev! + 0.01) * 100) / 100)}
                  aria-label="자간 증가"
                >
                  +
                </Button>
              </div>
            </div>

            {/* Width ratio */}
            <div className="grid gap-2">
              <Label htmlFor="text-style-width-ratio">장평 비율</Label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setWidthRatio((prev) => Math.max(0.1, Math.round((prev! - 0.1) * 10) / 10))}
                  aria-label="장평 비율 감소"
                >
                  −
                </Button>
                <Input
                  id="text-style-width-ratio"
                  type="number"
                  min={0.1}
                  max={2}
                  step={0.1}
                  value={Math.round(widthRatio * 10) / 10}
                  onChange={(e) => setWidthRatio(Math.max(0.1, Math.min(2, Number(e.target.value))))}
                  className="w-20 text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setWidthRatio((prev) => Math.min(2, Math.round((prev! + 0.1) * 10) / 10))}
                  aria-label="장평 비율 증가"
                >
                  +
                </Button>
              </div>
            </div>

            {/* Space ratio */}
            <div className="grid gap-2">
              <Label htmlFor="text-style-space-ratio">공백 비율 (em)</Label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setSpaceRatio((prev) => Math.max(0.05, Math.round((prev! - 0.05) * 100) / 100))}
                  aria-label="공백 비율 감소"
                >
                  −
                </Button>
                <Input
                  id="text-style-space-ratio"
                  type="number"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={Math.round(spaceRatio * 100) / 100}
                  onChange={(e) => setSpaceRatio(Math.max(0.05, Math.min(1, Number(e.target.value))))}
                  className="w-20 text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setSpaceRatio((prev) => Math.min(1, Math.round((prev! + 0.05) * 100) / 100))}
                  aria-label="공백 비율 증가"
                >
                  +
                </Button>
              </div>
            </div>
          </div>

          {/* Right: live preview */}
          <div className="flex flex-col gap-2">
            <Label className="text-sm font-medium">미리보기</Label>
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
                      width: `${pageWidth * previewScale}mm`,
                      height: `${pageHeight * previewScale}mm`,
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      className="overflow-hidden"
                      style={{
                        width: `${pageWidth}mm`,
                        height: `${pageHeight}mm`,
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