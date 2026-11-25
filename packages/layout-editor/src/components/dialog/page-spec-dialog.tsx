/**
 * 페이지 규격 설정 다이얼로그.
 *
 * 기존 페이지 추가 다이얼로그와 동일한 2단 구조(좌측 규격 입력 / 우측 미리보기)로
 * 용지 크기·여백·도련을 설정한다. 단 설정과 텍스트 스타일은 제외한다.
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
} from '@publix/ui';
import type { ParagraphStyle, TextStyle } from 'layout-element/react';
import { computeEditableWidth, computeEqualColumnWidths } from '../frame/column-setting';
import { findPresetName } from '../frame/paper-size';
import { DEFAULT_PARAGRAPH_STYLE_SETTING, DEFAULT_TEXT_STYLE_SETTING } from '../text-style/text-style';
import { PageAddPreview } from './page-add-preview';
import { buildPageAddPreviewData, computeTotalUsedWidth } from './page-add-spec';
import { PageSpecForm, type PageSpecFormValues } from './page-spec-form';

/** 페이지 규격 설정 결과/초기값. */
export type PageGeometrySpec = PageSpecFormValues;

type PageSpecDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialGeometry: PageGeometrySpec;
  previewColumns?: number[];
  previewGap?: number;
  previewTextStyle?: TextStyle;
  previewParagraphStyle?: ParagraphStyle;
  /** 대상 설명 라벨 (예: "1면, 2면" 또는 "마스터 A-본문"). */
  targetLabel?: string;
  onSubmit: (spec: PageGeometrySpec) => void;
};

const getPageSpecValidationError = (
  form: PageSpecFormValues,
  editableWidth: number,
): string | null => {
  if (form.width <= 0 || form.height <= 0) return '폭과 높이는 0보다 커야 합니다.';
  if (form.paddingTop < 0 || form.paddingRight < 0 || form.paddingBottom < 0 || form.paddingLeft < 0) {
    return '여백은 0 이상이어야 합니다.';
  }
  if (form.bleedTop < 0 || form.bleedRight < 0 || form.bleedBottom < 0 || form.bleedLeft < 0) {
    return '도련은 0 이상이어야 합니다.';
  }
  if (editableWidth <= 0) return '좌우 여백의 합이 지면 폭보다 큽니다.';
  return null;
};

/**
 * 페이지 규격(용지 크기·여백·도련) 설정 다이얼로그.
 *
 * @param props - {@link PageSpecDialogProps}
 * @returns Dialog React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
export const PageSpecDialog = ({
  open,
  onOpenChange,
  initialGeometry,
  previewColumns,
  previewGap = 0,
  previewTextStyle,
  previewParagraphStyle,
  targetLabel,
  onSubmit,
}: PageSpecDialogProps): React.ReactElement => {
  const [form, setForm] = React.useState<PageSpecFormValues>(() => ({ ...initialGeometry }));
  const [preset, setPreset] = React.useState<string>(() =>
    findPresetName(initialGeometry.width, initialGeometry.height),
  );
  const initialRef = React.useRef(initialGeometry);
  initialRef.current = initialGeometry;

  React.useEffect(() => {
    if (!open) return;
    const next = initialRef.current;
    setForm({ ...next });
    setPreset(findPresetName(next.width, next.height));
  }, [open]);

  const patchForm = React.useCallback((patch: Partial<PageSpecFormValues>) => {
    setForm((prev) => ({ ...prev, ...patch }));
  }, []);

  const editableWidth = computeEditableWidth(form.width, form.paddingLeft, form.paddingRight);
  const validationError = getPageSpecValidationError(form, editableWidth);

  const previewFormValues = React.useMemo(() => {
    const colCount = Math.max(1, previewColumns?.length ?? 1);
    const columnWidths = computeEqualColumnWidths(Math.max(0, editableWidth), colCount, previewGap);
    return {
      pageNumber: '',
      sectionName: '',
      ...form,
      gap: previewGap,
      columnCount: colCount,
      columnWidths,
    };
  }, [form, editableWidth, previewColumns, previewGap]);

  const totalUsedWidth = computeTotalUsedWidth(previewFormValues);
  const previewPageData = React.useMemo(
    () =>
      buildPageAddPreviewData(
        previewFormValues,
        { ...DEFAULT_TEXT_STYLE_SETTING, ...previewTextStyle },
        { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...previewParagraphStyle },
      ),
    [previewFormValues, previewTextStyle, previewParagraphStyle],
  );

  const handleConfirm = React.useCallback(() => {
    if (validationError !== null) return;
    onSubmit({ ...form });
    onOpenChange(false);
  }, [validationError, form, onSubmit, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>페이지 규격 설정</DialogTitle>
          <DialogDescription>
            {targetLabel
              ? `${targetLabel}의 용지 크기·여백·도련 규격을 설정합니다.`
              : '선택한 페이지의 용지 크기·여백·도련 규격을 설정합니다.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[2fr_3fr] gap-6 py-2">
          <PageSpecForm
            value={form}
            onChange={patchForm}
            preset={preset}
            onPresetChange={setPreset}
          />

          <PageAddPreview
            previewPageData={previewPageData}
            editableWidth={editableWidth}
            columnCount={previewFormValues.columnCount}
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
