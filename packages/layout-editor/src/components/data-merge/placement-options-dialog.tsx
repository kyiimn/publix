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
import type { DataMergeOptions } from 'layout-element/react';
import { useDataMerge } from './data-merge-context';

export type PlacementOptionsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

type DraftOptions = {
  recordsPerPageMode: 'single' | 'tiled';
  recordsPerPage: number;
  tileColumns: number;
  tileSpacing: number;
  removeBlankLines: boolean;
};

const toDraft = (options: DataMergeOptions): DraftOptions => ({
  recordsPerPageMode: options.recordsPerPage === 'single' || options.recordsPerPage === undefined ? 'single' : 'tiled',
  recordsPerPage: typeof options.recordsPerPage === 'number' ? options.recordsPerPage : 1,
  tileColumns: options.tileColumns ?? 1,
  tileSpacing: options.tileSpacing ?? 0,
  removeBlankLines: options.removeBlankLines ?? false,
});

const toOptions = (draft: DraftOptions): DataMergeOptions => {
  const recordsPerPage = draft.recordsPerPageMode === 'single' ? ('single' as const) : draft.recordsPerPage;
  return {
    recordsPerPage,
    ...(draft.recordsPerPageMode === 'tiled' && { tileColumns: draft.tileColumns }),
    ...(draft.recordsPerPageMode === 'tiled' && { tileSpacing: draft.tileSpacing }),
    removeBlankLines: draft.removeBlankLines,
  };
};

/**
 * 콘텐츠 배치 옵션 다이얼로그 (InDesign "Content Placement Options" 대응).
 *
 * 병합 세션의 기본 배치 옵션(`recordsPerPage`/타일 열·간격/빈 줄 제거)을 편집한다.
 * 편집 결과는 `useDataMerge().options`에 반영되어 이후 병합 실행에서 사용된다.
 */
export const PlacementOptionsDialog: React.FC<PlacementOptionsDialogProps> = ({ open, onOpenChange }) => {
  const { options, setOptions } = useDataMerge();
  const [draft, setDraft] = React.useState<DraftOptions>(toDraft(options));

  React.useEffect(() => {
    if (open) setDraft(toDraft(options));
  }, [open, options]);

  const handleApply = (): void => {
    setOptions(toOptions(draft));
    onOpenChange(false);
  };

  const recordsPerPageItems = [
    { value: 'single', label: '레코드당 문서 1벌 (단일)' },
    { value: 'tiled', label: '페이지당 N 레코드 (타일)' },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>배치 옵션</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>레코드당 페이지</Label>
            <Select
              value={draft.recordsPerPageMode}
              onValueChange={(value): void =>
                setDraft((prev) => ({ ...prev, recordsPerPageMode: value === 'tiled' ? 'tiled' : 'single' }))
              }
              items={recordsPerPageItems}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {recordsPerPageItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {draft.recordsPerPageMode === 'tiled' && (
            <>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>페이지당 레코드 수</Label>
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    value={draft.recordsPerPage}
                    onChange={(e): void => {
                      const value = Number.parseInt(e.target.value, 10);
                      if (Number.isFinite(value) && value >= 1) {
                        setDraft((prev) => ({ ...prev, recordsPerPage: value }));
                      }
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <Label>타일 열 수</Label>
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    value={draft.tileColumns}
                    onChange={(e): void => {
                      const value = Number.parseInt(e.target.value, 10);
                      if (Number.isFinite(value) && value >= 1) {
                        setDraft((prev) => ({ ...prev, tileColumns: value }));
                      }
                    }}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>타일 간격 (mm)</Label>
                <Input
                  type="number"
                  min={0}
                  step={0.1}
                  value={draft.tileSpacing}
                  onChange={(e): void => {
                    const value = Number.parseFloat(e.target.value);
                    if (Number.isFinite(value) && value >= 0) {
                      setDraft((prev) => ({ ...prev, tileSpacing: value }));
                    }
                  }}
                />
              </div>
            </>
          )}

          <div className="flex items-center justify-between">
            <Label htmlFor="data-merge-remove-blank-lines">빈 필드 줄 제거</Label>
            <Switch
              id="data-merge-remove-blank-lines"
              checked={draft.removeBlankLines}
              onCheckedChange={(checked): void => setDraft((prev) => ({ ...prev, removeBlankLines: checked }))}
            />
          </div>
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
