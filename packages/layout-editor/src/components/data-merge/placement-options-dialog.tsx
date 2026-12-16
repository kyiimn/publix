import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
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
import { useDataMerge, type DelimiterOption } from './data-merge-context';
import {
  PlacementRecordFields,
  RemoveBlankLinesSwitch,
  toDataMergeOptions,
  toDraftPlacementOptions,
  type DraftPlacementOptions,
} from './data-merge-options-fields';

const DELIMITER_OPTIONS: ReadonlyArray<{ value: DelimiterOption; label: string }> = [
  { value: 'auto', label: '자동' },
  { value: ',', label: '쉼표 (,)' },
  { value: '\t', label: '탭 (Tab)' },
  { value: ';', label: '세미콜론 (;)' },
];

const isDelimiterOption = (value: string): value is DelimiterOption =>
  DELIMITER_OPTIONS.some((item) => item.value === value);

export type DataMergeOptionsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 로컬 CSV 모드(호스트 `onSelectDataSource` 미주입)에서만 구분자 섹션을 노출한다. */
  showDelimiter?: boolean;
};

/**
 * 데이터 병합 옵션 다이얼로그.
 *
 * 병합 세션의 기본 배치 옵션(`recordsPerPage`/타일 열·간격/빈 줄 제거)과
 * 로컬 CSV 구분자(`auto`/쉼표/탭/세미콜론)를 편집한다.
 * 배치 옵션은 `useDataMerge().options`, 구분자는 `useDataMerge().delimiter`에
 * 반영되어 이후 병합 실행에서 사용된다.
 *
 * @param props - 다이얼로그 열림 상태
 * @param props.open - 열림 여부
 * @param props.onOpenChange - 열림 상태 변경 핸들러
 * @param props.showDelimiter - 구분자 섹션 노출 여부 (로컬 CSV 모드)
 * @returns 데이터 병합 옵션 다이얼로그
 * @throws `DataMergeProvider` 밖에서 렌더하면 `useDataMerge`가 throw한다
 */
export const DataMergeOptionsDialog: React.FC<DataMergeOptionsDialogProps> = ({
  open,
  onOpenChange,
  showDelimiter = false,
}) => {
  const { options, setOptions, delimiter, setDelimiter } = useDataMerge();
  const [draft, setDraft] = React.useState<DraftPlacementOptions>(() => toDraftPlacementOptions(options));

  React.useEffect(() => {
    if (open) setDraft(toDraftPlacementOptions(options));
  }, [open, options]);

  /**
   * 초안을 병합 옵션으로 확정해 세션에 저장하고 다이얼로그를 닫는다.
   *
   * @returns 없음
   * @throws 없음
   */
  const handleApply = (): void => {
    setOptions(toDataMergeOptions(draft));
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>데이터 병합 옵션</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {showDelimiter && (
            <div className="space-y-2">
              <Label>CSV 구분자</Label>
              <Select
                value={delimiter}
                onValueChange={(value): void => {
                  if (value !== null && isDelimiterOption(value)) setDelimiter(value);
                }}
                items={DELIMITER_OPTIONS}
              >
                <SelectTrigger aria-label="CSV 구분자">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DELIMITER_OPTIONS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <PlacementRecordFields draft={draft} onChange={setDraft} />
          <RemoveBlankLinesSwitch
            id="data-merge-remove-blank-lines"
            checked={draft.removeBlankLines}
            onCheckedChange={(checked): void => setDraft((prev) => ({ ...prev, removeBlankLines: checked }))}
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button onClick={handleApply}>적용</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
