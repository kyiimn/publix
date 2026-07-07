import { type ReactNode, useEffect, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter, HStack } from '@astryxdesign/core/Layout';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { fetchApi, ApiError } from '../../lib/api';
import { updateDeptSchema } from '@paper-gen/dto';
import type { DeptResponse } from '@paper-gen/dto';
import type { InputStatus } from '@astryxdesign/core/Field';

interface DeptEditDialogProps {
  dept: DeptResponse;
  companyUid: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onUpdated: () => void;
}

export function DeptEditDialog({
  dept,
  companyUid,
  isOpen,
  onOpenChange,
  onUpdated,
}: DeptEditDialogProps): ReactNode {
  const [name, setName] = useState(dept.name);
  const [sort, setSort] = useState(dept.sort);
  const [isUse, setIsUse] = useState(dept.isUse);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);

  useEffect(() => {
    setName(dept.name);
    setSort(dept.sort);
    setIsUse(dept.isUse);
    setFieldErrors({});
    setGeneralError(null);
  }, [dept]);

  const handleClose = (open: boolean): void => {
    if (!open) {
      setFieldErrors({});
      setGeneralError(null);
    }
    onOpenChange(open);
  };

  const handleSubmit = async (): Promise<void> => {
    setFieldErrors({});
    setGeneralError(null);

    const parsed = updateDeptSchema.safeParse({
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
      await fetchApi<DeptResponse>(`/company/${companyUid}/dept/${dept.uid}`, {
        method: 'PATCH',
        body: JSON.stringify(parsed.data),
      });
      onOpenChange(false);
      onUpdated();
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setFieldErrors(err.fieldErrors);
      } else {
        setGeneralError(err instanceof ApiError ? err.message : '부서 수정에 실패했습니다.');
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
        header={<DialogHeader title="부서 수정" onOpenChange={handleClose} />}
        content={
          <LayoutContent padding={4}>
            <HStack gap={4}>
              <NumberInput
                size="lg"
                label="부서 ID"
                value={dept.deptId}
                onChange={() => {}}
                isDisabled
              />
              <TextInput
                size="lg"
                label="이름"
                htmlName="name"
                value={name}
                onChange={setName}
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
                label="수정"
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
