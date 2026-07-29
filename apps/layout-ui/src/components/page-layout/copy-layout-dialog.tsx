import * as React from 'react';
import type { EditionResponse } from '@paper-gen/dto';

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
import { useSelectDefault } from '@/hooks/use-select-default';

type CopyLayoutDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editions: EditionResponse[];
  currentEditionUid: string;
  onConfirm: (targetEditionUid: string) => void;
};

function CopyLayoutDialog({
  open,
  onOpenChange,
  editions,
  currentEditionUid,
  onConfirm,
}: CopyLayoutDialogProps): React.ReactElement {
  const available = editions.filter((e) => e.uid !== currentEditionUid);
  const [selectedUid, setSelectedUid] = React.useState<string>('');
  useSelectDefault(selectedUid, setSelectedUid, available.map((e) => ({ value: e.uid })));

  React.useEffect(() => {
    if (!open) {
      setSelectedUid('');
      return;
    }
  }, [open]);

  const handleSubmit = (): void => {
    if (!selectedUid) return;
    onConfirm(selectedUid);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>개판</DialogTitle>
          <DialogDescription>
            현재 지면을 다른 판으로 복사합니다. 대상 판을 선택하세요.
          </DialogDescription>
        </DialogHeader>
        {available.length === 0 ? (
          <div className="py-4 text-sm text-muted-foreground">
            복사할 수 있는 다른 판이 없습니다.
          </div>
        ) : (
          <div className="grid gap-2">
            <Label htmlFor="targetEdition">대상 판</Label>
            <Select value={selectedUid} onValueChange={(value): void => setSelectedUid(value ?? '')}>
              <SelectTrigger id="targetEdition" className="w-full">
                <SelectValue placeholder="판을 선택하세요">
                  {selectedUid ? (available.find((e) => e.uid === selectedUid)?.name ?? '판을 선택하세요') : '판을 선택하세요'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {available.map((e) => (
                  <SelectItem key={e.uid} value={e.uid}>
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button onClick={handleSubmit} disabled={!selectedUid || available.length === 0}>
            확인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { CopyLayoutDialog };