import * as React from 'react';
import type { DocumentTemplateResponse, UserOptionListResponse } from '@publix/dtp-dto';
import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';

export type CompositionItemForm = {
  key: string;
  documentTemplateUid: string;
  documentName: string;
  assigneeUserUid: string;
};

const NO_ASSIGNEE_VALUE = '__none__';

let nextKeySeed = 0;
const createItemKey = (): string => {
  nextKeySeed += 1;
  return `composition-item-${String(nextKeySeed)}`;
};

export const createEmptyCompositionItem = (): CompositionItemForm => ({
  key: createItemKey(),
  documentTemplateUid: '',
  documentName: '',
  assigneeUserUid: '',
});

export const addCompositionItem = (
  items: readonly CompositionItemForm[],
): CompositionItemForm[] => [...items, createEmptyCompositionItem()];

export const removeCompositionItem = (
  items: readonly CompositionItemForm[],
  key: string,
): CompositionItemForm[] => items.filter((item) => item.key !== key);

export const moveCompositionItem = (
  items: readonly CompositionItemForm[],
  key: string,
  direction: -1 | 1,
): CompositionItemForm[] => {
  const index = items.findIndex((item) => item.key === key);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= items.length) return [...items];
  const next = [...items];
  const current = next[index];
  const swap = next[target];
  if (current === undefined || swap === undefined) return [...items];
  next[index] = swap;
  next[target] = current;
  return next;
};

export const duplicateCompositionItem = (
  items: readonly CompositionItemForm[],
  key: string,
): CompositionItemForm[] => {
  const index = items.findIndex((item) => item.key === key);
  if (index < 0) return [...items];
  const source = items[index];
  if (source === undefined) return [...items];
  const duplicate: CompositionItemForm = {
    ...source,
    key: createItemKey(),
    documentName: `${source.documentName} (복제)`,
  };
  return [...items.slice(0, index + 1), duplicate, ...items.slice(index + 1)];
};

type CompositionItemListEditorProps = {
  items: readonly CompositionItemForm[];
  templates: readonly DocumentTemplateResponse[];
  users: UserOptionListResponse['items'];
  onChange: (updater: (prev: readonly CompositionItemForm[]) => CompositionItemForm[]) => void;
  getNewItemDefaults?: (nextIndex: number) => Partial<Omit<CompositionItemForm, 'key'>>;
  listClassName?: string | undefined;
};

export const CompositionItemListEditor = ({
  items,
  templates,
  users,
  onChange,
  getNewItemDefaults,
  listClassName,
}: CompositionItemListEditorProps): React.ReactElement => (
  <div className="grid gap-2">
    <div className="flex items-center justify-between">
      <Label>문서 항목</Label>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() =>
          onChange((prev) => {
            const created: CompositionItemForm = {
              ...createEmptyCompositionItem(),
              ...(getNewItemDefaults?.(prev.length + 1) ?? {}),
            };
            return [...prev, created];
          })
        }
      >
        항목 추가
      </Button>
    </div>
    {items.length === 0 ? (
      <p className="text-sm text-muted-foreground">문서 항목이 없습니다.</p>
    ) : (
      <ul className={`divide-y rounded border ${listClassName ?? ''}`}>
        {items.map((item, index) => {
          const templateName =
            templates.find((template) => template.uid === item.documentTemplateUid)?.name ??
            '문서 템플릿 선택';
          const assigneeName =
            users.find((user) => user.uid === item.assigneeUserUid)?.name ?? '배정 없음';
          return (
            <li
              key={item.key}
              className="grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-2 px-3 py-2"
            >
              <Select
                value={item.documentTemplateUid === '' ? null : item.documentTemplateUid}
                onValueChange={(value) => {
                  if (value === null) return;
                  onChange((prev) =>
                    prev.map((row) =>
                      row.key === item.key ? { ...row, documentTemplateUid: value } : row,
                    ),
                  );
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="문서 템플릿 선택">{templateName}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {templates.map((template) => (
                    <SelectItem key={template.uid} value={template.uid}>
                      {template.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                aria-label={`${String(index + 1)}번 문서명`}
                value={item.documentName}
                maxLength={200}
                placeholder="문서명"
                onChange={(event) => {
                  const value = event.target.value;
                  onChange((prev) =>
                    prev.map((row) =>
                      row.key === item.key ? { ...row, documentName: value } : row,
                    ),
                  );
                }}
              />
              <Select
                value={item.assigneeUserUid === '' ? NO_ASSIGNEE_VALUE : item.assigneeUserUid}
                onValueChange={(value) => {
                  const nextAssignee = value === NO_ASSIGNEE_VALUE ? '' : (value ?? '');
                  onChange((prev) =>
                    prev.map((row) =>
                      row.key === item.key ? { ...row, assigneeUserUid: nextAssignee } : row,
                    ),
                  );
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="편집자">{assigneeName}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_ASSIGNEE_VALUE}>배정 없음</SelectItem>
                  {users.map((user) => (
                    <SelectItem key={user.uid} value={user.uid}>
                      {user.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="위로 이동"
                  disabled={index === 0}
                  onClick={() => onChange((prev) => moveCompositionItem(prev, item.key, -1))}
                >
                  ↑
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="아래로 이동"
                  disabled={index === items.length - 1}
                  onClick={() => onChange((prev) => moveCompositionItem(prev, item.key, 1))}
                >
                  ↓
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="복제"
                  onClick={() => onChange((prev) => duplicateCompositionItem(prev, item.key))}
                >
                  복제
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="삭제"
                  onClick={() => onChange((prev) => removeCompositionItem(prev, item.key))}
                >
                  삭제
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    )}
  </div>
);
