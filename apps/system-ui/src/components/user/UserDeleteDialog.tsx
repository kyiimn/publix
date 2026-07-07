import { type ReactNode, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { fetchApi } from '../../lib/api';
import type { UserResponse } from '@paper-gen/dto';

interface UserDeleteDialogProps {
  user: UserResponse;
  companyUid: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onDeleted: () => void;
}

export function UserDeleteDialog({
  user,
  companyUid,
  isOpen,
  onOpenChange,
  onDeleted,
}: UserDeleteDialogProps): ReactNode {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async (): Promise<void> => {
    setIsDeleting(true);
    try {
      await fetchApi(`/company/${companyUid}/user/${user.uid}`, { method: 'DELETE' });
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
      title="사용자 삭제"
      description="정말 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다."
      actionLabel="삭제"
      actionVariant="destructive"
      isActionLoading={isDeleting}
      onAction={handleDelete}
    />
  );
}