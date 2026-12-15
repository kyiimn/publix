import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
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
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@publix/ui';
import type { DataMergeOptions, DataRecord } from 'layout-element/react';
import { useDataMerge } from './data-merge-context';
import {
  PlacementRecordFields,
  RemoveBlankLinesSwitch,
  toDataMergeOptions,
  toDraftPlacementOptions,
  type DraftPlacementOptions,
} from './data-merge-options-fields';

export type MergeDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 오버셋 리포트가 가능한지 (호스트가 폰트·색상 리소스를 주입했는지). */
  canReportOverset: boolean;
  /**
   * 병합 제출 핸들러 — 호출부가 `mergeDocumentData`를 실행한 결과를 알린다.
   *
   * @param records - 병합할 레코드 (레코드 범위 선택이 반영된 부분집합)
   * @param options - 레코드당 페이지·빈 줄 제거 등 병합 옵션
   * @param checkOverset - 병합 후 오버셋 리포트 생성 여부
   * @returns 병합에 실패했을 때 사용자에게 보여줄 메시지. 성공하면 `null`이며 다이얼로그가 닫힌다
   */
  onSubmit: (records: DataRecord[], options: DataMergeOptions, checkOverset: boolean) => string | null;
};

type RecordRangeMode = 'all' | 'single' | 'range';

type RecordRangeInputs = {
  single: string;
  start: string;
  end: string;
};

const RECORD_RANGE_ITEMS = [
  { value: 'all', label: '모든 레코드' },
  { value: 'single', label: '단일 레코드' },
  { value: 'range', label: '레코드 범위' },
];

const FIRST_RECORD_NUMBER = 1;

/**
 * 1부터 시작하는 레코드 번호 입력을 0부터 시작하는 인덱스로 변환한다.
 *
 * @param raw - 레코드 번호 입력 문자열
 * @param fallbackNumber - 숫자로 해석할 수 없을 때 쓰는 레코드 번호 (1부터 시작)
 * @param recordCount - 전체 레코드 수. 0이면 항상 0을 반환한다
 * @returns 레코드 범위 `[0, recordCount - 1]`로 잘라낸 0부터 시작하는 인덱스
 * @throws 없음
 *
 * @example
 * ```ts
 * parseIndexInput('2', 1, 3); // 1
 * parseIndexInput('99', 1, 3); // 2
 * parseIndexInput('', 3, 3); // 2
 * ```
 */
const parseIndexInput = (raw: string, fallbackNumber: number, recordCount: number): number => {
  const parsed = Number.parseInt(raw.trim(), 10);
  const oneBased = Number.isFinite(parsed) ? parsed : fallbackNumber;
  if (recordCount <= 0) return 0;
  return Math.max(0, Math.min(recordCount - 1, Math.trunc(oneBased) - FIRST_RECORD_NUMBER));
};

/**
 * 선택 값이 레코드 범위 모드인지 판정한다.
 *
 * @param value - 셀렉트에서 전달된 선택 값
 * @returns 유효한 레코드 범위 모드이면 `true`
 * @throws 없음
 */
const isRecordRangeMode = (value: string): value is RecordRangeMode =>
  RECORD_RANGE_ITEMS.some((item) => item.value === value);

/**
 * 레코드 범위 모드에 맞는 병합 대상 레코드를 고른다. 단일·범위 모드의 번호는 1부터 시작하며
 * 범위의 시작·끝이 뒤집혀 있으면 교환해 사이의 레코드를 모두 포함한다.
 *
 * @param mode - 레코드 범위 모드
 * @param inputs - 단일·범위 모드의 번호 입력 문자열
 * @param records - 전체 레코드
 * @returns 병합 대상 레코드의 새 배열
 * @throws 없음
 */
const selectMergeRecords = (mode: RecordRangeMode, inputs: RecordRangeInputs, records: DataRecord[]): DataRecord[] => {
  if (mode === 'all') return records;
  if (mode === 'single') {
    const record = records[parseIndexInput(inputs.single, FIRST_RECORD_NUMBER, records.length)];
    return record === undefined ? [] : [record];
  }
  const startIndex = parseIndexInput(inputs.start, FIRST_RECORD_NUMBER, records.length);
  const endIndex = parseIndexInput(inputs.end, records.length, records.length);
  const start = Math.min(startIndex, endIndex);
  const end = Math.max(startIndex, endIndex);
  return records.slice(start, end + 1);
};

/**
 * 병합 문서 생성 다이얼로그 (InDesign "Create Merged Document" 대응).
 *
 * Records / Options 탭에서 레코드 범위·배치 옵션·빈 줄 제거·오버셋 체크를 설정하고,
 * 실제 병합은 호출부가 `mergeDocumentData(getDocumentData(), recordsSubset, options)`로 수행한다.
 * 병합에 실패하면 호출부가 돌려준 메시지를 보여 주고 다이얼로그를 열어 둔다.
 *
 * @param props - 다이얼로그 열림 상태와 병합 제출 핸들러
 * @returns 다이얼로그 엘리먼트
 * @throws `DataMergeProvider` 밖에서 렌더하면 `useDataMerge`가 throw한다
 */
export const MergeDialog: React.FC<MergeDialogProps> = ({ open, onOpenChange, canReportOverset, onSubmit }) => {
  const { source, options } = useDataMerge();
  const recordCount = source?.records.length ?? 0;

  const [rangeMode, setRangeMode] = React.useState<RecordRangeMode>('all');
  const [rangeInputs, setRangeInputs] = React.useState<RecordRangeInputs>({
    single: String(FIRST_RECORD_NUMBER),
    start: String(FIRST_RECORD_NUMBER),
    end: String(FIRST_RECORD_NUMBER),
  });
  const [placementDraft, setPlacementDraft] = React.useState<DraftPlacementOptions>(() =>
    toDraftPlacementOptions(options),
  );
  const [checkOverset, setCheckOverset] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setRangeMode('all');
    setRangeInputs({
      single: String(FIRST_RECORD_NUMBER),
      start: String(FIRST_RECORD_NUMBER),
      end: String(Math.max(FIRST_RECORD_NUMBER, recordCount)),
    });
    setPlacementDraft(toDraftPlacementOptions(options));
    setCheckOverset(false);
    setSubmitError(null);
  }, [open, recordCount, options]);

  const setRangeInput = (key: keyof RecordRangeInputs, value: string): void => {
    setRangeInputs((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = (): void => {
    const records = source?.records ?? [];
    const error = onSubmit(selectMergeRecords(rangeMode, rangeInputs, records), toDataMergeOptions(placementDraft), checkOverset);
    if (error !== null) {
      setSubmitError(error);
      return;
    }
    onOpenChange(false);
  };

  const empty = recordCount === 0;
  const lastRecordNumber = Math.max(FIRST_RECORD_NUMBER, recordCount);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>병합 문서 생성</DialogTitle>
        </DialogHeader>

        <Tabs defaultValue="records">
          <TabsList className="w-full">
            <TabsTrigger value="records" className="flex-1">
              레코드 (Records)
            </TabsTrigger>
            <TabsTrigger value="options" className="flex-1">
              옵션 (Options)
            </TabsTrigger>
          </TabsList>

          <TabsContent value="records" className="space-y-4 pt-2">
            <div className="space-y-2">
              <Label>병합할 레코드</Label>
              <Select
                value={rangeMode}
                onValueChange={(value): void => {
                  if (value !== null && isRecordRangeMode(value)) setRangeMode(value);
                }}
                items={RECORD_RANGE_ITEMS}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RECORD_RANGE_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {rangeMode === 'single' && (
              <div className="space-y-2">
                <Label htmlFor="data-merge-single-index">레코드 번호 (1~{lastRecordNumber})</Label>
                <Input
                  id="data-merge-single-index"
                  type="number"
                  min={FIRST_RECORD_NUMBER}
                  max={recordCount}
                  step={1}
                  value={rangeInputs.single}
                  onChange={(e): void => setRangeInput('single', e.target.value)}
                />
              </div>
            )}

            {rangeMode === 'range' && (
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="data-merge-range-start">시작 (1~{lastRecordNumber})</Label>
                  <Input
                    id="data-merge-range-start"
                    type="number"
                    min={FIRST_RECORD_NUMBER}
                    max={recordCount}
                    step={1}
                    value={rangeInputs.start}
                    onChange={(e): void => setRangeInput('start', e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="data-merge-range-end">끝 (1~{lastRecordNumber})</Label>
                  <Input
                    id="data-merge-range-end"
                    type="number"
                    min={FIRST_RECORD_NUMBER}
                    max={recordCount}
                    step={1}
                    value={rangeInputs.end}
                    onChange={(e): void => setRangeInput('end', e.target.value)}
                  />
                </div>
              </div>
            )}

            <PlacementRecordFields draft={placementDraft} onChange={setPlacementDraft} />

            {empty && <p className="text-sm text-muted-foreground">병합할 레코드가 없습니다.</p>}
          </TabsContent>

          <TabsContent value="options" className="space-y-4 pt-2">
            <RemoveBlankLinesSwitch
              id="data-merge-dialog-remove-blank-lines"
              checked={placementDraft.removeBlankLines}
              onCheckedChange={(checked): void =>
                setPlacementDraft((prev) => ({ ...prev, removeBlankLines: checked }))
              }
            />

            {canReportOverset && (
              <div className="flex items-center justify-between">
                <Label htmlFor="data-merge-check-overset">병합 후 오버셋 리포트 생성</Label>
                <Switch
                  id="data-merge-check-overset"
                  checked={checkOverset}
                  onCheckedChange={setCheckOverset}
                />
              </div>
            )}
          </TabsContent>
        </Tabs>

        {submitError !== null && (
          <p role="alert" className="text-sm text-destructive">
            {submitError}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button disabled={empty} onClick={handleSubmit}>
            병합
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
