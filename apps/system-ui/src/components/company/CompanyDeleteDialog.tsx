import { type ReactNode, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { fetchApi } from '../../lib/api';
import type { CompanyResponse } from '@paper-gen/dto';

interface CompanyDeleteDialogProps {
  company: CompanyResponse;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onDeleted: () => void;
}

export function CompanyDeleteDialog({
  company,
  isOpen,
  onOpenChange,
  onDeleted,
}: CompanyDeleteDialogProps): ReactNode {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async (): Promise<void> => {
    setIsDeleting(true);
    try {
      await fetchApi(`/company/${company.uid}`, { method: 'DELETE' });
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
      title="회사 삭제"
      description={`"${company.name}" 회사를 정말 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`}
      actionLabel="삭제"
      actionVariant="destructive"
      isActionLoading={isDeleting}
      onAction={handleDelete}
    />
  );
}