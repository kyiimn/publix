import { type ReactNode, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { fetchApi } from '../../lib/api';
import type { MediaResponse } from '@paper-gen/dto';

interface MediaDeleteDialogProps {
  media: MediaResponse;
  companyUid: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onDeleted: () => void;
}

export function MediaDeleteDialog({
  media,
  companyUid,
  isOpen,
  onOpenChange,
  onDeleted,
}: MediaDeleteDialogProps): ReactNode {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async (): Promise<void> => {
    setIsDeleting(true);
    try {
      await fetchApi(`/company/${companyUid}/media/${media.uid}`, { method: 'DELETE' });
      onOpenChange(false);
      onDeleted();
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <AlertDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="미디어 삭제"
      description={`"${media.name}" 미디어를 정말 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`}
      actionLabel="삭제"
      actionVariant="destructive"
      isActionLoading={isDeleting}
      onAction={handleDelete}
    />
  );
}