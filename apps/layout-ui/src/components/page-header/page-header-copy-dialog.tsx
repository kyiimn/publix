import * as React from 'react';
import { Copy } from 'lucide-react';
import type { PageHeaderResponse } from '@paper-gen/dto';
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

/**
 * Props for {@link PageHeaderCopyDialog}.
 */
export interface PageHeaderCopyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: PageHeaderResponse | null;
  onCopy: (sourceUid: string, name: string, description: string | null) => Promise<void>;
}

/**
 * Dialog for copying a page header with editable name and description.
 * Pre-fills the name with the source name appended " (사본)" and the
 * description with the source description. The user can modify both before
 * confirming the copy.
 *
 * @param props - See {@link PageHeaderCopyDialogProps}.
 * @returns The dialog component.
 */
export function PageHeaderCopyDialog({
  open,
  onOpenChange,
  source,
  onCopy,
}: PageHeaderCopyDialogProps): React.ReactElement {
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setName(source ? `${source.name} (사본)` : '');
    setDescription(source?.description ?? '');
    setError(null);
    setSubmitting(false);
  }, [open, source]);

  const canSubmit = name.trim().length > 0 && !submitting;

  const handleSubmit = React.useCallback((): void => {
    if (!source || !canSubmit) return;
    setSubmitting(true);
    setError(null);
    void (async () => {
      try {
        await onCopy(source.uid, name.trim(), description.trim() || null);
        onOpenChange(false);
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '복사에 실패했습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    })();
  }, [source, canSubmit, name, description, onCopy, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={(v, eventDetails) => {
      if (v || eventDetails.reason === 'close-press') {
        onOpenChange(v);
      }
    }} disablePointerDismissal>
      <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Copy className="h-5 w-5" />
            면머리 복사
          </DialogTitle>
          <DialogDescription>
            면머리를 복사합니다. 이름과 설명을 수정할 수 있습니다.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        <div className="flex flex-col gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="headerCopyName">이름 <span className="text-destructive">*</span></Label>
            <Input
              id="headerCopyName"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="면머리 이름"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="headerCopyDescription">설명</Label>
            <Textarea
              id="headerCopyDescription"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="설명 (선택)"
              rows={3}
            />
          </div>
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button disabled={!canSubmit} onClick={handleSubmit}>
            <Copy className="h-4 w-4" />
            {submitting ? '복사 중...' : '복사'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}