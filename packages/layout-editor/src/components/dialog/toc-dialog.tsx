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
import type { DocumentData } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import { TocStyleDialog } from './toc-style-dialog';

export type TocDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

export const TocDialog: React.FC<TocDialogProps> = ({ open, onOpenChange, pageData }) => {
  const editManager = useEditManagerContext();
  const tocStyles = pageData?.tocStyles ?? [];
  const [selectedStyleId, setSelectedStyleId] = React.useState<string>('');
  const [styleDialogMode, setStyleDialogMode] = React.useState<'closed' | 'edit' | 'new'>('closed');

  React.useEffect(() => {
    if (!open) return;
    const firstStyle = tocStyles[0];
    if (!firstStyle) {
      if (selectedStyleId !== '') setSelectedStyleId('');
    } else if (!tocStyles.some((s) => s.id === selectedStyleId)) {
      setSelectedStyleId(firstStyle.id);
    }
  }, [open, tocStyles, selectedStyleId]);

  const styleItems = React.useMemo(
    () => tocStyles.map((s) => ({ value: s.id, label: s.name })),
    [tocStyles],
  );

  const selectedStyle = tocStyles.find((s) => s.id === selectedStyleId);

  const handleGenerate = (): void => {
    if (!selectedStyle) return;
    editManager?.generateToc(selectedStyle.id);
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>목차 (Table of Contents)</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <Label className="text-xs">목차 스타일</Label>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    onClick={() => setStyleDialogMode('new')}
                  >
                    새 스타일…
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    disabled={!selectedStyle}
                    onClick={() => setStyleDialogMode('edit')}
                  >
                    편집…
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px] text-destructive"
                    disabled={!selectedStyle}
                    onClick={() => {
                      if (selectedStyle) editManager?.deleteTocStyle(selectedStyle.id);
                    }}
                  >
                    삭제
                  </Button>
                </div>
              </div>
              {styleItems.length === 0 ? (
                <div className="rounded border border-dashed px-2 py-2 text-muted-foreground">
                  정의된 목차 스타일이 없습니다. [새 스타일…]을 눌러 생성하세요.
                </div>
              ) : (
                <Select
                  value={selectedStyleId}
                  items={styleItems}
                  onValueChange={(v) => setSelectedStyleId(v ?? '')}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {styleItems.map((it) => (
                      <SelectItem key={it.value} value={it.value}>
                        {it.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              취소
            </Button>
            <Button size="sm" disabled={!selectedStyle} onClick={handleGenerate}>
              목차 생성
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TocStyleDialog
        open={styleDialogMode !== 'closed'}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setStyleDialogMode('closed');
        }}
        pageData={pageData}
        initialStyle={styleDialogMode === 'edit' ? selectedStyle : undefined}
      />
    </>
  );
};
