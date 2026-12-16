import * as React from 'react';
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, cn } from '@publix/ui';
import type { DocumentData } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import { TocStyleDialog } from './toc-style-dialog';

export type TocStyleManagerDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

export const TocStyleManagerDialog: React.FC<TocStyleManagerDialogProps> = ({
  open,
  onOpenChange,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const tocStyles = pageData?.tocStyles ?? [];
  const [selectedId, setSelectedId] = React.useState('');
  const [styleDialog, setStyleDialog] = React.useState<'closed' | 'new' | 'edit'>('closed');

  React.useEffect(() => {
    if (!open) return;
    if (!tocStyles.some((s) => s.id === selectedId)) {
      setSelectedId(tocStyles[0]?.id ?? '');
    }
  }, [open, tocStyles, selectedId]);

  const selectedStyle = tocStyles.find((s) => s.id === selectedId);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>목차 스타일</DialogTitle>
          </DialogHeader>

          <div className="space-y-2 py-2 text-xs">
            <div role="listbox" aria-label="목차 스타일 목록" className="max-h-56 overflow-auto rounded border p-0.5">
              {tocStyles.length === 0 ? (
                <div className="px-2 py-3 text-center text-muted-foreground">
                  정의된 목차 스타일이 없습니다.
                </div>
              ) : (
                tocStyles.map((s) => (
                  <Button
                    key={s.id}
                    type="button"
                    variant="ghost"
                    role="option"
                    aria-selected={s.id === selectedId}
                    className={cn(
                      'h-auto w-full justify-start rounded px-2 py-1.5 text-left font-normal',
                      s.id === selectedId && 'bg-accent text-accent-foreground',
                    )}
                    onClick={() => setSelectedId(s.id)}
                  >
                    {s.name}
                  </Button>
                ))
              )}
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setStyleDialog('new')}
              >
                새 스타일…
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!selectedStyle}
                onClick={() => setStyleDialog('edit')}
              >
                편집…
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-destructive"
                disabled={!selectedStyle}
                onClick={() => {
                  if (selectedStyle) editManager?.deleteTocStyle(selectedStyle.id);
                }}
              >
                삭제
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              스타일을 삭제해도 이미 생성된 목차와 책갈피는 유지되며, 검수(프리플라이트)에서 스타일 누락 경고가 표시됩니다.
            </p>
          </div>

          <DialogFooter>
            <Button size="sm" onClick={() => onOpenChange(false)}>
              닫기
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TocStyleDialog
        open={styleDialog !== 'closed'}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setStyleDialog('closed');
        }}
        pageData={pageData}
        {...(styleDialog === 'edit' && selectedStyle !== undefined && {
          initialStyle: selectedStyle,
        })}
      />
    </>
  );
};
