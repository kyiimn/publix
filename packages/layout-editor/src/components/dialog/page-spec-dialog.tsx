/**
 * 페이지 규격 설정 다이얼로그.
 *
 * 기존 페이지 추가 다이얼로그와 동일한 2단 구조(좌측 규격 입력 / 우측 미리보기)로
 * 용지 크기·여백·도련을 설정한다. 단 설정과 텍스트 스타일은 제외한다.
 */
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
  Label,
} from '@publix/ui';
import { toPhysicalMarginsAndBleed, type EdgeMode, type FacingSide } from 'layout-element/react';
import { computeEditableWidth } from '../frame/column-setting';
import { findPresetName } from '../frame/paper-size';
import { PageSpecForm, type PageSpecFormValues } from './page-spec-form';

/** 페이지 규격 설정 결과/초기값. */
export type PageGeometrySpec = PageSpecFormValues;

const PREVIEW_BOX_WIDTH = 360;
const PREVIEW_BOX_HEIGHT = 440;
const PREVIEW_PADDING = 24;

type PageSpecDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialGeometry: PageGeometrySpec;
  /** 대상 설명 라벨 (예: "1면, 2면" 또는 "마스터 A-본문"). */
  targetLabel?: string;
  /** 지정 시 좌측 폼 하단에 전체 적용 체크박스를 노출한다 (예: "마스터의 모든 면에 동일 적용"). */
  applyToAllLabel?: string | undefined;
  /** 전체 적용 체크박스의 초기 상태 (기본 false). */
  defaultApplyToAll?: boolean | undefined;
  /** 'physical'(기본): 좌/우 입력 · 'facing': 안쪽/바깥쪽 입력 */
  edgeMode?: EdgeMode;
  /** 미리보기에서 제본선(Spine) 위치를 시각화할 기준 방향 ('single' | 'left' | 'right') */
  previewFacingSide?: FacingSide;
  onSubmit: (spec: PageGeometrySpec, applyToAll?: boolean) => void;
};

const getPageSpecValidationError = (
  form: PageSpecFormValues,
  editableWidth: number,
  editableHeight: number,
  edgeMode: EdgeMode = 'physical',
): string | null => {
  if (form.width <= 0 || form.height <= 0) return '폭과 높이는 0보다 커야 합니다.';
  if (form.paddingTop < 0 || form.paddingRight < 0 || form.paddingBottom < 0 || form.paddingLeft < 0) {
    return '여백은 0 이상이어야 합니다.';
  }
  if (form.bleedTop < 0 || form.bleedRight < 0 || form.bleedBottom < 0 || form.bleedLeft < 0) {
    return '도련은 0 이상이어야 합니다.';
  }
  if (editableWidth <= 0) {
    return edgeMode === 'facing'
      ? '안쪽/바깥쪽 여백의 합이 지면 폭보다 큽니다.'
      : '좌우 여백의 합이 지면 폭보다 큽니다.';
  }
  if (editableHeight <= 0) return '상하 여백의 합이 지면 높이보다 큽니다.';
  return null;
};

/**
 * 용지 크기·여백·도련만을 시각화하는 순수 기하 미리보기.
 * 단·텍스트 스타일 등 편집 대상이 아닌 요소는 표시하지 않아 혼동을 방지한다.
 */
const PageSpecPreview = ({
  form,
  editableWidth,
  editableHeight,
  validationError,
  edgeMode = 'physical',
  previewFacingSide,
  applyToAll = false,
}: {
  form: PageSpecFormValues;
  editableWidth: number;
  editableHeight: number;
  validationError: string | null;
  edgeMode?: EdgeMode;
  previewFacingSide?: FacingSide | undefined;
  applyToAll?: boolean;
}): React.ReactElement => {
  const totalWidth = Math.max(1, form.width + Math.max(0, form.bleedLeft) + Math.max(0, form.bleedRight));
  const totalHeight = Math.max(1, form.height + Math.max(0, form.bleedTop) + Math.max(0, form.bleedBottom));
  const scale = Math.min(
    (PREVIEW_BOX_WIDTH - PREVIEW_PADDING * 2) / totalWidth,
    (PREVIEW_BOX_HEIGHT - PREVIEW_PADDING * 2) / totalHeight,
  );
  const validGeom = form.width > 0 && form.height > 0;
  const effectiveSide: FacingSide =
    edgeMode === 'facing'
      ? (applyToAll || previewFacingSide === undefined || previewFacingSide === 'single'
          ? 'right'
          : previewFacingSide)
      : 'single';
  const physPreview = toPhysicalMarginsAndBleed(
    {
      top: Math.max(0, form.paddingTop),
      bottom: Math.max(0, form.paddingBottom),
      insideOrLeft: Math.max(0, form.paddingLeft),
      outsideOrRight: Math.max(0, form.paddingRight),
      bleedTop: Math.max(0, form.bleedTop),
      bleedBottom: Math.max(0, form.bleedBottom),
      bleedInsideOrLeft: Math.max(0, form.bleedLeft),
      bleedOutsideOrRight: Math.max(0, form.bleedRight),
    },
    effectiveSide,
  );
  const bleedW = physPreview.bleedLeft * scale;
  const bleedR = physPreview.bleedRight * scale;
  const bleedT = physPreview.bleedTop * scale;
  const bleedB = physPreview.bleedBottom * scale;
  const pageW = Math.max(1, form.width * scale);
  const pageH = Math.max(1, form.height * scale);
  const padL = physPreview.paddingLeft * scale;
  const padR = physPreview.paddingRight * scale;
  const padT = physPreview.paddingTop * scale;
  const padB = physPreview.paddingBottom * scale;
  const hasBleed = form.bleedTop > 0 || form.bleedRight > 0 || form.bleedBottom > 0 || form.bleedLeft > 0;
  const showSpine = effectiveSide === 'left' || effectiveSide === 'right';
  const showExampleNote =
    edgeMode === 'facing' && (applyToAll || previewFacingSide === undefined || previewFacingSide === 'single');

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <Label className="text-sm font-medium">미리보기</Label>
        {showSpine && (
          <span
            data-testid="page-spec-spine-badge"
            className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
          >
            제본선(안쪽): {effectiveSide === 'left' ? '우측' : '좌측'}
          </span>
        )}
      </div>
      <div
        data-testid="page-dialog-preview"
        className="flex items-center justify-center rounded border bg-muted/50 p-4"
        style={{ minHeight: `${PREVIEW_BOX_HEIGHT}px` }}
      >
        {validGeom ? (
          <div
            className="relative"
            style={{
              width: `${pageW + bleedW + bleedR}px`,
              height: `${pageH + bleedT + bleedB}px`,
            }}
          >
            {hasBleed && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 border border-dashed border-rose-500/75"
              />
            )}
            <div
              className={`absolute bg-white shadow-md ring-1 ring-border ${
                effectiveSide === 'left'
                  ? 'border-r-2 border-r-indigo-600'
                  : effectiveSide === 'right'
                    ? 'border-l-2 border-l-indigo-600'
                    : ''
              }`}
              style={{
                left: `${bleedW}px`,
                top: `${bleedT}px`,
                width: `${pageW}px`,
                height: `${pageH}px`,
              }}
            >
              {editableWidth > 0 && editableHeight > 0 && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute border border-dashed border-indigo-500/75 bg-indigo-500/5"
                  style={{
                    left: `${padL}px`,
                    right: `${padR}px`,
                    top: `${padT}px`,
                    bottom: `${padB}px`,
                  }}
                />
              )}
            </div>
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">규격을 설정하세요</span>
        )}
      </div>
      <div className="text-xs text-muted-foreground">
        <div className="flex flex-wrap justify-between gap-3 px-2">
          <span>
            용지 <span className="font-mono">{form.width} × {form.height}</span>mm
          </span>
          <span>
            편집 영역 <span className="font-mono">{Math.max(0, editableWidth).toFixed(1)} × {Math.max(0, editableHeight).toFixed(1)}</span>mm
          </span>
          {hasBleed && (
            <span className="text-rose-600 dark:text-rose-400">
              도련 <span className="font-mono">{physPreview.bleedTop}/{physPreview.bleedRight}/{physPreview.bleedBottom}/{physPreview.bleedLeft}</span>mm
            </span>
          )}
        </div>
        {showExampleNote && (
          <p className="px-2 pt-1 text-muted-foreground">안쪽/바깥쪽 기준 (오른면 예시)</p>
        )}
        {validationError !== null && (
          <p className="px-2 pt-1 text-destructive">{validationError}</p>
        )}
      </div>
    </div>
  );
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
  targetLabel,
  applyToAllLabel,
  defaultApplyToAll = false,
  edgeMode = 'physical',
  previewFacingSide,
  onSubmit,
}: PageSpecDialogProps): React.ReactElement => {
  const [form, setForm] = React.useState<PageSpecFormValues>(() => ({ ...initialGeometry }));
  const [preset, setPreset] = React.useState<string>(() =>
    findPresetName(initialGeometry.width, initialGeometry.height),
  );
  const [applyToAll, setApplyToAll] = React.useState(defaultApplyToAll);
  const initialRef = React.useRef(initialGeometry);
  initialRef.current = initialGeometry;
  const defaultApplyToAllRef = React.useRef(defaultApplyToAll);
  defaultApplyToAllRef.current = defaultApplyToAll;

  React.useEffect(() => {
    if (!open) return;
    const next = initialRef.current;
    setForm({ ...next });
    setPreset(findPresetName(next.width, next.height));
    setApplyToAll(defaultApplyToAllRef.current);
  }, [open]);

  const patchForm = React.useCallback((patch: Partial<PageSpecFormValues>) => {
    setForm((prev) => ({ ...prev, ...patch }));
  }, []);

  const editableWidth = computeEditableWidth(form.width, form.paddingLeft, form.paddingRight);
  const editableHeight = form.height - form.paddingTop - form.paddingBottom;
  const validationError = getPageSpecValidationError(form, editableWidth, editableHeight, edgeMode);

  const handleConfirm = React.useCallback(() => {
    if (validationError !== null) return;
    onSubmit({ ...form }, applyToAllLabel !== undefined ? applyToAll : undefined);
    onOpenChange(false);
  }, [validationError, form, applyToAllLabel, applyToAll, onSubmit, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            페이지 규격 설정
            {targetLabel !== undefined && targetLabel.length > 0 ? ` — ${targetLabel}` : null}
          </DialogTitle>
          <DialogDescription>
            {targetLabel
              ? `${targetLabel}의 용지 크기·여백·도련 규격을 설정합니다.`
              : '선택한 페이지의 용지 크기·여백·도련 규격을 설정합니다.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[2fr_3fr] gap-6 py-2">
          <div className="flex flex-col gap-3">
            <PageSpecForm
              value={form}
              onChange={patchForm}
              preset={preset}
              onPresetChange={setPreset}
              edgeMode={edgeMode}
            />
            {applyToAllLabel !== undefined && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground pt-1">
                <Checkbox
                  id="page-spec-apply-all"
                  checked={applyToAll}
                  onCheckedChange={(checked) => setApplyToAll(checked === true)}
                />
                <label htmlFor="page-spec-apply-all" className="cursor-pointer select-none">
                  {applyToAllLabel}
                </label>
              </div>
            )}
          </div>

          <PageSpecPreview
            form={form}
            editableWidth={editableWidth}
            editableHeight={editableHeight}
            validationError={validationError}
            edgeMode={edgeMode}
            previewFacingSide={previewFacingSide}
            applyToAll={applyToAll}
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
