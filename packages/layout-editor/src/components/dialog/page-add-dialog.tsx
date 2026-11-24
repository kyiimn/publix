/**
 * 페이지 추가 사양 다이얼로그 (ARCHITECTURE.md "Page Management").
 *
 * 면번호·용지 규격·여백·단·글자/문단 스타일을 지정해 새 페이지 사양을
 * 부모에 전달한다. 폼·미리보기·검증 구조는 `PageStructDialog`를 따르되,
 * 입력 필드는 `PageAddForm`으로 분리해 이 파일의 크기를 250 LOC 이하로 유지한다.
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
import type { MasterPageData, ParagraphStyle, TextStyle } from 'layout-element/react';
import { useEditorFeatures } from '../features/features-context';
import { computeEditableWidth, computeEqualColumnWidths, padColumnWidths } from '../frame/column-setting';
import { DEFAULT_PARAGRAPH_STYLE_SETTING, DEFAULT_TEXT_STYLE_SETTING } from '../text-style/text-style';
import { findPresetName } from '../frame/paper-size';
import { PageAddForm, type PageAddFormValues } from './page-add-form';
import { PageAddPreview } from './page-add-preview';
import {
  buildPageAddPreviewData,
  buildPageAddSpec,
  computeTotalUsedWidth,
  createInitialValues,
  getPageAddValidationError,
  getPageNumberError,
} from './page-add-spec';
import { usePageStyleOptions } from './use-page-style-options';

/**
 * 페이지 추가 사양.
 *
 * `pageNumber`를 생략하면 auto(미지정)이며, 지정하면 양의 정수여야 한다.
 * `width`/`height`/여백/단/스타일은 새 `PageData`에 그대로 반영된다.
 *
 * @example
 * // explicit 3면
 * const explicitSpec: PageAddSpec = {
 *   pageNumber: 3,
 *   width: 210, height: 297,
 *   paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10,
 *   columns: [185], gap: 5,
 *   paragraphStyle: { textAlign: 'justify' },
 *   textStyle: { fontSize: 4 },
 * };
 * // auto 페이지: pageNumber 키를 만들지 않는다.
 * const autoSpec: PageAddSpec = {
 *   width: 210, height: 297,
 *   paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10,
 *   columns: [185], gap: 5,
 *   paragraphStyle: { textAlign: 'justify' },
 *   textStyle: { fontSize: 4 },
 * };
 */
export type PageAddSpec = {
  /** 면번호. `undefined`(키 생략)이면 auto. */
  pageNumber?: number;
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
  paragraphStyle: ParagraphStyle;
  textStyle: TextStyle;
  masterId?: string;
};

/** 페이지 추가 다이얼로그의 초기값(현재 문서 사양). */
export type PageAddDefaults = {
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
  paragraphStyle: ParagraphStyle;
  textStyle: TextStyle;
  masterId?: string;
};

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
  /** 확인 시 새 페이지 사양을 전달한다. */
  onSubmit: (spec: PageAddSpec) => void;
};

/**
 * 페이지 추가 사양 다이얼로그.
 *
 * 열릴 때마다 `defaults`로 모든 필드를 초기화한다(배열/객체는 복제).
 * 확인 시 `onSubmit`에 {@link PageAddSpec}을 전달한 뒤 다이얼로그를 닫는다.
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
  onSubmit,
}: PageAddDialogProps): React.ReactElement => {
  const { masterPages: masterPagesEnabled } = useEditorFeatures();
  const [selectedMasterId, setSelectedMasterId] = React.useState<string>('__none__');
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

  const { fontOptions, colorOptions } = usePageStyleOptions(open);
  const defaultsRef = React.useRef(defaults);
  defaultsRef.current = defaults;
  const editableWidth = computeEditableWidth(form.width, form.paddingLeft, form.paddingRight);

  const applyMasterGeometry = React.useCallback((masterId: string) => {
    if (masterId === '__none__' || !masters) return;
    const master = masters.find((m) => m.id === masterId);
    const slot = master?.pages[0];
    if (!slot) return;
    const colWidths = Array.isArray(slot.columns)
      ? slot.columns
      : computeEqualColumnWidths(
          computeEditableWidth(slot.width, slot.paddingLeft ?? 0, slot.paddingRight ?? 0),
          Math.max(1, slot.columns),
          Array.isArray(slot.gap) ? (slot.gap[0] ?? 0) : slot.gap,
        );
    setForm((prev) => ({
      ...prev,
      width: slot.width,
      height: slot.height,
      paddingTop: slot.paddingTop ?? prev.paddingTop,
      paddingRight: slot.paddingRight ?? prev.paddingRight,
      paddingBottom: slot.paddingBottom ?? prev.paddingBottom,
      paddingLeft: slot.paddingLeft ?? prev.paddingLeft,
      bleedTop: slot.bleedTop ?? 0,
      bleedRight: slot.bleedRight ?? 0,
      bleedBottom: slot.bleedBottom ?? 0,
      bleedLeft: slot.bleedLeft ?? 0,
      gap: Array.isArray(slot.gap) ? (slot.gap[0] ?? prev.gap) : slot.gap,
      columnCount: colWidths.length,
      columnWidths: colWidths,
    }));
    setPreset(findPresetName(slot.width, slot.height));
    if (slot.textStyle) {
      setTextStyle({ ...DEFAULT_TEXT_STYLE_SETTING, ...slot.textStyle });
    }
    if (slot.paragraphStyle) {
      setParagraphStyle({ ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...slot.paragraphStyle });
    }
  }, [masters]);

  React.useEffect(() => {
    if (!open) return;
    const next = defaultsRef.current;
    setForm(createInitialValues(next));
    setPreset(findPresetName(next.width, next.height));
    setTextStyle({ ...DEFAULT_TEXT_STYLE_SETTING, ...next.textStyle });
    setParagraphStyle({ ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...next.paragraphStyle });
    if (masterPagesEnabled && masters && masters.length > 0) {
      const initialMaster = (defaultMasterId ? masters.find((m) => m.id === defaultMasterId) : undefined) ?? masters[0]!;
      setSelectedMasterId(initialMaster.id);
      applyMasterGeometry(initialMaster.id);
    } else {
      setSelectedMasterId('__none__');
    }
  }, [open, masterPagesEnabled, masters, defaultMasterId, applyMasterGeometry]);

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

  const totalUsedWidth = computeTotalUsedWidth(form);
  const pageNumberError = getPageNumberError(form);
  const validationError = getPageAddValidationError(form, editableWidth, totalUsedWidth);
  const previewPageData = React.useMemo(
    () => buildPageAddPreviewData(form, textStyle, paragraphStyle),
    [form, textStyle, paragraphStyle],
  );

  const handleMasterSelect = React.useCallback((masterId: string | null) => {
    const nextId = masterId ?? '__none__';
    setSelectedMasterId(nextId);
    applyMasterGeometry(nextId);
  }, [applyMasterGeometry]);

  const handleConfirm = React.useCallback(() => {
    if (validationError !== null) return;
    const spec = buildPageAddSpec(form, textStyle, paragraphStyle);
    onSubmit({
      ...spec,
      ...(masterPagesEnabled && selectedMasterId !== '__none__' && { masterId: selectedMasterId }),
    });
    onOpenChange(false);
  }, [validationError, form, paragraphStyle, textStyle, masterPagesEnabled, selectedMasterId, onSubmit, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>페이지 추가</DialogTitle>
          <DialogDescription>새 페이지의 규격과 스타일을 지정합니다.</DialogDescription>
        </DialogHeader>

        {masterPagesEnabled && masters && masters.length > 0 && (
          <div className="flex items-center gap-3 pb-1">
            <Label className="shrink-0">적용할 마스터</Label>
            <Select value={selectedMasterId} onValueChange={handleMasterSelect}>
              <SelectTrigger className="w-56">
                <SelectValue>
                  {selectedMasterId === '__none__'
                    ? '[없음]'
                    : (() => {
                        const found = masters.find((m) => m.id === selectedMasterId);
                        return found ? `${found.prefix}-${found.name}` : '[없음]';
                      })()}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">[없음]</SelectItem>
                {masters.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.prefix}-{m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="grid grid-cols-[2fr_3fr] gap-6 py-2">
          <PageAddForm
            value={form}
            onChange={patchForm}
            preset={preset}
            onPresetChange={setPreset}
            editableWidth={editableWidth}
            onColumnCountChange={handleColumnCountChange}
            onGapChange={handleGapChange}
            onColumnWidthChange={handleColumnWidthChange}
            textStyle={textStyle}
            paragraphStyle={paragraphStyle}
            onTextStyleChange={(patch) => setTextStyle((prev) => ({ ...prev, ...patch }))}
            onParagraphStyleChange={(patch) => setParagraphStyle((prev) => ({ ...prev, ...patch }))}
            fontOptions={fontOptions}
            colorOptions={colorOptions}
            pageNumberError={pageNumberError}
          />

          <PageAddPreview
            previewPageData={previewPageData}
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
