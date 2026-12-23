/**
 * 페이지 추가 사양 다이얼로그 (ARCHITECTURE.md "Page Management").
 *
 * 면번호·용지 규격·여백·단·글자/문단 스타일을 지정해 새 페이지 사양을
 * 부모에 전달한다. 폼·미리보기·검증 구조는 `PageStructDialog`를 따르되,
 * 입력 필드는 `PageAddForm`으로 분리해 책임을 나눈다.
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
} from '@publix/ui';
import {
  resolveInsertedPageSlotPos,
  type FacingSide,
  type MasterPageData,
  type PageData,
  type ParagraphStyle,
  type TextStyle,
} from 'layout-element/react';
import { useDocumentResources } from '../../contexts';
import { useEditorFeatures } from '../features/features-context';
import { computeEditableWidth, computeEqualColumnWidths, padColumnWidths } from '../frame/column-setting';
import { resolveFacingDefaultSpec, resolveInheritedMasterId, resolveMasterSlotSpec } from '../page/page-add-core';
import { DEFAULT_PARAGRAPH_STYLE_SETTING, DEFAULT_TEXT_STYLE_SETTING } from '../text-style/text-style';
import { useStyleDraftState } from '../text-style/use-style-draft-state';
import { PageAddForm, type PageAddFormValues } from './page-add-form';
import { PageAddPreview } from './page-add-preview';
import {
  buildPageAddPreviewData,
  buildPageAddSpec,
  computeTotalUsedWidth,
  createInitialValues,
  getPageAddCountError,
  getPageAddValidationError,
  getPageNumberError,
  resolvePagePreviewTextStyle,
  type PageAddDefaults,
  type PageAddRequest,
} from './page-add-spec';
import { usePageStyleOptions } from './use-page-style-options';

type PageAddDialogProps = {
  /** 다이얼로그 열림 상태. */
  open: boolean;
  /** 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /** 현재 문서에서 복사할 초기 사양. */
  defaults: PageAddDefaults;
  /** 문서의 마스터 페이지 목록 (masterPages 피처 활성 시 선택 UI 노출) */
  masters?: ReadonlyArray<MasterPageData>;
  /** 기본 적용 마스터 ID */
  defaultMasterId?: string;
  /** 문서 펼침 수 (마스터 슬롯 매칭용, 기본 1) */
  spreadPages?: number;
  /** 현재 문서 페이지 목록 (착지 슬롯 계산용) */
  existingPages?: ReadonlyArray<PageData>;
  /** 현재 활성 페이지 ID (착지 슬롯 계산용) */
  activePageId?: string | null;
  /** 확인 시 새 페이지 추가 요청을 전달한다. */
  onSubmit: (request: PageAddRequest) => void;
};

/**
 * 페이지 추가 사양 다이얼로그.
 *
 * 열릴 때마다 `defaults`로 모든 필드를 초기화한다(배열/객체는 복제).
 * 확인 시 `onSubmit`에 {@link PageAddRequest}를 전달한 뒤 다이얼로그를 닫는다.
 *
 * @param props - {@link PageAddDialogProps}
 * @returns Dialog React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
export const PageAddDialog = ({
  open,
  onOpenChange,
  defaults,
  masters,
  defaultMasterId,
  spreadPages = 1,
  existingPages = [],
  activePageId = null,
  onSubmit,
}: PageAddDialogProps): React.ReactElement => {
  const { masterPages: masterPagesEnabled } = useEditorFeatures();
  const [selectedMasterId, setSelectedMasterId] = React.useState<string>('__none__');
  const [form, setForm] = React.useState<PageAddFormValues>(() => createInitialValues(defaults));
  const styleDraft = useStyleDraftState({
    initial: {
      styleName: defaults.styleName,
      textStyle: defaults.styleName !== undefined ? (defaults.textStyle ?? {}) : { ...DEFAULT_TEXT_STYLE_SETTING, ...defaults.textStyle },
      paragraphStyle: defaults.styleName !== undefined ? (defaults.paragraphStyle ?? {}) : { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...defaults.paragraphStyle },
    },
  });
  const [activeTab, setActiveTab] = React.useState<string>('basic');

  const { fontOptions, colorOptions } = usePageStyleOptions(open);
  const defaultsRef = React.useRef(defaults);
  defaultsRef.current = defaults;
  const formRef = React.useRef(form);
  formRef.current = form;
  const editableWidth = computeEditableWidth(form.width, form.paddingLeft, form.paddingRight);

  const parsedPageNumber = React.useMemo(() => {
    const trimmed = form.pageNumber.trim();
    if (trimmed.length === 0) return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
  }, [form.pageNumber]);

  // 엔진 `resolveInsertedPageSlotPos`가 `position`을 받아(D-14 개정 — 2026-12-23)
  // 삽입 위치별 착지 슬롯을 정확히 예측한다. explicit 면번호 지정 시 엔진이 위치를 무시한다(D-05).
  const insertedSlotInfo = React.useMemo(
    () =>
      resolveInsertedPageSlotPos({
        pages: existingPages,
        spreadPages,
        activePageId,
        ...(parsedPageNumber !== undefined && { requestedPageNumber: parsedPageNumber }),
        position: form.insertPosition,
      }),
    [existingPages, spreadPages, activePageId, parsedPageNumber, form.insertPosition],
  );

  const applyMasterGeometry = React.useCallback((masterId: string, slotPosOverride?: number) => {
    if (masterId === '__none__' || !masters) return;
    const master = masters.find((m) => m.id === masterId);
    if (!master) return;
    if (master.pages.length === 0) return;
    const targetPos = slotPosOverride ?? insertedSlotInfo.slotPos;
    const prevForm = formRef.current;
    const spec = resolveMasterSlotSpec(master, targetPos, spreadPages, {
      ...defaultsRef.current,
      paddingTop: prevForm.paddingTop,
      paddingRight: prevForm.paddingRight,
      paddingBottom: prevForm.paddingBottom,
      paddingLeft: prevForm.paddingLeft,
      gap: prevForm.gap,
    });
    setForm((prev) => ({
      ...prev,
      width: spec.width,
      height: spec.height,
      paddingTop: spec.paddingTop,
      paddingRight: spec.paddingRight,
      paddingBottom: spec.paddingBottom,
      paddingLeft: spec.paddingLeft,
      bleedTop: spec.bleedTop,
      bleedRight: spec.bleedRight,
      bleedBottom: spec.bleedBottom,
      bleedLeft: spec.bleedLeft,
      gap: spec.gap,
      columnCount: spec.columns.length,
      columnWidths: spec.columns,
    }));
    if (spec.styleName !== undefined) {
      styleDraft.reset({
        styleName: spec.styleName,
        textStyle: spec.textStyle ?? {},
        paragraphStyle: spec.paragraphStyle ?? {},
      });
    } else {
      styleDraft.reset({
        styleName: undefined,
        textStyle: { ...DEFAULT_TEXT_STYLE_SETTING, ...spec.textStyle },
        paragraphStyle: { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...spec.paragraphStyle },
      });
    }
  }, [masters, insertedSlotInfo.slotPos, spreadPages, styleDraft.reset]);

  const applyDefaultFacingMargins = React.useCallback((side: FacingSide) => {
    const spec = resolveFacingDefaultSpec(defaultsRef.current, side);
    setForm((prev) => ({
      ...prev,
      paddingTop: spec.paddingTop,
      paddingRight: spec.paddingRight,
      paddingBottom: spec.paddingBottom,
      paddingLeft: spec.paddingLeft,
      bleedTop: spec.bleedTop,
      bleedRight: spec.bleedRight,
      bleedBottom: spec.bleedBottom,
      bleedLeft: spec.bleedLeft,
    }));
  }, []);

  const applyMasterGeometryRef = React.useRef(applyMasterGeometry);
  applyMasterGeometryRef.current = applyMasterGeometry;
  const applyDefaultFacingMarginsRef = React.useRef(applyDefaultFacingMargins);
  applyDefaultFacingMarginsRef.current = applyDefaultFacingMargins;
  const initContextRef = React.useRef({
    existingPages,
    spreadPages,
    activePageId,
  });
  initContextRef.current = { existingPages, spreadPages, activePageId };

  const prevSlotPosRef = React.useRef<number>(insertedSlotInfo.slotPos);
  React.useEffect(() => {
    if (!open) {
      prevSlotPosRef.current = insertedSlotInfo.slotPos;
      return;
    }
    if (prevSlotPosRef.current !== insertedSlotInfo.slotPos) {
      prevSlotPosRef.current = insertedSlotInfo.slotPos;
      if (selectedMasterId !== '__none__') {
        applyMasterGeometry(selectedMasterId, insertedSlotInfo.slotPos);
      } else {
        applyDefaultFacingMargins(insertedSlotInfo.facingSide);
      }
    }
  }, [open, insertedSlotInfo.slotPos, insertedSlotInfo.facingSide, selectedMasterId, applyMasterGeometry, applyDefaultFacingMargins]);

  React.useEffect(() => {
    if (!open) {
      // 닫힐 때 폼을 초기화해 다음 열림 시 이전 면번호 잔존으로 인한 2단계 effect 체인을 방지한다.
      setForm(createInitialValues(defaultsRef.current));
      return;
    }
    const next = defaultsRef.current;
    const initSlot = resolveInsertedPageSlotPos({
      pages: initContextRef.current.existingPages,
      spreadPages: initContextRef.current.spreadPages,
      activePageId: initContextRef.current.activePageId,
    });
    prevSlotPosRef.current = initSlot.slotPos;
    setForm(createInitialValues(next));
    styleDraft.reset({
      styleName: next.styleName,
      textStyle: next.styleName !== undefined ? (next.textStyle ?? {}) : { ...DEFAULT_TEXT_STYLE_SETTING, ...next.textStyle },
      paragraphStyle: next.styleName !== undefined ? (next.paragraphStyle ?? {}) : { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...next.paragraphStyle },
    });
    setActiveTab('basic');
    const initialMaster = (() => {
      if (!masterPagesEnabled || !masters || masters.length === 0) return undefined;
      const activePage = initContextRef.current.existingPages.find(
        (page) => page.id === initContextRef.current.activePageId,
      );
      const inheritedId = resolveInheritedMasterId(masters, activePage?.masterId, defaultMasterId);
      return inheritedId !== null ? masters.find((m) => m.id === inheritedId) : undefined;
    })();
    if (initialMaster !== undefined) {
      setSelectedMasterId(initialMaster.id);
      applyMasterGeometryRef.current(initialMaster.id, initSlot.slotPos);
    } else {
      setSelectedMasterId('__none__');
      applyDefaultFacingMarginsRef.current(initSlot.facingSide);
    }
  }, [open, masterPagesEnabled, masters, defaultMasterId]);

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

  /** 폼 패치. 폭/여백이 바뀌면 단 너비를 새 편집 가능 폭에 맞춰 균등 재분배한다. */
  const patchForm = React.useCallback((patch: Partial<PageAddFormValues>) => {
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
        computeEqualColumnWidths(editableWidth, count, prev.gap), count, editableWidth, prev.gap,
      ),
    }));
  }, [editableWidth]);

  const handleGapChange = React.useCallback((gap: number) => {
    setForm((prev) => ({
      ...prev,
      gap,
      columnWidths: padColumnWidths(
        computeEqualColumnWidths(editableWidth, prev.columnCount, gap), prev.columnCount, editableWidth, gap,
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

  const docResources = useDocumentResources();
  const totalUsedWidth = computeTotalUsedWidth(form);
  const countError = getPageAddCountError(form.count);
  const pageNumberError = getPageNumberError(form);
  const validationError = getPageAddValidationError(form, editableWidth, totalUsedWidth);
  const previewTextStyle = React.useMemo(
    () => resolvePagePreviewTextStyle(styleDraft.textStyle as TextStyle, fontOptions),
    [styleDraft.textStyle, fontOptions],
  );
  const previewPageData = React.useMemo(
    () => buildPageAddPreviewData(form, previewTextStyle, styleDraft.paragraphStyle as ParagraphStyle),
    [form, previewTextStyle, styleDraft.paragraphStyle],
  );

  const handleMasterSelect = React.useCallback((masterId: string | null) => {
    const nextId = masterId ?? '__none__';
    setSelectedMasterId(nextId);
    if (nextId === '__none__') {
      applyDefaultFacingMargins(insertedSlotInfo.facingSide);
    } else {
      applyMasterGeometry(nextId);
    }
  }, [applyMasterGeometry, applyDefaultFacingMargins, insertedSlotInfo.facingSide]);

  const handleConfirm = React.useCallback(() => {
    if (validationError !== null || countError !== null) return;
    const submitted = styleDraft.toSubmittedStyles();
    const spec = buildPageAddSpec(form, submitted.textStyle, submitted.paragraphStyle);
    onSubmit({
      count: form.count,
      position: form.insertPosition,
      page: {
        ...spec,
        ...(submitted.styleName !== null && { styleName: submitted.styleName }),
        ...(masterPagesEnabled && selectedMasterId !== '__none__' && { masterId: selectedMasterId }),
      },
    });
    onOpenChange(false);
  }, [validationError, countError, form, styleDraft, masterPagesEnabled, selectedMasterId, onSubmit, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>페이지 추가</DialogTitle>
          <DialogDescription>새 페이지의 규격과 스타일, 면 수와 삽입 위치를 지정합니다.</DialogDescription>
        </DialogHeader>

        <div className={`grid ${activeTab === 'style' ? 'grid-cols-[6fr_3fr]' : 'grid-cols-[2fr_3fr]'} gap-6 py-2`}>
          <PageAddForm
            value={form}
            onChange={patchForm}
            editableWidth={editableWidth}
            onColumnCountChange={handleColumnCountChange}
            onGapChange={handleGapChange}
            onColumnWidthChange={handleColumnWidthChange}
            textStyle={styleDraft.textStyle as TextStyle}
            paragraphStyle={styleDraft.paragraphStyle as ParagraphStyle}
            styleName={styleDraft.styleName}
            styleOverride={styleDraft.hasOverrides}
            onClearStyleOverrides={styleDraft.clearOverrides}
            onStyleNameChange={(name) => styleDraft.setStyleName(name ?? undefined)}
            onTextStyleChange={styleDraft.patchTextStyle}
            onParagraphStyleChange={styleDraft.patchParagraphStyle}
            fontOptions={fontOptions}
            colorOptions={colorOptions}
            countError={countError}
            pageNumberError={pageNumberError}
            activeTab={activeTab}
            onActiveTabChange={setActiveTab}
            masterSelector={
              masterPagesEnabled ? (
                <div className="grid gap-2">
                  <Label>적용할 마스터</Label>
                  <Select value={selectedMasterId} onValueChange={handleMasterSelect}>
                    <SelectTrigger className="w-full">
                      <SelectValue>
                        {selectedMasterId === '__none__'
                          ? '[없음]'
                          : (() => {
                            const found = (masters ?? []).find((m) => m.id === selectedMasterId);
                            return found ? `${found.prefix}-${found.name}` : '[없음]';
                          })()}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">[없음]</SelectItem>
                      {(masters ?? []).map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.prefix}-{m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : undefined
            }
          />

          <PageAddPreview
            previewPageData={previewPageData}
            isTextPreview={activeTab === 'style'}
            textPreviewProps={{
              textStyle: styleDraft.textStyle,
              paragraphStyle: styleDraft.paragraphStyle,
              styleName: styleDraft.styleName,
              styles: docResources.styles,
              colors: docResources.colors,
              idPrefix: 'page-add-text-preview',
            }}
            editableWidth={editableWidth}
            columnCount={form.columnCount}
            totalUsedWidth={totalUsedWidth}
            validationError={validationError}
            helperNote={
              insertedSlotInfo.facingSide === 'left'
                ? '추가될 면 위치: 왼면 (안쪽=우측)'
                : insertedSlotInfo.facingSide === 'right'
                  ? '추가될 면 위치: 오른면 (안쪽=좌측)'
                  : undefined
            }
          />
        </div>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="button" onClick={handleConfirm} disabled={validationError !== null || countError !== null}>
            확인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
