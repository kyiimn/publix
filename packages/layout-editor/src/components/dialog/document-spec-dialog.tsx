/**
 * 문서 규격 설정 다이얼로그.
 *
 * 기존 페이지 추가 다이얼로그와 동일한 2단 구조(좌측 탭: 기본 설정/단 설정/텍스트 스타일,
 * 우측 미리보기)로 `DocumentData`의 기본 용지 규격·여백·도련·단·텍스트 스타일을 설정한다.
 */
import * as React from 'react';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@publix/ui';
import { resolveEdgeMode, type ParagraphStyle, type TextStyle } from 'layout-element/react';
import { computeEditableWidth, computeEqualColumnWidths, padColumnWidths } from '../frame/column-setting';
import { ColumnSettingPanel } from '../frame/column-setting-panel';
import { findPresetName } from '../frame/paper-size';
import { DEFAULT_PARAGRAPH_STYLE_SETTING, DEFAULT_TEXT_STYLE_SETTING } from '../text-style/text-style';
import { TextStylePanel } from '../text-style/text-style-panel';
import type { PageAddDefaults } from './page-add-dialog';
import type { PageAddFormValues } from './page-add-form';
import { PageAddPreview } from './page-add-preview';
import {
  buildPageAddPreviewData,
  computeTotalUsedWidth,
  createInitialValues,
  getPageAddValidationError,
} from './page-add-spec';
import { PageSpecForm, type PageSpecFormValues } from './page-spec-form';
import { usePageStyleOptions } from './use-page-style-options';

/** 문서 규격 설정 제출 사양. */
export type DocumentSpec = {
  width: number;
  height: number;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  bleedTop: number;
  bleedRight: number;
  bleedBottom: number;
  bleedLeft: number;
  columns: number[];
  gap: number;
  spreadPages: number;
  pageStart: 'left' | 'right';
  outputMode: 'pages' | 'spreads';
  paragraphStyle: ParagraphStyle;
  textStyle: TextStyle;
};

type DocumentSpecDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaults: PageAddDefaults;
  spreadPages: number;
  pageStart?: 'left' | 'right';
  outputMode: 'pages' | 'spreads';
  onSubmit: (spec: DocumentSpec) => void;
};

/**
 * 문서 규격 설정 다이얼로그.
 *
 * @param props - {@link DocumentSpecDialogProps}
 * @returns Dialog React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
export const DocumentSpecDialog = ({
  open,
  onOpenChange,
  defaults,
  spreadPages: initialSpreadPages,
  pageStart: initialPageStart = 'right',
  outputMode: initialOutputMode,
  onSubmit,
}: DocumentSpecDialogProps): React.ReactElement => {
  const [form, setForm] = React.useState<PageAddFormValues>(() => createInitialValues(defaults));
  const [preset, setPreset] = React.useState<string>(() => findPresetName(defaults.width, defaults.height));
  const [textStyle, setTextStyle] = React.useState<TextStyle>(() => ({
    ...DEFAULT_TEXT_STYLE_SETTING,
    ...defaults.textStyle,
  }));
  const [paragraphStyle, setParagraphStyle] = React.useState<ParagraphStyle>(() => ({
    ...DEFAULT_PARAGRAPH_STYLE_SETTING,
    ...defaults.paragraphStyle,
  }));
  const [spreadPages, setSpreadPages] = React.useState<number>(initialSpreadPages);
  const [pageStart, setPageStart] = React.useState<'left' | 'right'>(initialPageStart);
  const [outputMode, setOutputMode] = React.useState<'pages' | 'spreads'>(initialOutputMode);

  const { fontOptions, colorOptions } = usePageStyleOptions(open);
  const defaultsRef = React.useRef(defaults);
  defaultsRef.current = defaults;
  const spreadPagesRef = React.useRef(initialSpreadPages);
  spreadPagesRef.current = initialSpreadPages;
  const pageStartRef = React.useRef(initialPageStart);
  pageStartRef.current = initialPageStart;
  const outputModeRef = React.useRef(initialOutputMode);
  outputModeRef.current = initialOutputMode;
  const editableWidth = computeEditableWidth(form.width, form.paddingLeft, form.paddingRight);

  React.useEffect(() => {
    if (!open) return;
    const next = defaultsRef.current;
    setForm(createInitialValues(next));
    setPreset(findPresetName(next.width, next.height));
    setTextStyle({ ...DEFAULT_TEXT_STYLE_SETTING, ...next.textStyle });
    setParagraphStyle({ ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...next.paragraphStyle });
    setSpreadPages(spreadPagesRef.current);
    setPageStart(pageStartRef.current);
    setOutputMode(outputModeRef.current);
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const firstFont = fontOptions[0];
    if (firstFont === undefined) return;
    setTextStyle((prev) => (
      prev.fontFamily && fontOptions.some((font) => font.name === prev.fontFamily)
        ? prev
        : { ...prev, fontFamily: firstFont.name }
    ));
  }, [open, fontOptions]);

  React.useEffect(() => {
    if (!open) return;
    const firstColor = colorOptions[0];
    if (firstColor === undefined) return;
    setTextStyle((prev) => (
      prev.color && colorOptions.some((color) => color.name === prev.color)
        ? prev
        : { ...prev, color: firstColor.name }
    ));
  }, [open, colorOptions]);

  const patchSpecForm = React.useCallback((patch: Partial<PageSpecFormValues>) => {
    setForm((prev) => {
      const next = { ...prev, ...patch };
      if (patch.width === undefined && patch.paddingLeft === undefined && patch.paddingRight === undefined) {
        return next;
      }
      const nextEditableWidth = computeEditableWidth(next.width, next.paddingLeft, next.paddingRight);
      return {
        ...next,
        columnWidths: padColumnWidths(
          computeEqualColumnWidths(nextEditableWidth, next.columnCount, next.gap),
          next.columnCount,
          nextEditableWidth,
          next.gap,
        ),
      };
    });
  }, []);

  const handleColumnCountChange = React.useCallback((count: number) => {
    setForm((prev) => ({
      ...prev,
      columnCount: count,
      columnWidths: padColumnWidths(
        computeEqualColumnWidths(editableWidth, count, prev.gap),
        count,
        editableWidth,
        prev.gap,
      ),
    }));
  }, [editableWidth]);

  const handleGapChange = React.useCallback((gap: number) => {
    setForm((prev) => ({
      ...prev,
      gap,
      columnWidths: padColumnWidths(
        computeEqualColumnWidths(editableWidth, prev.columnCount, gap),
        prev.columnCount,
        editableWidth,
        gap,
      ),
    }));
  }, [editableWidth]);

  const handleColumnWidthChange = React.useCallback((index: number, width: number) => {
    setForm((prev) => {
      const next = [...prev.columnWidths];
      next[index] = width;
      return { ...prev, columnWidths: next };
    });
  }, []);

  const totalUsedWidth = computeTotalUsedWidth(form);
  const edgeMode = resolveEdgeMode(spreadPages);
  const validationError = getPageAddValidationError(form, editableWidth, totalUsedWidth, edgeMode);
  const previewPageData = React.useMemo(
    () => buildPageAddPreviewData(form, textStyle, paragraphStyle),
    [form, textStyle, paragraphStyle],
  );

  const spreadItems = React.useMemo(() => {
    const current = Math.max(1, Math.floor(spreadPages));
    const values = [1, 2, 3, 4];
    if (!values.includes(current)) values.push(current);
    return values
      .sort((a, b) => a - b)
      .map((value) => ({ value: String(value), label: value === 1 ? '단면' : `${value}면` }));
  }, [spreadPages]);

  const outputModeItems = React.useMemo(
    () => [
      { value: 'pages', label: '면 단위' },
      { value: 'spreads', label: '스프레드' },
    ],
    [],
  );

  const pageStartItems = React.useMemo(
    () => [
      { value: 'right', label: '오른면 시작 (일반 책자)' },
      { value: 'left', label: '왼면 시작' },
    ],
    [],
  );

  const handleConfirm = React.useCallback(() => {
    if (validationError !== null) return;
    onSubmit({
      width: form.width,
      height: form.height,
      paddingTop: form.paddingTop,
      paddingRight: form.paddingRight,
      paddingBottom: form.paddingBottom,
      paddingLeft: form.paddingLeft,
      bleedTop: form.bleedTop,
      bleedRight: form.bleedRight,
      bleedBottom: form.bleedBottom,
      bleedLeft: form.bleedLeft,
      columns: form.columnWidths.slice(0, form.columnCount),
      gap: form.gap,
      spreadPages,
      pageStart,
      outputMode,
      paragraphStyle,
      textStyle,
    });
    onOpenChange(false);
  }, [validationError, form, paragraphStyle, textStyle, spreadPages, pageStart, outputMode, onSubmit, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>문서 규격 설정</DialogTitle>
          <DialogDescription>문서의 기본 용지 규격과 단·텍스트 스타일을 설정합니다.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[2fr_3fr] gap-6 py-2">
          <Tabs defaultValue="basic" className="flex flex-col">
            <TabsList>
              <TabsTrigger value="basic">기본 설정</TabsTrigger>
              <TabsTrigger value="columns">단 설정</TabsTrigger>
              <TabsTrigger value="style">텍스트 스타일</TabsTrigger>
            </TabsList>

            <TabsContent value="basic" className="flex flex-col gap-4">
              <PageSpecForm
                value={form}
                onChange={patchSpecForm}
                preset={preset}
                onPresetChange={setPreset}
                edgeMode={resolveEdgeMode(spreadPages)}
              />
              <Separator />
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="document-spec-spread">펼침</Label>
                  <Select
                    value={String(Math.max(1, Math.floor(spreadPages)))}
                    items={spreadItems}
                    onValueChange={(value): void => {
                      if (value !== null) setSpreadPages(Math.max(1, Number(value)));
                    }}
                  >
                    <SelectTrigger id="document-spec-spread" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {spreadItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="document-spec-output-mode">출력</Label>
                  <Select
                    value={outputMode}
                    items={outputModeItems}
                    onValueChange={(value): void => {
                      if (value !== null) setOutputMode(value as 'pages' | 'spreads');
                    }}
                  >
                    <SelectTrigger id="document-spec-output-mode" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {outputModeItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {spreadPages >= 2 && (
                <div className="grid gap-2">
                  <Label htmlFor="document-spec-page-start">시작 면</Label>
                  <Select
                    value={pageStart}
                    items={pageStartItems}
                    onValueChange={(value): void => {
                      if (value !== null) setPageStart(value as 'left' | 'right');
                    }}
                  >
                    <SelectTrigger id="document-spec-page-start" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {pageStartItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </TabsContent>

            <TabsContent value="columns" className="flex flex-col gap-4">
              <ColumnSettingPanel
                columnCount={form.columnCount}
                gap={form.gap}
                columnWidths={form.columnWidths}
                editableWidth={editableWidth}
                onColumnCountChange={handleColumnCountChange}
                onGapChange={handleGapChange}
                onColumnWidthChange={handleColumnWidthChange}
                showSummary={false}
              />
            </TabsContent>

            <TabsContent value="style" className="flex flex-col gap-4">
              <TextStylePanel
                textStyle={textStyle}
                paragraphStyle={paragraphStyle}
                onTextStyleChange={(patch) => setTextStyle((prev) => ({ ...prev, ...patch }))}
                onParagraphStyleChange={(patch) => setParagraphStyle((prev) => ({ ...prev, ...patch }))}
                fontOptions={fontOptions}
                colorOptions={colorOptions}
                decorationSeed={{
                  underline: textStyle.underline,
                  breakline: textStyle.breakline,
                  outline: textStyle.outline,
                }}
              />
            </TabsContent>
          </Tabs>

          <PageAddPreview
            previewPageData={previewPageData}
            editableWidth={editableWidth}
            columnCount={form.columnCount}
            totalUsedWidth={totalUsedWidth}
            validationError={validationError}
            helperNote={
              spreadPages >= 2
                ? '안쪽/바깥쪽 여백·도련은 오른면(1면) 기준으로 미리보기되며, 왼면에는 자동 대칭 적용됩니다.'
                : undefined
            }
          />
        </div>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="button" onClick={handleConfirm} disabled={validationError !== null}>
            확인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
