import { type ReactNode, useEffect, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter, HStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { fetchApi, ApiError } from '../../lib/api';
import { updateCompanySchema } from '@paper-gen/dto';
import type { CompanyResponse } from '@paper-gen/dto';
import type { InputStatus } from '@astryxdesign/core/Field';

interface CompanyEditDialogProps {
  company: CompanyResponse;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onUpdated: () => void;
}

export function CompanyEditDialog({
  company,
  isOpen,
  onOpenChange,
  onUpdated,
}: CompanyEditDialogProps): ReactNode {
  const [name, setName] = useState(company.name);
  const [isUse, setIsUse] = useState(company.isUse);
  const [userLimit, setUserLimit] = useState(company.role.userLimit);
  const [mediaLimit, setMediaLimit] = useState(company.role.mediaLimit);
  const [pageLimit, setPageLimit] = useState(company.role.pageLimit);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);

  useEffect(() => {
    setName(company.name);
    setIsUse(company.isUse);
    setUserLimit(company.role.userLimit);
    setMediaLimit(company.role.mediaLimit);
    setPageLimit(company.role.pageLimit);
    setFieldErrors({});
    setGeneralError(null);
  }, [company]);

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

    const parsed = updateCompanySchema.safeParse({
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
      await fetchApi<CompanyResponse>(`/company/${company.uid}`, {
        method: 'PATCH',
        body: JSON.stringify(parsed.data),
      });
      onOpenChange(false);
      onUpdated();
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setFieldErrors(err.fieldErrors);
      } else {
        setGeneralError(err instanceof ApiError ? err.message : '회사 수정에 실패했습니다.');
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
        header={<DialogHeader title="회사 수정" onOpenChange={handleClose} />}
        content={
          <LayoutContent padding={4}>
            <HStack gap={4}>
              <TextInput
                size="lg"
                label="이름"
                htmlName="name"
                value={name}
                onChange={setName}
                {...statusProps('name')}
              />
              <Switch
                label="사용"
                value={isUse}
                onChange={setIsUse}
              />
              <Grid columns={2} gap={3}>
                <NumberInput
                  size="lg"
                  label="사용자 제한"
                  value={userLimit}
                  onChange={setUserLimit}
                  min={0}
                  isIntegerOnly
                  {...statusProps('userLimit')}
                />
                <NumberInput
                  size="lg"
                  label="미디어 제한"
                  value={mediaLimit}
                  onChange={setMediaLimit}
                  min={0}
                  isIntegerOnly
                  {...statusProps('mediaLimit')}
                />
              </Grid>
              <NumberInput
                size="lg"
                label="페이지 제한"
                value={pageLimit}
                onChange={setPageLimit}
                min={0}
                isIntegerOnly
                {...statusProps('pageLimit')}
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
