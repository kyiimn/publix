import * as React from 'react';
import {
  CUSTOM_PRESET_VALUE,
  PAPER_SIZE_PRESETS,
  findPresetName,
  type DocumentSpec,
} from '@publix/layout-editor';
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
  UnitInput,
} from '@publix/ui';
import { DEFAULT_DOCUMENT_SPEC_DEFAULTS } from '@/lib/document-spec';
import { PaperSpecPreview } from './paper-spec-preview';

type PaperSpecForm = {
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
  columnCount: number;
  gap: number;
};

const initialForm = (): PaperSpecForm => ({
  width: DEFAULT_DOCUMENT_SPEC_DEFAULTS.width,
  height: DEFAULT_DOCUMENT_SPEC_DEFAULTS.height,
  paddingTop: DEFAULT_DOCUMENT_SPEC_DEFAULTS.paddingTop,
  paddingRight: DEFAULT_DOCUMENT_SPEC_DEFAULTS.paddingRight,
  paddingBottom: DEFAULT_DOCUMENT_SPEC_DEFAULTS.paddingBottom,
  paddingLeft: DEFAULT_DOCUMENT_SPEC_DEFAULTS.paddingLeft,
  bleedTop: DEFAULT_DOCUMENT_SPEC_DEFAULTS.bleedTop,
  bleedRight: DEFAULT_DOCUMENT_SPEC_DEFAULTS.bleedRight,
  bleedBottom: DEFAULT_DOCUMENT_SPEC_DEFAULTS.bleedBottom,
  bleedLeft: DEFAULT_DOCUMENT_SPEC_DEFAULTS.bleedLeft,
  columnCount: Math.max(1, DEFAULT_DOCUMENT_SPEC_DEFAULTS.columns.length),
  gap: DEFAULT_DOCUMENT_SPEC_DEFAULTS.gap,
});

const formFromSpec = (spec: DocumentSpec): PaperSpecForm => ({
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
  columnCount: Math.max(1, spec.columns.length),
  gap: spec.gap,
});

const computeColumnWidths = (form: PaperSpecForm): number[] => {
  const editableWidth = form.width - form.paddingLeft - form.paddingRight;
  const totalGap = form.columnCount > 1 ? form.gap * (form.columnCount - 1) : 0;
  const columnWidth = (editableWidth - totalGap) / form.columnCount;
  return Array.from({ length: form.columnCount }, () => columnWidth);
};

const validateForm = (form: PaperSpecForm): string | null => {
  if (form.width <= 0 || form.height <= 0) return '폭과 높이는 0보다 커야 합니다.';
  if (
    form.paddingTop < 0 ||
    form.paddingRight < 0 ||
    form.paddingBottom < 0 ||
    form.paddingLeft < 0
  ) {
    return '여백은 0 이상이어야 합니다.';
  }
  if (
    form.bleedTop < 0 ||
    form.bleedRight < 0 ||
    form.bleedBottom < 0 ||
    form.bleedLeft < 0
  ) {
    return '도련은 0 이상이어야 합니다.';
  }
  const editableWidth = form.width - form.paddingLeft - form.paddingRight;
  if (editableWidth <= 0) return '좌우 여백의 합이 용지 폭보다 큽니다.';
  if (form.columnCount < 1) return '단은 1개 이상이어야 합니다.';
  const totalGap = form.columnCount > 1 ? form.gap * (form.columnCount - 1) : 0;
  if (form.columnCount * 0.1 + totalGap > editableWidth) {
    return '단과 간격의 총 사용 폭이 편집 가능 폭을 초과합니다.';
  }
  return null;
};

const toDocumentSpec = (form: PaperSpecForm): DocumentSpec => ({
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
  columns: computeColumnWidths(form),
  gap: form.gap,
  spreadPages: 1,
  outputMode: 'spreads',
  paragraphStyle: {},
  textStyle: {},
});

type PaperSpecDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialSpec?: DocumentSpec | null;
  onSubmit: (spec: DocumentSpec) => void;
};

/**
 * Host-side paper specification dialog (preset, mm inputs, margins, bleed,
 * columns, and a live CSS-based trim/bleed/margin preview).
 *
 * Uses the shared `PAPER_SIZE_PRESETS` from `@publix/layout-editor` without
 * requiring editor fonts or engine preview resources.
 *
 * @param props - Dialog state and submit callback.
 * @returns The paper specification dialog element.
 * @throws This component does not throw.
 */
export const PaperSpecDialog = ({
  open,
  onOpenChange,
  initialSpec = null,
  onSubmit,
}: PaperSpecDialogProps): React.ReactElement => {
  const [form, setForm] = React.useState<PaperSpecForm>(initialForm);
  const [preset, setPreset] = React.useState<string>(() =>
    findPresetName(
      DEFAULT_DOCUMENT_SPEC_DEFAULTS.width,
      DEFAULT_DOCUMENT_SPEC_DEFAULTS.height,
    ),
  );

  React.useEffect(() => {
    if (!open) return;
    const next = initialSpec === null ? initialForm() : formFromSpec(initialSpec);
    setForm(next);
    setPreset(findPresetName(next.width, next.height));
  }, [open, initialSpec]);

  const patch = React.useCallback((next: Partial<PaperSpecForm>): void => {
    setForm((prev) => ({ ...prev, ...next }));
  }, []);

  const validationError = validateForm(form);
  const presetLabel =
    preset === CUSTOM_PRESET_VALUE
      ? '사용자 정의'
      : (() => {
          const match = PAPER_SIZE_PRESETS.find(([name]) => name === preset);
          return match ? `${match[0]} (${match[1]}×${match[2]})` : '사용자 정의';
        })();

  const handleConfirm = React.useCallback((): void => {
    if (validationError !== null) return;
    onSubmit(toDocumentSpec(form));
    onOpenChange(false);
  }, [form, validationError, onSubmit, onOpenChange]);

  const handlePresetChange = React.useCallback(
    (next: string | null): void => {
      const selected = next ?? CUSTOM_PRESET_VALUE;
      setPreset(selected);
      if (selected !== CUSTOM_PRESET_VALUE) {
        const match = PAPER_SIZE_PRESETS.find(([name]) => name === selected);
        if (match) patch({ width: match[1], height: match[2] });
      }
    },
    [patch],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent className="sm:max-w-4xl" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>문서 규격 설정</DialogTitle>
          <DialogDescription>
            용지 규격·여백·도련·단을 설정합니다. 확인하면 이 규격으로 문서 템플릿을 만듭니다.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-6 py-2">
          <div className="flex flex-col gap-4">
            <div className="grid gap-2">
              <Label htmlFor="paper-spec-preset">용지 규격</Label>
              <Select value={preset} onValueChange={handlePresetChange}>
                <SelectTrigger id="paper-spec-preset" className="w-full">
                  <SelectValue placeholder="용지 규격을 선택하세요">{presetLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {PAPER_SIZE_PRESETS.map(([name, width, height]) => (
                    <SelectItem key={name} value={name}>
                      {name} ({width}×{height})
                    </SelectItem>
                  ))}
                  <SelectItem value={CUSTOM_PRESET_VALUE}>사용자 정의</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="paper-spec-width">폭 (재단)</Label>
                <UnitInput
                  id="paper-spec-width"
                  value={form.width}
                  onChange={(event) => {
                    const width = Number(event.target.value);
                    patch({ width });
                    setPreset(findPresetName(width, form.height));
                  }}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="paper-spec-height">높이 (재단)</Label>
                <UnitInput
                  id="paper-spec-height"
                  value={form.height}
                  onChange={(event) => {
                    const height = Number(event.target.value);
                    patch({ height });
                    setPreset(findPresetName(form.width, height));
                  }}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                />
              </div>
            </div>

            <Separator />
            <div className="grid grid-cols-2 gap-4">
              {(
                [
                  ['paddingTop', '상단 여백', 'paper-spec-padding-top'],
                  ['paddingBottom', '하단 여백', 'paper-spec-padding-bottom'],
                  ['paddingLeft', '좌측 여백', 'paper-spec-padding-left'],
                  ['paddingRight', '우측 여백', 'paper-spec-padding-right'],
                ] as const
              ).map(([key, label, id]) => (
                <div key={key} className="grid gap-2">
                  <Label htmlFor={id}>{label}</Label>
                  <UnitInput
                    id={id}
                    value={form[key]}
                    onChange={(event) => patch({ [key]: Number(event.target.value) })}
                    unit="mm"
                    step={0.1}
                    min={0}
                    showStepButtons2
                  />
                </div>
              ))}
            </div>

            <Separator />
            <div className="grid grid-cols-2 gap-4">
              {(
                [
                  ['bleedTop', '상단 도련', 'paper-spec-bleed-top'],
                  ['bleedBottom', '하단 도련', 'paper-spec-bleed-bottom'],
                  ['bleedLeft', '좌측 도련', 'paper-spec-bleed-left'],
                  ['bleedRight', '우측 도련', 'paper-spec-bleed-right'],
                ] as const
              ).map(([key, label, id]) => (
                <div key={key} className="grid gap-2">
                  <Label htmlFor={id}>{label}</Label>
                  <UnitInput
                    id={id}
                    value={form[key]}
                    onChange={(event) => patch({ [key]: Number(event.target.value) })}
                    unit="mm"
                    step={0.1}
                    min={0}
                    showStepButtons2
                  />
                </div>
              ))}
            </div>

            <Separator />
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="paper-spec-columns">단 수</Label>
                <UnitInput
                  id="paper-spec-columns"
                  min={1}
                  max={12}
                  step={1}
                  value={form.columnCount}
                  onChange={(event) => {
                    const next = Math.max(1, Math.min(12, Number(event.target.value) || 1));
                    patch({ columnCount: next });
                  }}
                  showStepButtons2
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="paper-spec-gap">단 간격</Label>
                <UnitInput
                  id="paper-spec-gap"
                  value={form.gap}
                  onChange={(event) => patch({ gap: Number(event.target.value) })}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                />
              </div>
            </div>
          </div>

          <PaperSpecPreview spec={toDocumentSpec(form)} error={validationError} />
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
