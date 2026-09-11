/**
 * 조판 단위 설정 Dialog — 관리자 > 조판 > 단위 (nav onClick 모달).
 *
 * 업체별 단일 값(글자크기/행간/자간 표시 단위)을 Select로 선택해 저장한다.
 * 목록이 필요 없는 단일 설정이므로 별도 route 없이 nav 클릭으로 모달을 띄운다.
 *
 * - 로딩: `GET /admin/unit-info` — 최초 상태(설정 없음)는 404이며, 이 경우
 *   DB 컬럼 기본값과 동일한 mm/%/%로 폼을 채운다 (정상 흐름).
 * - 저장: `PUT /admin/unit-info` — upsert 계약. 기존 항목이 없으면 신규 생성된다.
 * - 단위 옵션은 `@paper-gen/dto` 단위 enum 단일 소스에서 파생한다.
 */
import * as React from 'react';
import type { UnitInfoResponse } from '@paper-gen/dto';
import {
  FontSizeUnit as FontSizeUnitEnum,
  LineGapUnit as LineGapUnitEnum,
  LetterSpacingUnit as LetterSpacingUnitEnum,
  DEFAULT_FONT_SIZE_UNIT,
  DEFAULT_LINE_GAP_UNIT,
  DEFAULT_LETTER_SPACING_UNIT,
  type FontSizeUnit,
  type LineGapUnit,
  type LetterSpacingUnit,
} from '@paper-gen/dto';
import { fetchApi, ApiError, getErrorMessage } from '@/lib/api';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TriangleAlert } from 'lucide-react';
import { createLogger } from '@paper-gen/core';
import { useUnits } from '@/contexts/unit-context';

const logger = createLogger('UnitInfoDialog');

/** 단위 옵션 목록 — 표기는 UnitContext labels와 동일하다. */
const FONT_SIZE_OPTIONS: { value: FontSizeUnit; label: string }[] = [
  { value: FontSizeUnitEnum.Q, label: '급 (Q)' },
  { value: FontSizeUnitEnum.PT, label: '포인트 (pt)' },
  { value: FontSizeUnitEnum.MM, label: '밀리미터 (mm)' },
];

const LINE_GAP_OPTIONS: { value: LineGapUnit; label: string }[] = [
  { value: LineGapUnitEnum.H, label: '배 (H)' },
  { value: LineGapUnitEnum.PT, label: '포인트 (pt)' },
  { value: LineGapUnitEnum.MM, label: '밀리미터 (mm)' },
  { value: LineGapUnitEnum.PERCENT, label: '퍼센트 (%)' },
];

const LETTER_SPACING_OPTIONS: { value: LetterSpacingUnit; label: string }[] = [
  { value: LetterSpacingUnitEnum.U, label: '유닛 (U)' },
  { value: LetterSpacingUnitEnum.PERCENT, label: '퍼센트 (%)' },
];

export type UnitInfoFormData = {
  fontSize: FontSizeUnit;
  lineGap: LineGapUnit;
  letterSpacing: LetterSpacingUnit;
};

/**
 * 기본 단위 세트 — `UnitInfo` DB 컬럼 기본값과 동일하다.
 * GET이 404(최초 상태)일 때 이 값으로 폼을 구성하고, 저장 시 upsert로 신규 행이 생성된다.
 */
const DEFAULT_FORM: UnitInfoFormData = {
  fontSize: DEFAULT_FONT_SIZE_UNIT,
  lineGap: DEFAULT_LINE_GAP_UNIT,
  letterSpacing: DEFAULT_LETTER_SPACING_UNIT,
};

const isFixedLineGapUnit = (unit: LineGapUnit): boolean => unit !== LineGapUnitEnum.PERCENT;

export type UnitInfoDialogProps = {
  /** Dialog 열림 상태 */
  open: boolean;
  /** Dialog 열림/닫힘 상태 변경 콜백 */
  onOpenChange: (open: boolean) => void;
  /** 저장 성공 후 호출 (부모가 필요하면 후속 갱신을 수행한다) */
  onSaved?: () => void;
};

/**
 * 조판 단위 설정 Dialog.
 *
 * open 시 현재 업체의 단위 설정을 조회해 폼을 채운다(404면 기본값).
 * 확인 시 `updateUnitInfoSchema` 계약(부분 patch)으로 upsert 저장한다.
 *
 * @param props.open - 열림 상태
 * @param props.onOpenChange - 열림/닫힘 콜백
 * @param props.onSaved - 저장 성공 콜백 (선택)
 * @returns Dialog 요소
 */
export function UnitInfoDialog({
  open,
  onOpenChange,
  onSaved,
}: UnitInfoDialogProps): React.ReactElement {
  const { reload } = useUnits();
  const [form, setForm] = React.useState<UnitInfoFormData>(DEFAULT_FORM);
  const [loadedForm, setLoadedForm] = React.useState<UnitInfoFormData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  const prevOpenRef = React.useRef(open);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    if (!openChanged) return;
    prevOpenRef.current = open;
    if (!open) return;

    setLoading(true);
    void (async (): Promise<void> => {
      try {
        const result = await fetchApi<UnitInfoResponse>('/admin/unit-info');
        if (result) {
          const next = {
            fontSize: result.fontSize,
            lineGap: result.lineGap,
            letterSpacing: result.letterSpacing,
          };
          setForm(next);
          setLoadedForm(next);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          // 최초 상태 — 설정 없음이 정상이다. 기본값(mm/%/%)으로 폼을 채운다.
          setForm(DEFAULT_FORM);
          setLoadedForm(null);
          return;
        }
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
        logger.warn('Failed to load unit info', { error: err });
      } finally {
        setLoading(false);
      }
    })();
  }, [open]);

  const lineGapDomainChanged =
    loadedForm !== null &&
    isFixedLineGapUnit(form.lineGap) !== isFixedLineGapUnit(loadedForm.lineGap);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent): Promise<void> => {
      e.preventDefault();
      setError(null);
      setSubmitting(true);
      try {
        const result = await fetchApi<UnitInfoResponse>('/admin/unit-info', {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        if (result) {
          setForm({
            fontSize: result.fontSize,
            lineGap: result.lineGap,
            letterSpacing: result.letterSpacing,
          });
        }
        logger.debug('unit info saved', { fontSize: form.fontSize });
        // 단위 설정 변경을 전역 컨텍스트에 반영한다 — 다이얼로그가 어느 route 위에
        // 떠 있든 하위 편집 화면의 단위 표시가 즉시 갱신된다.
        await reload();
        onOpenChange(false);
        onSaved?.();
      } catch (err) {
        setError(getErrorMessage(err, '단위 설정 저장에 실패했습니다.'));
      } finally {
        setSubmitting(false);
      }
    },
    [form, onOpenChange, onSaved, reload],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>단위 설정</DialogTitle>
          <DialogDescription>
            조판 화면에서 글자크기·행간·자간을 표시할 단위를 설정합니다. 업체별로 하나의 값이 적용됩니다.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-md border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
          <p className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <span>
              이 설정은 <span className="font-medium">지면구조, 면머리, 템플릿, 기존 지면</span> 전체의
              단위 표시에 영향을 줍니다. 저장 이전 데이터의 글자크기·자간 값 해석이 달라질 수 있습니다.
            </span>
          </p>
          {lineGapDomainChanged && (
            <p className="mt-2 flex items-start gap-2 font-medium text-destructive">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span>
                행간 단위가 % ↔ H·pt·mm로 전환됩니다. 행간은 표시 단위에 따라 배율(ratio) 또는
                고정 mm(fixed)로 해석이 달라지므로, 기존 지면의 줄 간격이 의도와 다르게 배치될 수 있습니다.
                기존 지면을 다시 확인하세요.
              </span>
            </p>
          )}
        </div>

        {error && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">불러오는 중...</div>
        ) : (
          <form id="unit-info-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="fontSize">글자크기</Label>
              <Select
                value={form.fontSize}
                onValueChange={(v) => { if (v) setForm((prev) => ({ ...prev, fontSize: v })); }}
              >
                <SelectTrigger id="fontSize" className="w-full">
                  <SelectValue>
                    {FONT_SIZE_OPTIONS.find((opt) => opt.value === form.fontSize)?.label ?? '단위를 선택하세요'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {FONT_SIZE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="lineGap">행간</Label>
              <Select
                value={form.lineGap}
                onValueChange={(v) => { if (v) setForm((prev) => ({ ...prev, lineGap: v })); }}
              >
                <SelectTrigger id="lineGap" className="w-full">
                  <SelectValue>
                    {LINE_GAP_OPTIONS.find((opt) => opt.value === form.lineGap)?.label ?? '단위를 선택하세요'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {LINE_GAP_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="letterSpacing">자간</Label>
              <Select
                value={form.letterSpacing}
                onValueChange={(v) => { if (v) setForm((prev) => ({ ...prev, letterSpacing: v })); }}
              >
                <SelectTrigger id="letterSpacing" className="w-full">
                  <SelectValue>
                    {LETTER_SPACING_OPTIONS.find((opt) => opt.value === form.letterSpacing)?.label ?? '단위를 선택하세요'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {LETTER_SPACING_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </form>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="submit" form="unit-info-form" disabled={submitting}>
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}