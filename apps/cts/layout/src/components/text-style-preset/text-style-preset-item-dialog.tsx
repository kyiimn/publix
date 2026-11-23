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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
  Separator,
} from '@publix/ui';
import { useUnits } from '@publix/layout-editor';
import { DEFAULT_FONT_SIZE } from 'layout-element/react';
import {
  type StyleEntry,
  type StyleEntryGroup,
  type StyleEntryDefinition,
  type LineGapEntryValue,
  getDefinitionsByGroup,
  getEntrySelectOptions,
  useEntryDisplayValue,
} from './text-style-preset-entries';
import type { FontOption, ColorOption } from '@publix/layout-editor';

interface TextStylePresetItemDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (entry: StyleEntry) => void;
  fontOptions: FontOption[];
  colorOptions: ColorOption[];
  /** 스타일 종류 — CHARACTER일 때 'text-frame' 구분을 숨긴다. */
  styleType?: 'PARAGRAPH' | 'CHARACTER';
  /** 다이얼로그가 열릴 때 폼 초기값으로 복원할 기존 항목 (편집 시). undefined면 새 항목 추가 */
  initial?: StyleEntry | undefined;
  /** 이미 리스트에 추가된 항목들 — 중복 항목 방지용 */
  existingEntries?: StyleEntry[];
}

/**
 * 스타일 프리셋 리스트에 항목을 추가/편집하는 다이얼로그.
 * `구분(텍스트/문단) → 항목(Select) → 값(항목별 Select/UnitInput)` 3단 구성.
 *
 * @param props - 다이얼로그 props
 * @returns 다이얼로그 엘리먼트
 * @throws 이 컴포넌트는 예외를 발생시키지 않습니다 (onSubmit 오류는 부모에서 처리).
 *
 * @example
 * <TextStylePresetItemDialog
 *   open={itemDialogOpen}
 *   onOpenChange={setItemDialogOpen}
 *   onSubmit={(entry) => { setEntries((prev) => [...prev, entry]); setItemDialogOpen(false); }}
 *   fontOptions={fontOptions}
 *   colorOptions={colorOptions}
 *   existingEntries={entries}
 * />
 */
export function TextStylePresetItemDialog({
  open,
  onOpenChange,
  onSubmit,
  fontOptions,
  colorOptions,
  styleType = 'PARAGRAPH',
  initial,
  existingEntries = [],
}: TextStylePresetItemDialogProps): React.ReactElement {
  const [group, setGroup] = React.useState<StyleEntryGroup>('text');
  const [entryKey, setEntryKey] = React.useState<string>('');
  const [value, setValue] = React.useState<unknown>(undefined);

  const groupDefinitions = getDefinitionsByGroup(group);
  const definition = groupDefinitions.find((d) => d.key === entryKey);
  const selectOptions = definition !== undefined ? getEntrySelectOptions(definition, { fontOptions, colorOptions }) : [];
  const formatDisplay = useEntryDisplayValue(existingEntries);

  const availableDefinitions = groupDefinitions.filter((d) =>
    d.key === initial?.key || !existingEntries.some((e) => e.group === d.group && e.key === d.key),
  );

  // 다이얼로그가 열릴 때 초기 상태 복원
  React.useEffect(() => {
    if (!open) return;
    if (initial) {
      setGroup(initial.group);
      setEntryKey(initial.key);
      setValue(initial.value);
    } else {
      setGroup('text');
      setEntryKey('');
      setValue(undefined);
    }
  }, [open, initial]);

  const handleGroupChange = React.useCallback((next: StyleEntryGroup): void => {
    setGroup(next);
    setEntryKey('');
    setValue(undefined);
  }, []);

  /**
   * 항목 선택 시 해당 항목의 기본값을 값 필드에 채운다.
   * 정적 옵션 select는 옵션 값, number는 정의된 defaultValue(엔진 저장값 스케일),
   * 폰트/색상처럼 옵션이 런타임에 로드되는 항목은 첫 번째 옵션을 사용한다.
   */
  const handleEntryChange = React.useCallback((key: string): void => {
    setEntryKey(key);
    const def = groupDefinitions.find((d) => d.key === key);
    if (def === undefined) {
      setValue(undefined);
      return;
    }
    if (def.defaultValue !== undefined) {
      setValue(def.defaultValue);
      return;
    }
    if (def.control === 'select' && def.options !== undefined) {
      const opts = getEntrySelectOptions(def, { fontOptions, colorOptions });
      const first = opts[0]?.value;
      if (first !== undefined) {
        setValue(first);
        return;
      }
    }
    setValue(undefined);
  }, [groupDefinitions, fontOptions, colorOptions]);

  const handleConfirm = React.useCallback((): void => {
    if (definition === undefined || value === undefined || value === '') return;
    onSubmit({ group: definition.group, key: definition.key, value });
    onOpenChange(false);
  }, [definition, value, onSubmit, onOpenChange]);

  const renderValueControl = (): React.ReactElement => {
    if (definition === undefined) {
      return <div className="text-sm text-muted-foreground py-2">항목을 선택하세요</div>;
    }
    if (definition.control === 'select') {
      return (
        <Select
          value={value != null ? String(value) : ''}
          onValueChange={(v) => setValue(v ?? undefined)}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="값을 선택하세요">
              {value != null && value !== '' ? formatDisplay(definition, value) : '값을 선택하세요'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {selectOptions.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }
    if (definition.key === 'lineGap') {
      const pair = typeof value === 'object' && value !== null
        ? (value as LineGapEntryValue)
        : { lineGap: Number(value), lineGapMode: 'ratio' as const };
      return (
        <LineGapDialogValue
          initial={pair}
          onCommit={(next) => setValue(next)}
        />
      );
    }
    const styleValue = value != null && !Number.isNaN(Number(value)) ? Number(value) : null;
    return (
      <UnitInputDialogValue
        definition={definition}
        styleValue={styleValue}
        onCommit={(styleValue) => setValue(styleValue)}
      />
    );
  };

  const canConfirm = definition !== undefined && value !== undefined && value !== '';
  const isEditMode = initial !== undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{isEditMode ? '스타일 항목 편집' : '스타일 항목 추가'}</DialogTitle>
          <DialogDescription>
            {isEditMode ? '값을 수정합니다.' : '구분과 항목을 선택하고 값을 입력합니다.'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="entry-group">구분</Label>
            <Select value={group} onValueChange={(v) => { if (v === 'text' || v === 'text-frame') handleGroupChange(v); }} disabled={isEditMode}>
              <SelectTrigger id="entry-group" className="w-full">
                <SelectValue>
                  {group === 'text' ? '텍스트 스타일' : '문단 스타일'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="text">텍스트 스타일</SelectItem>
                {styleType !== 'CHARACTER' && (
                  <SelectItem value="text-frame">문단 스타일</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>
          <Separator />
          <div className="grid gap-2">
            <Label htmlFor="entry-key">항목</Label>
            <Select value={definition?.key ?? ''} onValueChange={(v) => { handleEntryChange(v ?? ''); }} disabled={isEditMode}>
              <SelectTrigger id="entry-key" className="w-full">
                <SelectValue placeholder="항목을 선택하세요">
                  {definition?.label ?? '항목을 선택하세요'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {availableDefinitions.map((d) => (
                  <SelectItem key={d.key} value={d.key}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="entry-value">값</Label>
            {renderValueControl()}
          </div>
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button onClick={handleConfirm} disabled={!canConfirm}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 숫자 입력 값 컨트롤 — 업체 단위 설정(useUnits)으로 UI↔엔진 값 변환을 수행한다. */
function UnitInputDialogValue({
  definition,
  styleValue,
  onCommit,
}: {
  definition: StyleEntryDefinition;
  styleValue: number | null;
  onCommit: (styleValue: number | undefined) => void;
}): React.ReactElement {
  const { fontSizeToUi, fontSizeToStyle, letterSpacingToUi, letterSpacingToStyle, labels } = useUnits();

  const unitLabel = definition.key === 'fontSize'
    ? labels.fontSize
    : definition.key === 'letterSpacing'
      ? labels.letterSpacing
      : definition.numberInput?.unitKind === 'mm'
        ? 'mm'
        : '%';

  const displayValue = React.useMemo<number | null>(() => {
    if (styleValue === null) return null;
    if (definition.key === 'fontSize') return fontSizeToUi(styleValue);
    if (definition.key === 'letterSpacing') return letterSpacingToUi(styleValue);
    if (definition.numberInput?.unitKind === undefined) return styleValue * 100;
    return styleValue;
  }, [definition, styleValue, fontSizeToUi, letterSpacingToUi]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const raw = e.target.value;
    if (raw === '') {
      onCommit(undefined);
      return;
    }
    const uiNum = Number(raw);
    if (Number.isNaN(uiNum)) return;
    let styleValue: number;
    if (definition.key === 'fontSize') {
      styleValue = Math.max(1, fontSizeToStyle(uiNum));
    } else if (definition.key === 'letterSpacing') {
      styleValue = letterSpacingToStyle(uiNum);
    } else if (definition.numberInput?.unitKind === 'mm') {
      const min = definition.numberInput?.min ?? Number.NEGATIVE_INFINITY;
      const max = definition.numberInput?.max ?? Number.POSITIVE_INFINITY;
      styleValue = Math.max(min, Math.min(max, uiNum));
    } else {
      const min = definition.numberInput?.min ?? Number.NEGATIVE_INFINITY;
      const max = definition.numberInput?.max ?? Number.POSITIVE_INFINITY;
      styleValue = Math.max(min, Math.min(max, uiNum)) / 100;
    }
    onCommit(styleValue);
  };

  return (
    <UnitInput
      value={displayValue}
      onChange={handleChange}
      unit={unitLabel}
      step={definition.numberInput?.step ?? 1}
      min={definition.key === 'fontSize' ? 1 : definition.numberInput?.min}
      max={definition.key === 'fontSize' ? 72 : definition.numberInput?.max}
      maxDecimalDigits={2}
      showStepButtons2
    />
  );
}

/**
 * 행간 값 컨트롤 — `lineGap`과 `lineGapMode`를 한 세트로 편집한다.
 *
 * 업체 단위 설정(`useUnits`)에 따라 표시 단위가 결정되며, TextStylePanel과
 * 동일한 규칙을 따른다: 고정 계열 단위(H·pt·mm)로 입력하면 모드가 `'fixed'`로
 * 전환되고, `%` 단위면 `'ratio'`(배율)로 해석된다. 입력이 비면 쌍 전체가
 * 해제된다(undefined 커밋).
 *
 * @param props - initial: 엔진 저장값 쌍, onCommit: 변경된 쌍 커밋
 * @returns UnitInput 엘리먼트
 * @throws 이 컴포넌트는 예외를 발생시키지 않습니다.
 */
function LineGapDialogValue({
  initial,
  onCommit,
}: {
  initial: LineGapEntryValue;
  onCommit: (pair: LineGapEntryValue | undefined) => void;
}): React.ReactElement {
  const { lineGapToUi, lineGapToStyle, labels } = useUnits();

  const displayValue = React.useMemo<number | null>(
    () => lineGapToUi(initial.lineGap, initial.lineGapMode, DEFAULT_FONT_SIZE),
    [initial, lineGapToUi],
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const raw = e.target.value;
    if (raw === '') {
      onCommit(undefined);
      return;
    }
    const uiNum = Number(raw);
    if (Number.isNaN(uiNum)) return;
    onCommit(lineGapToStyle(uiNum));
  };

  return (
    <UnitInput
      value={displayValue}
      onChange={handleChange}
      unit={labels.lineGap}
      step={1}
      maxDecimalDigits={2}
      showStepButtons2
    />
  );
}