import * as React from 'react';
import type { DocumentTemplateResponse, UserOptionListResponse } from '@publix/dtp-dto';
import {
  Button,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
} from '@publix/ui';

export type BookCompositionItemForm = {
  key: string;
  documentTemplateUid: string;
  documentName: string;
  assigneeUserUid: string;
  isStyleSource: boolean;
  sourceSlotUid: string;
  expectedPages: string;
};

const NO_ASSIGNEE_VALUE = '__none__';

let nextKeySeed = 0;
const createItemKey = (): string => {
  nextKeySeed += 1;
  return `book-composition-item-${String(nextKeySeed)}`;
};

export const createEmptyBookCompositionItem = (): BookCompositionItemForm => ({
  key: createItemKey(),
  documentTemplateUid: '',
  documentName: '',
  assigneeUserUid: '',
  isStyleSource: false,
  sourceSlotUid: '',
  expectedPages: '',
});

export const addBookCompositionItem = (
  items: readonly BookCompositionItemForm[],
): BookCompositionItemForm[] => [...items, createEmptyBookCompositionItem()];

export const removeBookCompositionItem = (
  items: readonly BookCompositionItemForm[],
  key: string,
): BookCompositionItemForm[] => items.filter((item) => item.key !== key);

export const moveBookCompositionItem = (
  items: readonly BookCompositionItemForm[],
  key: string,
  direction: -1 | 1,
): BookCompositionItemForm[] => {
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

export const duplicateBookCompositionItem = (
  items: readonly BookCompositionItemForm[],
  key: string,
): BookCompositionItemForm[] => {
  const index = items.findIndex((item) => item.key === key);
  if (index < 0) return [...items];
  const source = items[index];
  if (source === undefined) return [...items];
  const duplicate: BookCompositionItemForm = {
    ...source,
    key: createItemKey(),
    documentName: `${source.documentName} (복제)`,
    isStyleSource: false,
    sourceSlotUid: '',
  };
  return [...items.slice(0, index + 1), duplicate, ...items.slice(index + 1)];
};

type BookCompositionItemListEditorProps = {
  items: readonly BookCompositionItemForm[];
  templates: readonly DocumentTemplateResponse[];
  users: UserOptionListResponse['items'];
  onChange: (updater: (prev: readonly BookCompositionItemForm[]) => BookCompositionItemForm[]) => void;
  getNewItemDefaults?: (nextIndex: number) => Partial<Omit<BookCompositionItemForm, 'key'>>;
  listClassName?: string | undefined;
};

export const BookCompositionItemListEditor = ({
  items,
  templates,
  users,
  onChange,
  getNewItemDefaults,
  listClassName,
}: BookCompositionItemListEditorProps): React.ReactElement => {
  const styleSourceKey =
    items.find((item) => item.isStyleSource)?.key ?? items[0]?.key ?? '';

  return (
  <div className="grid gap-2">
    <div className="flex items-center justify-between">
      <Label>문서 항목</Label>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() =>
          onChange((prev) => {
            const created: BookCompositionItemForm = {
              ...createEmptyBookCompositionItem(),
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
      <RadioGroup
        value={styleSourceKey}
        onValueChange={(value) => {
          if (typeof value !== 'string') return;
          onChange((prev) =>
            prev.map((row) => ({ ...row, isStyleSource: row.key === value })),
          );
        }}
        className={`gap-0 divide-y rounded border ${listClassName ?? ''}`}
      >
        {items.map((item, index) => {
          const templateName =
            templates.find((template) => template.uid === item.documentTemplateUid)?.name ??
            '문서 템플릿 선택';
          const assigneeName =
            users.find((user) => user.uid === item.assigneeUserUid)?.name ?? '배정 없음';
          return (
            <div
              key={item.key}
              className="grid grid-cols-[auto_1fr_1fr_1fr_5.5rem_auto] items-center gap-2 px-3 py-2"
            >
              <div className="flex items-center gap-1.5">
                <RadioGroupItem
                  value={item.key}
                  id={`book-composition-style-source-${item.key}`}
                  aria-label={`${String(index + 1)}번 항목 스타일 소스`}
                />
                <Label
                  htmlFor={`book-composition-style-source-${item.key}`}
                  className="cursor-pointer text-xs"
                >
                  스타일 소스
                </Label>
              </div>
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
              <div>
                <Label
                  htmlFor={`book-composition-expected-pages-${item.key}`}
                  className="sr-only"
                >
                  예정 쪽수
                </Label>
                <UnitInput
                  id={`book-composition-expected-pages-${item.key}`}
                  min={1}
                  step={1}
                  placeholder="예정 쪽수"
                  value={item.expectedPages === '' ? null : Number(item.expectedPages)}
                  onChange={(event) => {
                    const value = event.target.value;
                    onChange((prev) =>
                      prev.map((row) =>
                        row.key === item.key ? { ...row, expectedPages: value } : row,
                      ),
                    );
                  }}
                />
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="위로 이동"
                  disabled={index === 0}
                  onClick={() => onChange((prev) => moveBookCompositionItem(prev, item.key, -1))}
                >
                  ↑
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="아래로 이동"
                  disabled={index === items.length - 1}
                  onClick={() => onChange((prev) => moveBookCompositionItem(prev, item.key, 1))}
                >
                  ↓
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="복제"
                  onClick={() => onChange((prev) => duplicateBookCompositionItem(prev, item.key))}
                >
                  복제
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="삭제"
                  onClick={() => onChange((prev) => removeBookCompositionItem(prev, item.key))}
                >
                  삭제
                </Button>
              </div>
            </div>
          );
        })}
      </RadioGroup>
    )}
  </div>
  );
};
