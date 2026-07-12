import * as React from 'react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

type PageTemplateInfoDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  uid?: string | null;
  title: string;
  onTitleChange: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  fieldErrors: Record<string, string[]>;
  submitting: boolean;
  canSave?: boolean;
  onSave?: () => Promise<void>;
};

export function PageTemplateInfoDialog({
  open,
  onOpenChange,
  uid,
  title,
  onTitleChange,
  description,
  onDescriptionChange,
  fieldErrors,
  submitting,
  canSave = true,
  onSave,
}: PageTemplateInfoDialogProps): React.ReactElement {
  const handleSave = React.useCallback(async () => {
    if (!onSave) return;
    await onSave();
  }, [onSave]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>템플릿 정보</DialogTitle>
          <DialogDescription>템플릿의 UID, 이름, 설명을 확인하고 수정합니다.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          {uid && (
            <div className="grid gap-2">
              <Label htmlFor="template-info-uid">UID</Label>
              <Input id="template-info-uid" value={uid} readOnly disabled />
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor="template-info-title">
              이름 <span className="text-destructive">*</span>
            </Label>
            <Input
              id="template-info-title"
              value={title}
              onChange={(event) => onTitleChange(event.target.value)}
              placeholder="템플릿 이름을 입력하세요"
              aria-invalid={fieldErrors.title !== undefined ? 'true' : 'false'}
            />
            {fieldErrors.title && <p className="text-sm text-destructive">{fieldErrors.title.join(', ')}</p>}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="template-info-description">설명</Label>
            <Textarea
              id="template-info-description"
              value={description}
              onChange={(event) => onDescriptionChange(event.target.value)}
              placeholder="설명을 입력하세요"
              rows={3}
              aria-invalid={fieldErrors.description !== undefined ? 'true' : 'false'}
            />
            {fieldErrors.description && <p className="text-sm text-destructive">{fieldErrors.description.join(', ')}</p>}
          </div>
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          {canSave && (
            <Button type="button" onClick={handleSave} disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
