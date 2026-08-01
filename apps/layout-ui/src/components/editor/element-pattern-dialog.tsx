import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import type { BoxData, BoxPosition, DocumentData } from 'layout-element/react';
import { LayoutEditor } from '@/components/editor/layout-editor';
import { Textarea } from '../ui/textarea';

const POSITION_LABELS: Record<BoxPosition, string> = {
  static: '정적 (컬럼 기반)',
  absolute: '절대 (mm 좌표)',
};

const EMPTY_FORM = { title: '', description: '' };

export type ElementPatternDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (title: string, description: string) => Promise<void>;
  onCancel: () => void;
  boxData: BoxData | null;
  position: BoxPosition | null;
  documentData: DocumentData | null;
};

export function ElementPatternDialog({
  open,
  onOpenChange,
  onSubmit,
  onCancel,
  boxData,
  position,
  documentData,
}: ElementPatternDialogProps): React.ReactElement {
  const [form, setForm] = React.useState(EMPTY_FORM);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setForm(EMPTY_FORM);
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  const previewDocumentData = React.useMemo<DocumentData | null>(() => {
    if (!documentData || !boxData) return null;
    return { ...documentData, children: [boxData] };
  }, [documentData, boxData]);

  const handleSubmit = React.useCallback(async (): Promise<void> => {
    if (!form.title.trim()) {
      setError('제목을 입력해주세요.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(form.title.trim(), form.description.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장에 실패했습니다.');
      setSubmitting(false);
    }
  }, [form, onSubmit]);

  const handleOpenChange = React.useCallback((next: boolean): void => {
    if (!next) {
      onCancel();
    } else {
      onOpenChange(next);
    }
  }, [onCancel, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>요소 패턴 등록</DialogTitle>
          <DialogDescription>선택한 요소를 패턴으로 저장합니다.</DialogDescription>
        </DialogHeader>
        <div className="flex gap-4 py-2 min-h-75">
          <div className="flex shrink-0 flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="element-pattern-title">제목</Label>
              <Input
                id="element-pattern-title"
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="패턴 이름"
                maxLength={128}
                disabled={submitting}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="element-pattern-description">설명</Label>
              <Textarea
                id="element-pattern-description"
                value={form.description}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="설명 (선택)"
                maxLength={4096}
                disabled={submitting}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>위치모드</Label>
              <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
                {position ? (POSITION_LABELS[position] ?? position) : '-'}
              </div>
            </div>
            {error && (
              <div className="text-sm text-destructive">{error}</div>
            )}
          </div>
          <div className="flex flex-1 min-w-0 items-center justify-center overflow-hidden rounded-md border bg-muted/20">
            {previewDocumentData ? (
              <LayoutEditor
                initialDocumentData={previewDocumentData}
                role="viewer"
                className="w-125 h-130"
              />
            ) : (
              <div className="text-sm text-muted-foreground">미리보기 없음</div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={submitting}>
            취소
          </Button>
          <Button onClick={handleSubmit} disabled={submitting || !form.title.trim()}>
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}