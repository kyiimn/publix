import * as React from 'react';
import { getErrorMessage } from '@publix/core';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@publix/ui';

export type ConfirmRequest = {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
};

/**
 * Renders one destructive confirmation and keeps it open with the error when it fails.
 *
 * @param props - Pending request (or `null` when closed), close handler, and optional extra fields.
 * @returns The confirmation dialog element.
 */
export const ConfirmDialog = ({
  request,
  onClose,
  children,
}: {
  request: ConfirmRequest | null;
  onClose: () => void;
  children?: React.ReactNode;
}): React.ReactElement => {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setPending(false);
    setError(null);
  }, [request]);

  const handleConfirm = async (): Promise<void> => {
    if (request === null) return;
    setPending(true);
    setError(null);
    try {
      await request.onConfirm();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, '작업을 완료하지 못했습니다.'));
      setPending(false);
    }
  };

  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.title}</AlertDialogTitle>
          <AlertDialogDescription>{request?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        {error !== null && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>취소</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(event) => {
              event.preventDefault();
              void handleConfirm();
            }}
          >
            {pending ? '처리 중...' : request?.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
