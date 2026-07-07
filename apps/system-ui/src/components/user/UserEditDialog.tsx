import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter, HStack } from '@astryxdesign/core/Layout';
import { FormLayout } from '@astryxdesign/core/FormLayout';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Selector } from '@astryxdesign/core/Selector';
import type { SelectorOptionData } from '@astryxdesign/core/Selector';
import { Button } from '@astryxdesign/core/Button';
import { fetchApi, ApiError } from '../../lib/api';
import { updateUserSchema } from '@paper-gen/dto';
import type { UserResponse, DeptListResponse } from '@paper-gen/dto';
import type { InputStatus } from '@astryxdesign/core/Field';

interface UserEditDialogProps {
  user: UserResponse;
  companyUid: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onUpdated: () => void;
}

export function UserEditDialog({
  user,
  companyUid,
  isOpen,
  onOpenChange,
  onUpdated,
}: UserEditDialogProps): ReactNode {
  const [deptUid, setDeptUid] = useState(user.deptUid);
  const [password, setPassword] = useState('');
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email ?? '');
  const [isUse, setIsUse] = useState(user.isUse);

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

  useEffect(() => {
    setDeptUid(user.deptUid);
    setName(user.name);
    setEmail(user.email ?? '');
    setIsUse(user.isUse);
    setPassword('');
    setFieldErrors({});
    setGeneralError(null);
  }, [user]);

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

    const payload: Record<string, unknown> = {
      deptUid,
      name,
      isUse,
    };

    // email: empty string → null (clear), non-empty → validate
    if (email.trim() === '') {
      payload.email = null;
    } else {
      payload.email = email.trim();
    }

    // password: blank = unchanged, only include if provided
    if (password !== '') {
      payload.password = password;
    }

    const parsed = updateUserSchema.safeParse(payload);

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
      await fetchApi<UserResponse>(`/company/${companyUid}/user/${user.uid}`, {
        method: 'PATCH',
        body: JSON.stringify(parsed.data),
      });
      onOpenChange(false);
      onUpdated();
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setFieldErrors(err.fieldErrors);
      } else {
        setGeneralError(err instanceof ApiError ? err.message : '사용자 수정에 실패했습니다.');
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
        header={<DialogHeader title="사용자 수정" onOpenChange={handleClose} />}
        content={
          <LayoutContent padding={4}>
            <FormLayout>
              <Selector
                label="부서"
                options={deptOptions}
                value={deptUid}
                onChange={setDeptUid}
                isRequired
                placeholder="부서를 선택하세요"
                {...statusProps('deptUid')}
              />
              <TextInput
                label="로그인 ID"
                htmlName="loginId"
                value={user.loginId}
                onChange={() => {}}
                isDisabled
              />
              <TextInput
                label="비밀번호"
                htmlName="password"
                type="password"
                value={password}
                onChange={setPassword}
                placeholder="변경 시에만 입력"
                isOptional
                {...statusProps('password')}
              />
              <TextInput
                label="이름"
                htmlName="name"
                value={name}
                onChange={setName}
                {...statusProps('name')}
              />
              <TextInput
                label="이메일"
                htmlName="email"
                value={email}
                onChange={setEmail}
                isOptional
                {...statusProps('email')}
              />
              <Switch
                label="사용"
                value={isUse}
                onChange={setIsUse}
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
              <Button label="수정" variant="primary" isLoading={isSubmitting} clickAction={handleSubmit} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}