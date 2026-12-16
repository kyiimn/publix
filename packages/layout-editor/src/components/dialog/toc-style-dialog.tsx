import * as React from 'react';
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@publix/ui';
import type { DocumentData, TocStyleDefinition } from 'layout-element/react';
import { canonicalizeTocStyle } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import {
  TocStyleForm,
  type TocStyleDraft,
  defaultTocStyleDraft,
  toTocStyleDraft,
} from './toc-style-form';

export type TocStyleDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
  initialStyle?: TocStyleDefinition;
  onSaved?: () => void;
};

export const TocStyleDialog: React.FC<TocStyleDialogProps> = ({
  open,
  onOpenChange,
  pageData,
  initialStyle,
  onSaved,
}) => {
  const editManager = useEditManagerContext();
  const [draft, setDraft] = React.useState<TocStyleDraft>(defaultTocStyleDraft());

  React.useEffect(() => {
    if (!open) return;
    setDraft(initialStyle ? toTocStyleDraft(initialStyle) : defaultTocStyleDraft());
  }, [open, initialStyle]);

  const handleSave = (): void => {
    const trimmedName = draft.name.trim();
    // 최소 1개 이상의 포함 스타일이 있어야 목차 스타일을 저장할 수 있다.
    if (trimmedName.length === 0 || draft.entries.length === 0) return;
    const canonical = canonicalizeTocStyle({
      id: initialStyle?.id ?? `toc-${crypto.randomUUID()}`,
      ...draft,
      name: trimmedName,
    });
    editManager?.upsertTocStyle(canonical);
    onOpenChange(false);
    onSaved?.();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{initialStyle ? '목차 스타일 편집' : '새 목차 스타일'}</DialogTitle>
        </DialogHeader>

        <TocStyleForm
          value={draft}
          onChange={setDraft}
          pageData={pageData}
          showName
        />

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button
            size="sm"
            disabled={draft.name.trim().length === 0 || draft.entries.length === 0}
            onClick={handleSave}
          >
            저장
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
