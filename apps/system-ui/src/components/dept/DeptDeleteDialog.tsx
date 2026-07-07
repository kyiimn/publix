import { type ReactNode, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { fetchApi } from '../../lib/api';
import type { DeptResponse } from '@paper-gen/dto';

interface DeptDeleteDialogProps {
  dept: DeptResponse;
  companyUid: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onDeleted: () => void;
}

export function DeptDeleteDialog({
  dept,
  companyUid,
  isOpen,
  onOpenChange,
  onDeleted,
}: DeptDeleteDialogProps): ReactNode {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async (): Promise<void> => {
    setIsDeleting(true);
    try {
      await fetchApi(`/company/${companyUid}/dept/${dept.uid}`, { method: 'DELETE' });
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
      title="부서 삭제"
      description={`"${dept.name}" 부서를 정말 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`}
      actionLabel="삭제"
      actionVariant="destructive"
      isActionLoading={isDeleting}
      onAction={handleDelete}
    />
  );
}