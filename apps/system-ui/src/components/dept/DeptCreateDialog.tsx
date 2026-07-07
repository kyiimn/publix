import { type ReactNode, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter, HStack } from '@astryxdesign/core/Layout';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { fetchApi, ApiError } from '../../lib/api';
import { createDeptSchema } from '@paper-gen/dto';
import type { DeptResponse } from '@paper-gen/dto';
import type { InputStatus } from '@astryxdesign/core/Field';

interface DeptCreateDialogProps {
  companyUid: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onCreated: () => void;
}

export function DeptCreateDialog({
  companyUid,
  isOpen,
  onOpenChange,
  onCreated,
}: DeptCreateDialogProps): ReactNode {
  const [deptId, setDeptId] = useState(0);
  const [name, setName] = useState('');
  const [sort, setSort] = useState(0);
  const [isUse, setIsUse] = useState(true);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);

  const resetForm = (): void => {
    setDeptId(0);
    setName('');
    setSort(0);
    setIsUse(true);
    setFieldErrors({});
    setGeneralError(null);
  };

  const handleClose = (open: boolean): void => {
    if (!open) {
      resetForm();
    }
    onOpenChange(open);
  };

  const handleSubmit = async (): Promise<void> => {
    setFieldErrors({});
    setGeneralError(null);

    const parsed = createDeptSchema.safeParse({
      deptId,
      name,
      sort,
      isUse,
    });

    if (!parsed.success) {
      const errors: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.');
        const existing = errors[key] ?? [];
        existing.push(issue.message);
        errors[key] = existing;
      }
      setFieldErrors(errors);
      return;
    }

    setIsSubmitting(true);
    try {
      await fetchApi<DeptResponse>(`/company/${companyUid}/dept`, {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      resetForm();
      onOpenChange(false);
      onCreated();
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setFieldErrors(err.fieldErrors);
      } else {
        setGeneralError(err instanceof ApiError ? err.message : '부서 생성에 실패했습니다.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const statusProps = (field: string): Record<string, InputStatus> =>
    fieldErrors[field]?.[0] ? { status: { type: 'error' as const, message: fieldErrors[field][0] } } : {};

  return (
    <Dialog isOpen={isOpen} onOpenChange={handleClose} purpose="form">
      <Layout
        header={<DialogHeader title="부서 추가" onOpenChange={handleClose} />}
        content={
          <LayoutContent padding={4}>
            <HStack gap={4}>
              <NumberInput
                size="lg"
                label="부서 ID"
                value={deptId}
                onChange={setDeptId}
                min={1}
                isIntegerOnly
                isRequired
                {...statusProps('deptId')}
              />
              <TextInput
                size="lg"
                label="이름"
                htmlName="name"
                value={name}
                onChange={setName}
                isRequired
                {...statusProps('name')}
              />
              <NumberInput
                size="lg"
                label="정렬"
                value={sort}
                onChange={setSort}
                min={0}
                isIntegerOnly
                {...statusProps('sort')}
              />
              <Switch
                label="사용"
                value={isUse}
                onChange={setIsUse}
              />
              {generalError && (
                <Text type="body" color="accent">{generalError}</Text>
              )}
            </HStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider>
            <HStack gap={2} hAlign="end">
              <Button
                label="취소"
                variant="secondary"
                size="md"
                onClick={() => handleClose(false)}
              />
              <Button
                label="생성"
                variant="primary"
                size="md"
                isLoading={isSubmitting}
                onClick={handleSubmit}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
