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
import type { IndexKoreanSortMode } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';

export type IndexSortOptionsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentMode?: IndexKoreanSortMode;
};

const MODE_OPTIONS: readonly { value: IndexKoreanSortMode; label: string }[] = [
  { value: 'consonant', label: '자음순 (ㄱ..ㅎ)' },
  { value: 'consonantPlusVowel', label: '자음+모음순 (가..하)' },
];

export const IndexSortOptionsDialog: React.FC<IndexSortOptionsDialogProps> = ({
  open,
  onOpenChange,
  currentMode,
}) => {
  const editManager = useEditManagerContext();
  const [mode, setMode] = React.useState<IndexKoreanSortMode>(currentMode ?? 'consonant');

  React.useEffect(() => {
    if (open) setMode(currentMode ?? 'consonant');
  }, [open, currentMode]);

  const handleApply = (): void => {
    editManager?.setIndexSortMode(mode);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[360px]">
        <DialogHeader>
          <DialogTitle>정렬 옵션</DialogTitle>
        </DialogHeader>
        <div className="space-y-2 py-2 text-xs">
          <Label className="text-xs">한글 정렬 모드</Label>
          <Select
            value={mode}
            items={MODE_OPTIONS}
            onValueChange={(v) => setMode(v as IndexKoreanSortMode)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button size="sm" onClick={handleApply}>
            적용
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
