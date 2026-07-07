import { type ReactNode, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter, HStack } from '@astryxdesign/core/Layout';
import { FormLayout } from '@astryxdesign/core/FormLayout';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Button } from '@astryxdesign/core/Button';
import { fetchApi, ApiError } from '../../lib/api';
import { createCompanySchema } from '@paper-gen/dto';
import type { CompanyResponse } from '@paper-gen/dto';
import type { InputStatus } from '@astryxdesign/core/Field';

interface CompanyCreateDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onCreated: () => void;
}

export function CompanyCreateDialog({
  isOpen,
  onOpenChange,
  onCreated,
}: CompanyCreateDialogProps): ReactNode {
  const [name, setName] = useState('');
  const [isUse, setIsUse] = useState(true);
  const [userLimit, setUserLimit] = useState(0);
  const [mediaLimit, setMediaLimit] = useState(0);
  const [pageLimit, setPageLimit] = useState(0);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);

  const resetForm = (): void => {
    setName('');
    setIsUse(true);
    setUserLimit(0);
    setMediaLimit(0);
    setPageLimit(0);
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

    const parsed = createCompanySchema.safeParse({
      name,
      isUse,
      userLimit,
      mediaLimit,
      pageLimit,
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
      await fetchApi<CompanyResponse>('/company', {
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
        setGeneralError(err instanceof ApiError ? err.message : '회사 생성에 실패했습니다.');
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
        header={<DialogHeader title="회사 추가" onOpenChange={handleClose} />}
        content={
          <LayoutContent padding={4}>
            <FormLayout>
              <TextInput
                label="이름"
                htmlName="name"
                value={name}
                onChange={setName}
                isRequired
                {...statusProps('name')}
              />
              <Switch
                label="사용"
                value={isUse}
                onChange={setIsUse}
              />
              <NumberInput
                label="사용자 제한"
                value={userLimit}
                onChange={setUserLimit}
                min={0}
                isIntegerOnly
                {...statusProps('userLimit')}
              />
              <NumberInput
                label="미디어 제한"
                value={mediaLimit}
                onChange={setMediaLimit}
                min={0}
                isIntegerOnly
                {...statusProps('mediaLimit')}
              />
              <NumberInput
                label="페이지 제한"
                value={pageLimit}
                onChange={setPageLimit}
                min={0}
                isIntegerOnly
                {...statusProps('pageLimit')}
              />
            </FormLayout>
            {generalError && (
              <div style={{ color: 'var(--color-error)', marginTop: 8 }}>{generalError}</div>
            )}
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider>
            <HStack gap={2}>
              <Button label="취소" variant="secondary" clickAction={() => handleClose(false)} />
              <Button label="생성" variant="primary" isLoading={isSubmitting} clickAction={handleSubmit} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}