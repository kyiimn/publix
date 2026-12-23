import * as React from 'react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Button,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@publix/ui';
import { useDocumentResources } from '../../contexts';
import {
  LayoutDocument,
  LayoutProvider,
  normalizeDocumentData,
  resolveNamedStyle,
  useLayoutContext,
  type DocumentData,
} from 'layout-element/react';
import { computeEqualColumnWidths, computeEditableWidth, padColumnWidths, type ColumnSetting } from '../frame/column-setting';
import { type TextStyleSetting, type ParagraphStyleSetting } from '../text-style/text-style';
import { NamedStyleSelector } from '../text-style/named-style-selector';
import { TextStyleCategoryEditor } from '../text-style/text-style-category-editor';
import { TextStylePreviewBox } from '../text-style/text-style-preview-box';
import { useStyleDraftState } from '../text-style/use-style-draft-state';
import { ColumnSettingPanel } from '../frame/column-setting-panel';
import { usePageStyleOptions } from './use-page-style-options';
import { useSelectDefault } from '@publix/ui';

const MM_TO_PX = 3.7795275591;

const COLUMN_PREVIEW_WIDTH = 400;
const COLUMN_PREVIEW_HEIGHT = 500;
const COLUMN_PREVIEW_PADDING = 16;

type PageSettingDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columnSetting: ColumnSetting;
  textStyle: TextStyleSetting;
  paragraphStyle: ParagraphStyleSetting;
  /** 페이지 기본 명명 문단 스타일 이름 */
  styleName?: string | undefined;
  onConfirm: (
    columnSetting: ColumnSetting,
    textStyle: TextStyleSetting,
    paragraphStyle: ParagraphStyleSetting,
    styleName?: string | null,
  ) => void;
  pageWidth: number;
  pageHeight: number;
  paddingTop: number;
  paddingBottom: number;
  paddingLeft: number;
  paddingRight: number;
  /** 대상 면 번호 목록 (제목 표기용). 비어 있으면 면 번호 표기를 생략한다. */
  targetPageNumbers?: ReadonlyArray<number>;
  /** 대상 라벨 (예: 마스터 페이지 편집 시 '마스터 A-본문 (왼면)'). 지정되면 면 번호 대신 표시한다. */
  targetLabel?: string | undefined;
};

export function PageSettingDialog({
  open,
  onOpenChange,
  columnSetting,
  textStyle: textStyleProp,
  paragraphStyle: paragraphStyleProp,
  styleName: styleNameProp,
  onConfirm,
  pageWidth,
  pageHeight,
  paddingTop,
  paddingBottom,
  paddingLeft,
  paddingRight,
  targetPageNumbers,
  targetLabel,
}: PageSettingDialogProps): React.ReactElement {
  const editableWidth = computeEditableWidth(pageWidth, paddingLeft, paddingRight);

  const [columnCount, setColumnCount] = React.useState(columnSetting.columnCount);
  const [columnWidths, setColumnWidths] = React.useState<number[]>(() =>
    padColumnWidths(columnSetting.columnWidths, columnSetting.columnCount, editableWidth, columnSetting.gap),
  );
  const [gap, setGap] = React.useState(columnSetting.gap);

  const docResources = useDocumentResources();
  const { fontOptions, colorOptions } = usePageStyleOptions(open);

  const styleOptions = React.useMemo(
    () =>
      [...docResources.styles]
        .filter((s) => s.type !== 'character')
        .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name))
        .map((s) => ({ value: s.name, label: s.name })),
    [docResources.styles],
  );

  const draft = useStyleDraftState({
    initial: {
      styleName: styleNameProp,
      textStyle: textStyleProp,
      paragraphStyle: paragraphStyleProp,
    },
  });

  const setFontFamily = React.useCallback(
    (next: React.SetStateAction<string>) => {
      if (draft.styleName !== undefined) return;
      const val = typeof next === 'function' ? next(draft.textStyle.fontFamily ?? '') : next;
      draft.patchTextStyle({ fontFamily: val || undefined });
    },
    [draft],
  );
  const setColor = React.useCallback(
    (next: React.SetStateAction<string>) => {
      if (draft.styleName !== undefined) return;
      const val = typeof next === 'function' ? next(draft.textStyle.color ?? '') : next;
      draft.patchTextStyle({ color: val || undefined });
    },
    [draft],
  );
  useSelectDefault(draft.textStyle.fontFamily ?? '', setFontFamily, fontOptions.map((f) => ({ value: f.name })));
  useSelectDefault(draft.textStyle.color ?? '', setColor, colorOptions.map((c) => ({ value: c.name })));

  const resetRef = React.useRef(draft.reset);
  resetRef.current = draft.reset;

  React.useEffect(() => {
    if (!open) return;
    setColumnCount(columnSetting.columnCount);
    setColumnWidths(padColumnWidths(columnSetting.columnWidths, columnSetting.columnCount, editableWidth, columnSetting.gap));
    setGap(columnSetting.gap);
    resetRef.current({
      styleName: styleNameProp,
      textStyle: textStyleProp,
      paragraphStyle: paragraphStyleProp,
    });
  }, [open, editableWidth, columnSetting, textStyleProp, paragraphStyleProp, styleNameProp]);

  const resolvedNamedStyle = React.useMemo(() => {
    if (!draft.styleName) return null;
    return resolveNamedStyle(draft.styleName, docResources.styles, 'paragraph');
  }, [draft.styleName, docResources.styles]);

  const totalUsedWidth = React.useMemo(() => {
    const totalGaps = columnCount > 1 ? gap * (columnCount - 1) : 0;
    let sum = 0;
    for (let i = 0; i < columnCount; i++) {
      sum += columnWidths[i] ?? 0;
    }
    return sum + totalGaps;
  }, [columnWidths, columnCount, gap]);

  const isOverflow = totalUsedWidth > editableWidth;

  const columnPreviewData = React.useMemo((): DocumentData | null => {
    if (columnCount < 1) return null;
    const activeWidths = columnWidths.slice(0, columnCount);
    return normalizeDocumentData({
      width: pageWidth,
      height: pageHeight,
      columns: activeWidths,
      gap,
      paragraphStyle: {},
      textStyle: {},
      pages: [{
        id: 'page-setting-column-preview-page',
        width: pageWidth,
        height: pageHeight,
        paddingTop,
        paddingRight,
        paddingBottom,
        paddingLeft,
        columns: activeWidths,
        gap,
        paragraphStyle: {},
        textStyle: {},
        children: [],
      }],
    });
  }, [pageWidth, pageHeight, paddingTop, paddingBottom, paddingLeft, paddingRight, columnWidths, columnCount, gap]);

  const columnPreviewScale = React.useMemo(() => {
    const maxW = COLUMN_PREVIEW_WIDTH - COLUMN_PREVIEW_PADDING * 2;
    const maxH = COLUMN_PREVIEW_HEIGHT - COLUMN_PREVIEW_PADDING * 2;
    const docPxW = pageWidth * MM_TO_PX;
    const docPxH = pageHeight * MM_TO_PX;
    const scaleX = maxW / docPxW;
    const scaleY = maxH / docPxH;
    return Math.max(0.05, Math.min(scaleX, scaleY));
  }, [pageWidth, pageHeight]);

  const handleConfirm = React.useCallback(() => {
    const activeWidths = columnWidths.slice(0, columnCount);
    const columnResult: ColumnSetting = { columnCount, columnWidths: activeWidths, gap };
    const submitted = draft.toSubmittedStyles();
    onConfirm(columnResult, submitted.textStyle, submitted.paragraphStyle, submitted.styleName);
    onOpenChange(false);
  }, [columnCount, columnWidths, gap, draft, onConfirm, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            페이지 설정
            {targetLabel !== undefined && targetLabel.length > 0
              ? ` — ${targetLabel}`
              : targetPageNumbers !== undefined && targetPageNumbers.length === 1
                ? ` — ${targetPageNumbers[0]}면`
                : targetPageNumbers !== undefined && targetPageNumbers.length > 1
                  ? ` — ${targetPageNumbers.join('·')}면`
                  : null}
          </DialogTitle>
          <DialogDescription>
            단 설정과 글자 스타일을 설정합니다.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="column" className="gap-4">
          <TabsList>
            <TabsTrigger value="column">단 설정</TabsTrigger>
            <TabsTrigger value="text">문자·단락 서식</TabsTrigger>
          </TabsList>

          <TabsContent value="column" className="m-0">
            <div className="grid grid-cols-[2fr_3fr] gap-6 py-2">
              <div className="flex flex-col gap-4">
                <ColumnSettingPanel
                  columnCount={columnCount}
                  gap={gap}
                  columnWidths={columnWidths}
                  editableWidth={editableWidth}
                  onColumnCountChange={(newCount) => {
                    setColumnCount(newCount);
                    setColumnWidths(padColumnWidths(computeEqualColumnWidths(editableWidth, newCount, gap), newCount, editableWidth, gap));
                  }}
                  onGapChange={(newGap) => {
                    setGap(newGap);
                    setColumnWidths(padColumnWidths(computeEqualColumnWidths(editableWidth, columnCount, newGap), columnCount, editableWidth, newGap));
                  }}
                  onColumnWidthChange={(index, value) => {
                    setColumnWidths((prev) => {
                      const next = [...prev];
                      next[index] = value;
                      return next;
                    });
                  }}
                  showSummary
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label className="text-xs font-medium">미리보기</Label>
                <div
                  className="flex-1 rounded-none border bg-muted/50 p-3 flex items-center justify-center"
                  style={{ minHeight: `${COLUMN_PREVIEW_HEIGHT}px` }}
                >
                  {columnPreviewData ? (
                    <div
                      className="flex items-center justify-center"
                      style={{ width: `${COLUMN_PREVIEW_WIDTH}px`, height: `${COLUMN_PREVIEW_HEIGHT}px` }}
                    >
                      <div
                        style={{
                          boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
                          width: `${pageWidth * columnPreviewScale}mm`,
                          height: `${pageHeight * columnPreviewScale}mm`,
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          className="overflow-hidden"
                          style={{
                            width: `${pageWidth}mm`,
                            height: `${pageHeight}mm`,
                            transform: `scale(${columnPreviewScale})`,
                            transformOrigin: 'top left',
                          }}
                        >
                          <LayoutProvider>
                            <ReadyLayoutDocument data={columnPreviewData} visibleGuide />
                          </LayoutProvider>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <span className="text-sm text-muted-foreground">단 수를 설정하세요</span>
                  )}
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="text" className="m-0">
            <div className="grid grid-cols-[6fr_3fr] gap-6 py-2">
              <TextStyleCategoryEditor
                textStyle={draft.textStyle}
                paragraphStyle={draft.paragraphStyle}
                onTextStyleChange={draft.patchTextStyle}
                onParagraphStyleChange={draft.patchParagraphStyle}
                fontOptions={fontOptions}
                colorOptions={colorOptions}
                allowUnset={draft.styleName !== undefined}
                {...(resolvedNamedStyle !== null && {
                  inheritedTextStyle: resolvedNamedStyle.textStyle,
                  inheritedParagraphStyle: resolvedNamedStyle.paragraphStyle,
                })}
                headerSlot={
                  styleOptions.length > 0 || draft.styleName !== undefined ? (
                    <NamedStyleSelector
                      label="기본 단락 스타일"
                      options={styleOptions}
                      styleName={draft.styleName ?? null}
                      override={draft.hasOverrides}
                      showActionsMenu={draft.hasOverrides}
                      onClearOverrides={draft.clearOverrides}
                      onStyleNameChange={(name) => draft.setStyleName(name ?? undefined)}
                      testIdPrefix="page-setting-named-style"
                    />
                  ) : undefined
                }
              />

              <div className="flex flex-col gap-2" data-testid="page-setting-text-preview">
                <Label className="text-xs font-medium">미리보기</Label>
                <div
                  className="flex-1 flex flex-col"
                  style={{ minHeight: `${COLUMN_PREVIEW_HEIGHT}px` }}
                >
                  <TextStylePreviewBox
                    textStyle={draft.textStyle}
                    paragraphStyle={draft.paragraphStyle}
                    styleName={draft.styleName}
                    styles={docResources.styles}
                    colors={docResources.colors}
                    idPrefix="page-setting-text-preview"
                    className="flex-1"
                  />
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="button" onClick={handleConfirm} disabled={isOverflow}>
            확인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ReadyLayoutDocument = ({
  data,
  visibleGuide,
}: {
  data: DocumentData;
  visibleGuide?: boolean;
}): React.ReactElement => {
  const { ready } = useLayoutContext();
  if (!ready) {
    return <span className="text-sm text-muted-foreground">불러오는 중...</span>;
  }
  return <LayoutDocument data={data} {...(visibleGuide !== undefined && { visibleGuide })} />;
};
