import { type ReactNode, useEffect, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter, HStack } from '@astryxdesign/core/Layout';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { fetchApi, ApiError } from '../../lib/api';
import { updateMediaSchema } from '@paper-gen/dto';
import type { MediaResponse } from '@paper-gen/dto';
import type { InputStatus } from '@astryxdesign/core/Field';

function isoToDatetimeLocal(iso: string | null): string {
  if (iso === null) return '';
  return iso.slice(0, 16);
}

interface MediaEditDialogProps {
  media: MediaResponse;
  companyUid: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onUpdated: () => void;
}

export function MediaEditDialog({
  media,
  companyUid,
  isOpen,
  onOpenChange,
  onUpdated,
}: MediaEditDialogProps): ReactNode {
  const [name, setName] = useState(media.name);
  const [pressNum, setPressNum] = useState(media.pressNum);
  const [serverJobTime, setServerJobTime] = useState(isoToDatetimeLocal(media.serverJobTime));
  const [isUse, setIsUse] = useState(media.isUse);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);

  useEffect(() => {
    setName(media.name);
    setPressNum(media.pressNum);
    setServerJobTime(isoToDatetimeLocal(media.serverJobTime));
    setIsUse(media.isUse);
    setFieldErrors({});
    setGeneralError(null);
  }, [media]);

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

    const parsed = updateMediaSchema.safeParse({
      name,
      pressNum,
      serverJobTime: serverJobTime === '' ? null : serverJobTime,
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
      await fetchApi<MediaResponse>(`/company/${companyUid}/media/${media.uid}`, {
        method: 'PATCH',
        body: JSON.stringify(parsed.data),
      });
      onOpenChange(false);
      onUpdated();
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setFieldErrors(err.fieldErrors);
      } else {
        setGeneralError(err instanceof ApiError ? err.message : '미디어 수정에 실패했습니다.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const statusProps = (field: string): Record<string, InputStatus> =>
    fieldErrors[field]?.[0] ? { status: { type: 'error' as const, message: fieldErrors[field][0] } } : {};

  const datetimeInputStatus = fieldErrors['serverJobTime']?.[0]
    ? ({ type: 'error' as const, message: fieldErrors['serverJobTime'][0] })
    : undefined;

  return (
    <Dialog isOpen={isOpen} onOpenChange={handleClose} purpose="form">
      <Layout
        header={<DialogHeader title="미디어 수정" onOpenChange={handleClose} />}
        content={
          <LayoutContent padding={4}>
            <HStack gap={4}>
              <NumberInput
                size="lg"
                label="미디어 ID"
                value={media.mediaId}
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
                label="인쇄 횟수"
                value={pressNum}
                onChange={setPressNum}
                min={0}
                isIntegerOnly
                {...statusProps('pressNum')}
              />
              <div>
                <label
                  htmlFor="media-edit-serverJobTime"
                  style={{
                    display: 'block',
                    fontSize: 'var(--font-size-sm)',
                    fontWeight: 'var(--font-weight-medium)',
                    marginBottom: 4,
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  작업 시간
                </label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    id="media-edit-serverJobTime"
                    type="datetime-local"
                    value={serverJobTime}
                    onChange={(e) => setServerJobTime(e.target.value)}
                    style={{
                      padding: '8px 12px',
                      border: '1px solid var(--color-border)',
                      borderRadius: 'var(--radius-md, 6px)',
                      fontSize: 'var(--font-size-md)',
                      backgroundColor: 'var(--color-surface)',
                      color: 'var(--color-text)',
                      width: '100%',
                      maxWidth: 280,
                    }}
                  />
                  {serverJobTime !== '' && (
                    <Button
                      label="지우기"
                      variant="secondary"
                      size="sm"
                      onClick={() => setServerJobTime('')}
                    />
                  )}
                </div>
                {datetimeInputStatus && (
                  <Text type="body" color="accent">{datetimeInputStatus.message}</Text>
                )}
              </div>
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
