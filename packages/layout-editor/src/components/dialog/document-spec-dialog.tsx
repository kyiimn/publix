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
import {
  LayoutDocument,
  LayoutProvider,
  resolveEdgeMode,
  resolveNamedStyle,
  useLayoutContext,
  type DocumentData,
  type ParagraphStyle,
  type TextStyle,
} from 'layout-element/react';
import { useDocumentResources } from '../../contexts';
import { computeEditableWidth, computeEqualColumnWidths, padColumnWidths } from '../frame/column-setting';
import { useEditorFeatures } from '../features/features-context';
import { ColumnSettingPanel } from '../frame/column-setting-panel';
import { findPresetName } from '../frame/paper-size';
import { DEFAULT_PARAGRAPH_STYLE_SETTING, DEFAULT_TEXT_STYLE_SETTING } from '../text-style/text-style';
import { NamedStyleSelector } from '../text-style/named-style-selector';
import { TextStyleCategoryEditor } from '../text-style/text-style-category-editor';
import { TextStylePreviewBox } from '../text-style/text-style-preview-box';
import { useStyleDraftState } from '../text-style/use-style-draft-state';
import type { PageAddDefaults } from './page-add-dialog';
import type { PageAddFormValues } from './page-add-form';
import {
  buildPageAddPreviewData,
  computeTotalUsedWidth,
  createInitialValues,
  getPageAddValidationError,
} from './page-add-spec';
import { PageSpecForm, type PageSpecFormValues } from './page-spec-form';
import { usePageStyleOptions } from './use-page-style-options';

const PAGE_PREVIEW_WIDTH = 400;
const PAGE_PREVIEW_HEIGHT = 500;
const PAGE_PREVIEW_PADDING = 16;
const MM_TO_PX = 3.7795275591;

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
  styleName?: string;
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
  const styleDraft = useStyleDraftState({
    initial: {
      styleName: defaults.styleName,
      textStyle: defaults.styleName !== undefined ? (defaults.textStyle ?? {}) : { ...DEFAULT_TEXT_STYLE_SETTING, ...defaults.textStyle },
      paragraphStyle: defaults.styleName !== undefined ? (defaults.paragraphStyle ?? {}) : { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...defaults.paragraphStyle },
    },
  });
  const [spreadPages, setSpreadPages] = React.useState<number>(initialSpreadPages);
  const [pageStart, setPageStart] = React.useState<'left' | 'right'>(initialPageStart);
  const [outputMode, setOutputMode] = React.useState<'pages' | 'spreads'>(initialOutputMode);
  const [activeTab, setActiveTab] = React.useState<string>('basic');

  const docResources = useDocumentResources();
  const styleOptions = React.useMemo(
    () =>
      [...docResources.styles]
        .filter((s) => s.type !== 'character')
        .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name))
        .map((s) => ({ value: s.name, label: s.name })),
    [docResources.styles],
  );
  const resolvedNamedStyle = React.useMemo(() => {
    if (!styleDraft.styleName) return null;
    return resolveNamedStyle(styleDraft.styleName, docResources.styles, 'paragraph');
  }, [styleDraft.styleName, docResources.styles]);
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
    styleDraft.reset({
      styleName: next.styleName,
      textStyle: next.styleName !== undefined ? (next.textStyle ?? {}) : { ...DEFAULT_TEXT_STYLE_SETTING, ...next.textStyle },
      paragraphStyle: next.styleName !== undefined ? (next.paragraphStyle ?? {}) : { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...next.paragraphStyle },
    });
    setSpreadPages(spreadPagesRef.current);
    setPageStart(pageStartRef.current);
    setOutputMode(outputModeRef.current);
  }, [open, styleDraft.reset]);

  React.useEffect(() => {
    if (!open || styleDraft.styleName !== undefined) return;
    const firstFont = fontOptions[0];
    if (firstFont === undefined) return;
    if (!styleDraft.textStyle.fontFamily || !fontOptions.some((font) => font.name === styleDraft.textStyle.fontFamily)) {
      styleDraft.patchTextStyle({ fontFamily: firstFont.name });
    }
  }, [open, fontOptions, styleDraft.styleName, styleDraft.textStyle.fontFamily, styleDraft.patchTextStyle]);

  React.useEffect(() => {
    if (!open || styleDraft.styleName !== undefined) return;
    const firstColor = colorOptions[0];
    if (firstColor === undefined) return;
    if (!styleDraft.textStyle.color || !colorOptions.some((color) => color.name === styleDraft.textStyle.color)) {
      styleDraft.patchTextStyle({ color: firstColor.name });
    }
  }, [open, colorOptions, styleDraft.styleName, styleDraft.textStyle.color, styleDraft.patchTextStyle]);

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

  const { bleed: bleedEnabled } = useEditorFeatures();
  const totalUsedWidth = computeTotalUsedWidth(form);
  const edgeMode = resolveEdgeMode(spreadPages);
  const validationError = getPageAddValidationError(form, editableWidth, totalUsedWidth, edgeMode);
  const previewPageData = React.useMemo(() => {
    const base = buildPageAddPreviewData(form, styleDraft.textStyle as TextStyle, styleDraft.paragraphStyle as ParagraphStyle);
    if (base === null) return null;
    // 미리보기는 1면·왼쪽 시작을 강제해 펼침/시작면 오프셋 없이 단일 면으로 표시한다(제출값은 폼 상태 유지).
    return { ...base, spreadPages: 1, pageStart: 'left' as const };
  }, [form, styleDraft.textStyle, styleDraft.paragraphStyle]);

  const pagePreviewScale = React.useMemo(() => {
    const maxW = PAGE_PREVIEW_WIDTH - PAGE_PREVIEW_PADDING * 2;
    const maxH = PAGE_PREVIEW_HEIGHT - PAGE_PREVIEW_PADDING * 2;
    const totalW = form.width + (bleedEnabled ? Math.max(0, form.bleedLeft) + Math.max(0, form.bleedRight) : 0);
    const totalH = form.height + (bleedEnabled ? Math.max(0, form.bleedTop) + Math.max(0, form.bleedBottom) : 0);
    const docPxW = Math.max(1, totalW) * MM_TO_PX;
    const docPxH = Math.max(1, totalH) * MM_TO_PX;
    return Math.max(0.05, Math.min(maxW / docPxW, maxH / docPxH));
  }, [form.width, form.height, form.bleedLeft, form.bleedRight, form.bleedTop, form.bleedBottom, bleedEnabled]);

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
    const submitted = styleDraft.toSubmittedStyles();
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
      paragraphStyle: submitted.paragraphStyle,
      textStyle: submitted.textStyle,
      ...(submitted.styleName !== null && { styleName: submitted.styleName }),
    });
    onOpenChange(false);
  }, [validationError, form, styleDraft, spreadPages, pageStart, outputMode, onSubmit, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>문서 규격 설정</DialogTitle>
          <DialogDescription>문서의 기본 용지 규격과 단·문자·단락 서식을 설정합니다.</DialogDescription>
        </DialogHeader>

        <div className={`grid ${activeTab === 'style' ? 'grid-cols-[6fr_3fr]' : 'grid-cols-[2fr_3fr]'} gap-6 py-2`}>
          <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col">
            <TabsList>
              <TabsTrigger value="basic">기본 설정</TabsTrigger>
              <TabsTrigger value="columns">단 설정</TabsTrigger>
              <TabsTrigger value="style">문자·단락 서식</TabsTrigger>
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
              <TextStyleCategoryEditor
                className="flex-1"
                textStyle={styleDraft.textStyle}
                paragraphStyle={styleDraft.paragraphStyle}
                onTextStyleChange={styleDraft.patchTextStyle}
                onParagraphStyleChange={styleDraft.patchParagraphStyle}
                fontOptions={fontOptions}
                colorOptions={colorOptions}
                allowUnset={styleDraft.styleName !== undefined}
                {...(resolvedNamedStyle !== null && {
                  inheritedTextStyle: resolvedNamedStyle.textStyle,
                  inheritedParagraphStyle: resolvedNamedStyle.paragraphStyle,
                })}
                headerSlot={
                  styleOptions.length > 0 || styleDraft.styleName !== undefined ? (
                    <NamedStyleSelector
                      label="기본 단락 스타일"
                      options={styleOptions}
                      styleName={styleDraft.styleName ?? null}
                      override={styleDraft.hasOverrides}
                      showActionsMenu={styleDraft.hasOverrides}
                      onClearOverrides={styleDraft.clearOverrides}
                      onStyleNameChange={(name) => styleDraft.setStyleName(name ?? undefined)}
                      testIdPrefix="doc-spec-named-style"
                    />
                  ) : undefined
                }
              />
            </TabsContent>
          </Tabs>

          {activeTab === 'style' ? (
            <div className="flex flex-col gap-2" data-testid="page-dialog-text-preview">
              <Label className="text-sm font-medium">미리보기</Label>
              <TextStylePreviewBox
                textStyle={styleDraft.textStyle}
                paragraphStyle={styleDraft.paragraphStyle}
                styleName={styleDraft.styleName}
                styles={docResources.styles}
                colors={docResources.colors}
                idPrefix="doc-spec-text-preview"
                className="flex-1"
              />
            </div>
          ) : (
            <LayoutProvider>
              <DocumentSpecPreview
                previewPageData={previewPageData}
                pagePreviewScale={pagePreviewScale}
                pageWidth={form.width}
                pageHeight={form.height}
                editableWidth={editableWidth}
                columnCount={form.columnCount}
                totalUsedWidth={totalUsedWidth}
                validationError={validationError}
                showHelperNote={spreadPages >= 2}
                bleedGuideVisible={bleedEnabled}
              />
            </LayoutProvider>
          )}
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

type DocumentSpecPreviewProps = {
  /** 페이지 규격 미리보기 문서. 기하가 유효하지 않으면 null. */
  previewPageData: DocumentData | null;
  /** 페이지 규격 미리보기의 맞춤 배율. */
  pagePreviewScale: number;
  /** 페이지 폭(mm). */
  pageWidth: number;
  /** 페이지 높이(mm). */
  pageHeight: number;
  /** 좌우 여백을 제외한 편집 가능 폭(mm). */
  editableWidth: number;
  /** 활성 단 수. */
  columnCount: number;
  /** 단 너비 + 간격의 총 사용 폭(mm). */
  totalUsedWidth: number;
  /** 확인을 막는 검증 사유. */
  validationError: string | null;
  /** 제본선·대칭 적용 안내 문구 표시 여부. */
  showHelperNote: boolean;
  /** 도련 가이드 표시 여부. */
  bleedGuideVisible: boolean;
};

/**
 * 문서 규격 설정 우측 미리보기 패널.
 *
 * `LayoutProvider`가 폰트·색상 리소스를 초기화(`ready`)한 뒤에만 `LayoutDocument`를
 * 렌더링해, 리소스 로드 전 빈 화면으로 남아 편집이 반영되지 않는 문제를 방지한다.
 *
 * @param props - {@link DocumentSpecPreviewProps}
 * @returns 미리보기 React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
const DocumentSpecPreview = ({
  previewPageData,
  pagePreviewScale,
  pageWidth,
  pageHeight,
  editableWidth,
  columnCount,
  totalUsedWidth,
  validationError,
  showHelperNote,
  bleedGuideVisible,
}: DocumentSpecPreviewProps): React.ReactElement => {
  const { ready } = useLayoutContext();
  const previewPage = previewPageData?.pages?.[0];
  const bleedLeft = bleedGuideVisible ? Math.max(0, previewPage?.bleedLeft ?? 0) : 0;
  const bleedRight = bleedGuideVisible ? Math.max(0, previewPage?.bleedRight ?? 0) : 0;
  const bleedTop = bleedGuideVisible ? Math.max(0, previewPage?.bleedTop ?? 0) : 0;
  const bleedBottom = bleedGuideVisible ? Math.max(0, previewPage?.bleedBottom ?? 0) : 0;
  const totalWidth = pageWidth + bleedLeft + bleedRight;
  const totalHeight = pageHeight + bleedTop + bleedBottom;

  return (
    <div className="flex flex-col gap-2" data-testid="page-dialog-preview">
      <Label className="text-sm font-medium">미리보기</Label>
      <div className="flex-1 rounded-none border bg-muted/50 p-3 flex items-center justify-center overflow-auto">
        {previewPageData === null ? (
          <span className="text-sm text-muted-foreground">규격을 설정하세요</span>
        ) : !ready ? (
          <span className="text-sm text-muted-foreground">불러오는 중...</span>
        ) : (
          <div
            style={{
              boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
              width: `${totalWidth * pagePreviewScale}mm`,
              height: `${totalHeight * pagePreviewScale}mm`,
              overflow: bleedGuideVisible ? 'visible' : 'hidden',
              flexShrink: 0,
            }}
          >
            <div
              style={{
                width: `${totalWidth}mm`,
                height: `${totalHeight}mm`,
                transform: `scale(${pagePreviewScale})`,
                transformOrigin: 'top left',
              }}
            >
              <LayoutDocument data={previewPageData} visibleGuide bleedGuideVisible={bleedGuideVisible} />
            </div>
          </div>
        )}
      </div>
      <div className="text-xs text-muted-foreground">
        <div className="flex justify-between px-6 gap-4">
          <span>편집 가능 <span className="font-mono">{editableWidth.toFixed(1)}</span>mm</span>
          <span>단 <span className="font-mono">{columnCount}</span>개</span>
          <span>총 사용 <span className="font-mono">{totalUsedWidth.toFixed(1)}</span>mm</span>
        </div>
        {showHelperNote && (
          <p className="px-6 pt-1 text-muted-foreground" data-testid="page-dialog-helper-note">
            안쪽/바깥쪽 여백·도련은 오른면(1면) 기준으로 미리보기되며, 왼면에는 자동 대칭 적용됩니다.
          </p>
        )}
        {validationError !== null && (
          <p className="px-6 pt-1 text-destructive" data-testid="page-dialog-validation-error">{validationError}</p>
        )}
      </div>
    </div>
  );
};
