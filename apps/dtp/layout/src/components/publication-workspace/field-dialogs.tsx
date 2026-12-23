import * as React from 'react';
import { getErrorMessage } from '@publix/core';
import type { UserOptionResponse } from '@publix/dtp-dto';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
  toast,
} from '@publix/ui';

type FieldDialogProps = {
  title: string;
  description: string;
  submitLabel: string;
  canSubmit: boolean;
  errorMessage: string;
  onClose: () => void;
  onSubmit: () => Promise<void>;
  children: React.ReactNode;
};

const FieldDialog = ({
  title,
  description,
  submitLabel,
  canSubmit,
  errorMessage,
  onClose,
  onSubmit,
  children,
}: FieldDialogProps): React.ReactElement => {
  const [saving, setSaving] = React.useState(false);

  const handleSubmit = async (): Promise<void> => {
    setSaving(true);
    try {
      await onSubmit();
      onClose();
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, errorMessage) });
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 py-2">{children}</div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button disabled={!canSubmit || saving} onClick={() => void handleSubmit()}>
            {saving ? '저장 중...' : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/** Renders the assignee picker for one document. Mount it only while it is needed. */
export const AssignDialog = ({
  documentTitle,
  currentUserUid,
  users,
  onClose,
  onSubmit,
}: {
  documentTitle: string;
  currentUserUid: string | null;
  users: readonly UserOptionResponse[];
  onClose: () => void;
  onSubmit: (userUid: string) => Promise<void>;
}): React.ReactElement => {
  const [userUid, setUserUid] = React.useState(currentUserUid ?? '');
  const placeholder = '담당자를 선택하세요';
  return (
    <FieldDialog
      title="담당 배정"
      description={`${documentTitle} 문서의 담당자를 선택하세요.`}
      submitLabel="배정"
      canSubmit={userUid !== ''}
      errorMessage="담당 배정에 실패했습니다."
      onClose={onClose}
      onSubmit={() => onSubmit(userUid)}
    >
      <Label htmlFor="document-assignee">담당자</Label>
      <Select
        value={userUid === '' ? null : userUid}
        onValueChange={(value) => {
          if (value !== null) setUserUid(value);
        }}
      >
        <SelectTrigger id="document-assignee" className="w-full">
          <SelectValue placeholder={placeholder}>
            {users.find((user) => user.uid === userUid)?.name ?? placeholder}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {users.map((user) => (
            <SelectItem key={user.uid} value={user.uid}>
              {user.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FieldDialog>
  );
};

/** Renders the expected page count editor for one book document. Mount it only while it is needed. */
export const ExpectedPagesDialog = ({
  documentTitle,
  currentExpectedPages,
  onClose,
  onSubmit,
}: {
  documentTitle: string;
  currentExpectedPages: number | null;
  onClose: () => void;
  onSubmit: (expectedPages: number | null) => Promise<void>;
}): React.ReactElement => {
  const [input, setInput] = React.useState(
    currentExpectedPages === null ? '' : String(currentExpectedPages),
  );
  const expectedPages = input === '' ? null : Number(input);
  return (
    <FieldDialog
      title="예정 쪽수 수정"
      description={`${documentTitle} 문서의 예정 쪽수를 입력하세요. 비워 두면 미정으로 저장됩니다.`}
      submitLabel="저장"
      canSubmit={expectedPages === null || (Number.isInteger(expectedPages) && expectedPages >= 1)}
      errorMessage="예정 쪽수를 저장하지 못했습니다."
      onClose={onClose}
      onSubmit={() => onSubmit(expectedPages)}
    >
      <Label htmlFor="book-document-expected-pages">예정 쪽수</Label>
      <UnitInput
        id="book-document-expected-pages"
        min={1}
        step={1}
        placeholder="예정 쪽수 (미정)"
        value={expectedPages}
        onChange={(event) => setInput(event.target.value)}
      />
    </FieldDialog>
  );
};
