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
} from '@publix/ui';
import type { DataMergeOptions, DataRecord } from 'layout-element/react';
import { useDataMerge } from './data-merge-context';

export type MergeDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 오버셋 리포트가 가능한지 (호스트가 폰트·색상 리소스를 주입했는지). */
  canReportOverset: boolean;
  onSubmit: (records: DataRecord[], options: DataMergeOptions, checkOverset: boolean) => void;
};

type RecordRangeMode = 'all' | 'single' | 'range';

/**
 * 병합 문서 생성 다이얼로그 (InDesign "Create Merged Document" 대응).
 *
 * 폼 상태(레코드 범위·오버셋 체크)만 보유하고, 실제 병합은 호출부가
 * `mergeDocumentData(getDocumentData(), recordsSubset, options)`로 수행한다.
 */
export const MergeDialog: React.FC<MergeDialogProps> = ({ open, onOpenChange, canReportOverset, onSubmit }) => {
  const { source, options } = useDataMerge();
  const recordCount = source?.records.length ?? 0;

  const [rangeMode, setRangeMode] = React.useState<RecordRangeMode>('all');
  const [singleIndex, setSingleIndex] = React.useState(0);
  const [rangeStart, setRangeStart] = React.useState(0);
  const [rangeEnd, setRangeEnd] = React.useState(0);
  const [checkOverset, setCheckOverset] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setRangeMode('all');
      setSingleIndex(0);
      setRangeStart(0);
      setRangeEnd(Math.max(0, recordCount - 1));
      setCheckOverset(false);
    }
  }, [open, recordCount]);

  const clampIndex = (value: number): number => Math.max(0, Math.min(recordCount - 1, Math.trunc(value)));

  const rangeModeItems = [
    { value: 'all', label: '모든 레코드' },
    { value: 'single', label: '단일 레코드' },
    { value: 'range', label: '레코드 범위' },
  ];

  const handleSubmit = (): void => {
    const records = source?.records ?? [];
    let subset: DataRecord[];
    if (rangeMode === 'single') {
      subset = records[clampIndex(singleIndex)] !== undefined ? [records[clampIndex(singleIndex)] as DataRecord] : [];
    } else if (rangeMode === 'range') {
      const start = Math.min(rangeStart, rangeEnd);
      const end = Math.max(rangeStart, rangeEnd);
      subset = records.slice(Math.max(0, start), Math.min(records.length, end + 1));
    } else {
      subset = records;
    }
    onSubmit(subset, options, checkOverset);
    onOpenChange(false);
  };

  const empty = recordCount === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>병합 문서 생성</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>병합할 레코드</Label>
            <Select
              value={rangeMode}
              onValueChange={(value): void => setRangeMode(value as RecordRangeMode)}
              items={rangeModeItems}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {rangeModeItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {rangeMode === 'single' && (
            <div className="space-y-2">
              <Label>레코드 번호 (1~{recordCount})</Label>
              <Input
                type="number"
                min={1}
                max={recordCount}
                step={1}
                value={singleIndex + 1}
                onChange={(e): void => {
                  const value = Number.parseInt(e.target.value, 10);
                  if (Number.isFinite(value) && value >= 1) setSingleIndex(clampIndex(value - 1));
                }}
              />
            </div>
          )}

          {rangeMode === 'range' && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>시작 (1~{recordCount})</Label>
                <Input
                  type="number"
                  min={1}
                  max={recordCount}
                  step={1}
                  value={rangeStart + 1}
                  onChange={(e): void => {
                    const value = Number.parseInt(e.target.value, 10);
                    if (Number.isFinite(value) && value >= 1) setRangeStart(clampIndex(value - 1));
                  }}
                />
              </div>
              <div className="space-y-2">
                <Label>끝 (1~{recordCount})</Label>
                <Input
                  type="number"
                  min={1}
                  max={recordCount}
                  step={1}
                  value={rangeEnd + 1}
                  onChange={(e): void => {
                    const value = Number.parseInt(e.target.value, 10);
                    if (Number.isFinite(value) && value >= 1) setRangeEnd(clampIndex(value - 1));
                  }}
                />
              </div>
            </div>
          )}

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

          {empty && <p className="text-sm text-muted-foreground">병합할 레코드가 없습니다.</p>}
        </div>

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
