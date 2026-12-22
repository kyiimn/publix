import * as React from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@publix/ui';
import { collectDescendantMasterIds, resolveNamedStyle, type MasterGeometrySpec, type MasterPageData, type ParagraphStyle, type TextStyle } from 'layout-element/react';
import { useDocumentResources } from '../../contexts';
import { computeEditableWidth, computeEqualColumnWidths, padColumnWidths } from '../frame/column-setting';
import { ColumnSettingPanel } from '../frame/column-setting-panel';
import { DEFAULT_PARAGRAPH_STYLE_SETTING, DEFAULT_TEXT_STYLE_SETTING } from '../text-style/text-style';
import { NamedStyleSelector } from '../text-style/named-style-selector';
import { TextStyleCategoryEditor } from '../text-style/text-style-category-editor';
import { useStyleDraftState } from '../text-style/use-style-draft-state';
import type { PageAddFormValues } from './page-add-form';
import { PageAddPreview } from './page-add-preview';
import {
  buildPageAddPreviewData,
  computeTotalUsedWidth,
  createInitialValues,
  getPageAddValidationError,
  resolvePagePreviewTextStyle,
} from './page-add-spec';
import { usePageStyleOptions } from './use-page-style-options';
import type { PageAddDefaults } from './page-add-dialog';

export type MasterPageDialogResult = {
  prefix: string;
  name: string;
  basedOnMasterId: string | null;
  pageCount: number;
  geometry: MasterGeometrySpec;
  syncConnectedPages: boolean;
  styleName?: string | null;
  textStyle?: TextStyle;
  paragraphStyle?: ParagraphStyle;
};

type MasterPageDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'create' | 'edit';
  masters: ReadonlyArray<MasterPageData>;
  initialPrefix: string;
  initialName: string;
  initialBasedOnMasterId?: string;
  initialPageCount: number;
  initialGeometry: MasterGeometrySpec;
  initialStyleName?: string;
  initialTextStyle?: TextStyle;
  initialParagraphStyle?: ParagraphStyle;
  editingMasterId?: string;
  onSubmit: (result: MasterPageDialogResult) => void;
};

const NONE_VALUE = '__none__';

const toPageAddDefaults = (
  geom: MasterGeometrySpec,
  textStyle?: TextStyle,
  paragraphStyle?: ParagraphStyle,
): PageAddDefaults => {
  const paddingLeft = geom.paddingLeft ?? 0;
  const paddingRight = geom.paddingRight ?? 0;
  const editableWidth = computeEditableWidth(geom.width, paddingLeft, paddingRight);
  const gapVal = Array.isArray(geom.gap) ? (geom.gap[0] ?? 0) : geom.gap;
  const cols = Array.isArray(geom.columns)
    ? geom.columns
    : computeEqualColumnWidths(editableWidth, Math.max(1, geom.columns), gapVal);

  return {
    width: geom.width,
    height: geom.height,
    paddingTop: geom.paddingTop ?? 0,
    paddingRight,
    paddingBottom: geom.paddingBottom ?? 0,
    paddingLeft,
    bleedTop: geom.bleedTop ?? 0,
    bleedRight: geom.bleedRight ?? 0,
    bleedBottom: geom.bleedBottom ?? 0,
    bleedLeft: geom.bleedLeft ?? 0,
    columns: cols,
    gap: gapVal,
    textStyle: textStyle ?? {},
    paragraphStyle: paragraphStyle ?? {},
  };
};

export const MasterPageDialog = ({
  open,
  onOpenChange,
  mode,
  masters,
  initialPrefix,
  initialName,
  initialBasedOnMasterId,
  initialPageCount,
  initialGeometry,
  initialStyleName,
  initialTextStyle,
  initialParagraphStyle,
  editingMasterId,
  onSubmit,
}: MasterPageDialogProps): React.ReactElement => {
  const defaults = React.useMemo(
    () => toPageAddDefaults(initialGeometry, initialTextStyle, initialParagraphStyle),
    [initialGeometry, initialTextStyle, initialParagraphStyle],
  );

  const [prefix, setPrefix] = React.useState(initialPrefix);
  const [name, setName] = React.useState(initialName);
  const [basedOn, setBasedOn] = React.useState<string>(initialBasedOnMasterId ?? NONE_VALUE);
  const [pageCount, setPageCount] = React.useState<number>(Math.max(1, Math.floor(initialPageCount)));
  const [form, setForm] = React.useState<PageAddFormValues>(() => createInitialValues(defaults));
  const styleDraft = useStyleDraftState({
    initial: {
      styleName: initialStyleName,
      textStyle: initialStyleName !== undefined ? (defaults.textStyle ?? {}) : { ...DEFAULT_TEXT_STYLE_SETTING, ...defaults.textStyle },
      paragraphStyle: initialStyleName !== undefined ? (defaults.paragraphStyle ?? {}) : { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...defaults.paragraphStyle },
    },
  });
  const [syncConnectedPages, setSyncConnectedPages] = React.useState(true);
  const [metaError, setMetaError] = React.useState<string | null>(null);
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

  React.useEffect(() => {
    if (!open) return;
    const next = defaultsRef.current;
    setPrefix(initialPrefix);
    setName(initialName);
    setBasedOn(initialBasedOnMasterId ?? NONE_VALUE);
    setPageCount(Math.max(1, Math.floor(initialPageCount)));
    setForm(createInitialValues(next));
    styleDraft.reset({
      styleName: initialStyleName,
      textStyle: initialStyleName !== undefined ? (next.textStyle ?? {}) : { ...DEFAULT_TEXT_STYLE_SETTING, ...next.textStyle },
      paragraphStyle: initialStyleName !== undefined ? (next.paragraphStyle ?? {}) : { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...next.paragraphStyle },
    });
    setSyncConnectedPages(true);
    setMetaError(null);
    setActiveTab('basic');
  }, [open, initialPrefix, initialName, initialBasedOnMasterId, initialPageCount, initialStyleName, styleDraft.reset]);

  const editableWidth = computeEditableWidth(form.width, form.paddingLeft, form.paddingRight);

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

  const excludedIds = React.useMemo(
    () => (mode === 'edit' && editingMasterId ? collectDescendantMasterIds(masters, editingMasterId) : new Set<string>()),
    [mode, masters, editingMasterId],
  );

  const basedOnOptions = React.useMemo(
    () => masters.filter((m) => !excludedIds.has(m.id)),
    [masters, excludedIds],
  );

  const basedOnLabel = React.useMemo(() => {
    if (basedOn === NONE_VALUE) return '[없음]';
    const found = basedOnOptions.find((m) => m.id === basedOn);
    return found ? `${found.prefix}-${found.name}` : '[없음]';
  }, [basedOn, basedOnOptions]);

  const pageCountItems = React.useMemo(() => {
    const current = Math.max(1, Math.floor(pageCount));
    const values = [1, 2, 3, 4];
    if (!values.includes(current)) values.push(current);
    return values
      .sort((a, b) => a - b)
      .map((value) => ({
        value: String(value),
        label: value === 1 ? '단면 (1면)' : `${value}면`,
      }));
  }, [pageCount]);

  const totalUsedWidth = computeTotalUsedWidth(form);
  const validationError = getPageAddValidationError(form, editableWidth, totalUsedWidth);
  const previewTextStyle = React.useMemo(
    () => resolvePagePreviewTextStyle(styleDraft.textStyle as TextStyle, fontOptions),
    [styleDraft.textStyle, fontOptions],
  );
  const previewPageData = React.useMemo(
    () => buildPageAddPreviewData(form, previewTextStyle, styleDraft.paragraphStyle as ParagraphStyle),
    [form, previewTextStyle, styleDraft.paragraphStyle],
  );

  const handleConfirm = React.useCallback(() => {
    const trimmedPrefix = prefix.trim();
    const trimmedName = name.trim();
    if (trimmedPrefix.length === 0 || trimmedPrefix.length > 4) {
      setMetaError('접두사는 1~4자로 입력해 주세요.');
      return;
    }
    if (trimmedName.length === 0) {
      setMetaError('마스터 이름을 입력해 주세요.');
      return;
    }
    if (validationError !== null) return;

    const submitted = styleDraft.toSubmittedStyles();
    onSubmit({
      prefix: trimmedPrefix,
      name: trimmedName,
      basedOnMasterId: basedOn === NONE_VALUE ? null : basedOn,
      pageCount,
      geometry: {
        width: form.width,
        height: form.height,
        paddingTop: form.paddingTop,
        paddingRight: form.paddingRight,
        paddingBottom: form.paddingBottom,
        paddingLeft: form.paddingLeft,
        ...(form.bleedTop > 0 && { bleedTop: form.bleedTop }),
        ...(form.bleedRight > 0 && { bleedRight: form.bleedRight }),
        ...(form.bleedBottom > 0 && { bleedBottom: form.bleedBottom }),
        ...(form.bleedLeft > 0 && { bleedLeft: form.bleedLeft }),
        columns: form.columnWidths.slice(0, form.columnCount),
        gap: form.gap,
      },
      syncConnectedPages,
      styleName: submitted.styleName,
      textStyle: submitted.textStyle,
      paragraphStyle: submitted.paragraphStyle,
    });
    onOpenChange(false);
  }, [
    prefix,
    name,
    validationError,
    basedOn,
    pageCount,
    form,
    syncConnectedPages,
    styleDraft,
    onSubmit,
    onOpenChange,
  ]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{mode === 'create' ? '새 마스터 페이지' : '마스터 페이지 옵션'}</DialogTitle>
          <DialogDescription>
            {mode === 'create'
              ? '새 마스터 페이지의 속성과 단·스타일 규격을 설정합니다.'
              : '마스터 페이지의 속성과 단·스타일 규격을 수정합니다.'}
          </DialogDescription>
        </DialogHeader>

        <div className={`grid ${activeTab === 'style' ? 'grid-cols-[6fr_3fr]' : 'grid-cols-[2fr_3fr]'} gap-6 py-2`}>
          <div className="flex flex-col gap-3">
            <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col flex-1">
              <TabsList>
                <TabsTrigger value="basic">기본 설정</TabsTrigger>
                <TabsTrigger value="columns">단 설정</TabsTrigger>
                <TabsTrigger value="style">문자·단락 서식</TabsTrigger>
              </TabsList>

              <TabsContent value="basic" className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="master-prefix">접두사</Label>
                    <Input
                      id="master-prefix"
                      maxLength={4}
                      value={prefix}
                      onChange={(e) => {
                        setPrefix(e.target.value);
                        setMetaError(null);
                      }}
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="master-name">이름</Label>
                    <Input
                      id="master-name"
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        setMetaError(null);
                      }}
                    />
                  </div>
                </div>

                <div className="grid gap-2">
                  <Label>기준 마스터</Label>
                  <Select value={basedOn} onValueChange={(v) => setBasedOn(v ?? NONE_VALUE)}>
                    <SelectTrigger className="w-full">
                      <SelectValue>{basedOnLabel}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE_VALUE}>[없음]</SelectItem>
                      {basedOnOptions.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.prefix}-{m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-2">
                  <Label>면 구성</Label>
                  <Select
                    value={String(Math.max(1, Math.floor(pageCount)))}
                    onValueChange={(v) => setPageCount(Math.max(1, Math.floor(Number(v) || 1)))}
                    items={pageCountItems}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {pageCountItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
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
                        testIdPrefix="master-page-named-style"
                      />
                    ) : undefined
                  }
                />
              </TabsContent>
            </Tabs>

            {mode === 'edit' && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground pt-1">
                <Checkbox
                  checked={syncConnectedPages}
                  onCheckedChange={(checked) => setSyncConnectedPages(checked === true)}
                />
                <span>연결된 페이지의 여백 및 단 설정 동기화</span>
              </label>
            )}

            {metaError !== null && <p className="text-sm text-destructive">{metaError}</p>}
          </div>

          <PageAddPreview
            previewPageData={previewPageData}
            isTextPreview={activeTab === 'style'}
            textPreviewProps={{
              textStyle: styleDraft.textStyle,
              paragraphStyle: styleDraft.paragraphStyle,
              styleName: styleDraft.styleName,
              styles: docResources.styles,
              colors: docResources.colors,
              idPrefix: 'master-page-text-preview',
            }}
            editableWidth={editableWidth}
            columnCount={form.columnCount}
            totalUsedWidth={totalUsedWidth}
            validationError={validationError}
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
