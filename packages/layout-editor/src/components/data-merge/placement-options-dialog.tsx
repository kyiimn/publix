import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@publix/ui';
import { useDataMerge } from './data-merge-context';
import {
  PlacementRecordFields,
  RemoveBlankLinesSwitch,
  toDataMergeOptions,
  toDraftPlacementOptions,
  type DraftPlacementOptions,
} from './data-merge-options-fields';

export type PlacementOptionsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * 콘텐츠 배치 옵션 다이얼로그 (InDesign "Content Placement Options" 대응).
 *
 * 병합 세션의 기본 배치 옵션(`recordsPerPage`/타일 열·간격/빈 줄 제거)을 편집한다.
 * 편집 결과는 `useDataMerge().options`에 반영되어 이후 병합 실행에서 사용된다.
 *
 * @param props - 다이얼로그 열림 상태
 * @param props.open - 열림 여부
 * @param props.onOpenChange - 열림 상태 변경 핸들러
 * @returns 배치 옵션 다이얼로그
 * @throws `DataMergeProvider` 밖에서 렌더하면 `useDataMerge`가 throw한다
 */
export const PlacementOptionsDialog: React.FC<PlacementOptionsDialogProps> = ({ open, onOpenChange }) => {
  const { options, setOptions } = useDataMerge();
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
          <DialogTitle>배치 옵션</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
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
