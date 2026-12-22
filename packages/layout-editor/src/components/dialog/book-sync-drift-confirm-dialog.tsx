import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@publix/ui';
import {
  formatBookSyncDriftItems,
  type BookSyncDriftLine,
} from '../../lib/book-sync-options';

export type BookSyncDriftConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  lines: readonly BookSyncDriftLine[];
  canSync: boolean;
  onSyncAndProceed: () => void | Promise<void>;
  onProceed: () => void | Promise<void>;
};

export const BookSyncDriftConfirmDialog: React.FC<BookSyncDriftConfirmDialogProps> = ({
  open,
  onOpenChange,
  busy,
  lines,
  canSync,
  onSyncAndProceed,
  onProceed,
}) => {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent className="sm:max-w-[520px]" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>스타일 동기화 필요</DialogTitle>
          <DialogDescription>
            출력 전에 스타일 소스와 동기화되지 않은 문서가 있습니다.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-2 text-xs">
          <ul className="space-y-1">
            {lines.map((line) => (
              <li
                key={line.documentId}
                data-book-drift-line={line.documentId}
                data-document-id={line.documentId}
              >
                {line.documentTitle}: {formatBookSyncDriftItems(line.items)}
              </li>
            ))}
          </ul>
          {!canSync && (
            <div className="text-muted-foreground">
              발행 단위가 DRAFT 상태일 때만 동기화할 수 있습니다. DRAFT에서 동기화 후 승인하세요.
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            취소
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void onProceed()}
          >
            그대로 출력
          </Button>
          {canSync && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void onSyncAndProceed()}
            >
              동기화 후 출력
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
