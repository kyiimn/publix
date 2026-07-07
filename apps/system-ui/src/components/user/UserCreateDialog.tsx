import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter, HStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Selector } from '@astryxdesign/core/Selector';
import type { SelectorOptionData } from '@astryxdesign/core/Selector';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { fetchApi, ApiError } from '../../lib/api';
import { createUserSchema } from '@paper-gen/dto';
import type { UserResponse, DeptListResponse } from '@paper-gen/dto';
import type { InputStatus } from '@astryxdesign/core/Field';

interface UserCreateDialogProps {
  companyUid: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onCreated: () => void;
}

export function UserCreateDialog({
  companyUid,
  isOpen,
  onOpenChange,
  onCreated,
}: UserCreateDialogProps): ReactNode {
  const [deptUid, setDeptUid] = useState('');
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [isUse, setIsUse] = useState(true);

  const [deptOptions, setDeptOptions] = useState<SelectorOptionData[]>([]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);

  const loadDepts = useCallback(async () => {
    try {
      const result = await fetchApi<DeptListResponse>(`/company/${companyUid}/dept`);
      setDeptOptions(
        (result?.items ?? []).map((dept) => ({
          value: dept.uid,
          label: dept.name,
        })),
      );
    } catch {
      setDeptOptions([]);
    }
  }, [companyUid]);

  useEffect(() => {
    if (isOpen) {
      void loadDepts();
    }
  }, [isOpen, loadDepts]);

  const resetForm = (): void => {
    setDeptUid('');
    setLoginId('');
    setPassword('');
    setName('');
    setEmail('');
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

    const parsed = createUserSchema.safeParse({
      deptUid,
      loginId,
      password,
      name,
      email: email || undefined,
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
      await fetchApi<UserResponse>(`/company/${companyUid}/user`, {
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
        setGeneralError(err instanceof ApiError ? err.message : '사용자 생성에 실패했습니다.');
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
        header={<DialogHeader title="사용자 추가" onOpenChange={handleClose} />}
        content={
          <LayoutContent padding={4}>
            <HStack gap={4}>
              <Selector
                size="lg"
                label="부서"
                options={deptOptions}
                value={deptUid}
                onChange={setDeptUid}
                isRequired
                placeholder="부서를 선택하세요"
                {...statusProps('deptUid')}
              />
              <TextInput
                size="lg"
                label="로그인 ID"
                htmlName="loginId"
                value={loginId}
                onChange={setLoginId}
                isRequired
                {...statusProps('loginId')}
              />
              <TextInput
                size="lg"
                label="비밀번호"
                htmlName="password"
                type="password"
                value={password}
                onChange={setPassword}
                isRequired
                {...statusProps('password')}
              />
              <Grid columns={2} gap={3}>
                <TextInput
                  size="lg"
                  label="이름"
                  htmlName="name"
                  value={name}
                  onChange={setName}
                  isRequired
                  {...statusProps('name')}
                />
                <TextInput
                  size="lg"
                  label="이메일"
                  htmlName="email"
                  value={email}
                  onChange={setEmail}
                  isOptional
                  {...statusProps('email')}
                />
              </Grid>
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
