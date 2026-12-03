import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  Button,
  Checkbox,
  Input,
  Label,
} from '@publix/ui';
import type { ListDefinition } from 'layout-element/react';

export type DefineListsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lists: readonly ListDefinition[];
  onListsChange: (
    nextLists: ListDefinition[],
    renamedLists?: readonly { from: string; to: string }[],
  ) => void;
};

type StagedListItem = ListDefinition & {
  _originName?: string;
};

/**
 * 문서 레벨 명명 목록 정의(`DocumentData.lists`) 관리 다이얼로그 (InDesign Define Lists 대응).
 */
export const DefineListsDialog = ({
  open,
  onOpenChange,
  lists,
  onListsChange,
}: DefineListsDialogProps): React.ReactElement => {
  const [staged, setStaged] = React.useState<StagedListItem[]>(() =>
    lists.map((l) => ({ ...l, _originName: l.name })),
  );
  const [newName, setNewName] = React.useState('');
  const [editingName, setEditingName] = React.useState<string | null>(null);
  const [editingDraft, setEditingDraft] = React.useState('');
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setStaged(lists.map((l) => ({ ...l, _originName: l.name })));
      setNewName('');
      setEditingName(null);
      setEditingDraft('');
      setErrorMsg(null);
    }
  }, [open, lists]);

  const handleAdd = (): void => {
    const trimmed = newName.trim();
    if (!trimmed) {
      setErrorMsg('목록 이름을 입력하세요.');
      return;
    }
    if (staged.some((l) => l.name === trimmed)) {
      setErrorMsg(`이미 '${trimmed}' 목록이 존재합니다.`);
      return;
    }
    setStaged((prev) => [
      ...prev,
      { name: trimmed, continueAcrossStories: true, continueAcrossPages: true },
    ]);
    setNewName('');
    setErrorMsg(null);
  };

  const handleStartRename = (name: string): void => {
    setEditingName(name);
    setEditingDraft(name);
    setErrorMsg(null);
  };

  const handleCommitRename = (): void => {
    if (editingName === null) return;
    const trimmed = editingDraft.trim();
    if (!trimmed) {
      setErrorMsg('목록 이름을 입력하세요.');
      return;
    }
    if (trimmed !== editingName && staged.some((l) => l.name === trimmed)) {
      setErrorMsg(`이미 '${trimmed}' 목록이 존재합니다.`);
      return;
    }
    if (trimmed !== editingName) {
      setStaged((prev) =>
        prev.map((l) => (l.name === editingName ? { ...l, name: trimmed } : l)),
      );
    }
    setEditingName(null);
    setEditingDraft('');
    setErrorMsg(null);
  };

  const handleToggle = (
    name: string,
    field: 'continueAcrossStories' | 'continueAcrossPages',
  ): void => {
    setStaged((prev) =>
      prev.map((l) => {
        if (l.name !== name) return l;
        const current = l[field] !== false;
        return { ...l, [field]: !current };
      }),
    );
  };

  const handleDelete = (name: string): void => {
    if (editingName === name) {
      setEditingName(null);
      setEditingDraft('');
    }
    setStaged((prev) => prev.filter((l) => l.name !== name));
  };

  const handleSave = (): void => {
    const renamedLists: { from: string; to: string }[] = [];
    const cleanLists: ListDefinition[] = staged.map(({ _originName, ...rest }) => {
      if (_originName && _originName !== rest.name) {
        renamedLists.push({ from: _originName, to: rest.name });
      }
      return rest;
    });
    if (renamedLists.length > 0) {
      onListsChange(cleanLists, renamedLists);
    } else {
      onListsChange(cleanLists);
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>목록 정의 (Define Lists)</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className="flex items-center gap-2">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="새 목록 이름 (예: 그림, 표, 장)"
              data-testid="define-lists-new-name"
              className="h-8 text-xs flex-1"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAdd();
                }
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="define-lists-add-btn"
              onClick={handleAdd}
            >
              추가
            </Button>
          </div>
          {errorMsg && (
            <p className="text-xs text-destructive" data-testid="define-lists-error">
              {errorMsg}
            </p>
          )}

          <div className="border rounded-md divide-y max-h-60 overflow-y-auto">
            {staged.length === 0 ? (
              <div className="p-4 text-xs text-muted-foreground text-center">
                정의된 명명 목록이 없습니다.
              </div>
            ) : (
              staged.map((item) => (
                <div
                  key={item.name}
                  className="p-2.5 flex flex-col gap-1.5"
                  data-testid={`define-lists-item-${item.name}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    {editingName === item.name ? (
                      <div className="flex items-center gap-1.5 flex-1">
                        <Input
                          value={editingDraft}
                          onChange={(e) => setEditingDraft(e.target.value)}
                          data-testid={`define-lists-rename-input-${item.name}`}
                          className="h-6 text-xs flex-1"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleCommitRename();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setEditingName(null);
                              setEditingDraft('');
                            }
                          }}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-xs"
                          data-testid={`define-lists-rename-confirm-${item.name}`}
                          onClick={handleCommitRename}
                        >
                          확인
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs font-medium">{item.name}</span>
                    )}
                    <div className="flex items-center gap-1">
                      {editingName !== item.name && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs"
                          data-testid={`define-lists-rename-btn-${item.name}`}
                          onClick={() => handleStartRename(item.name)}
                        >
                          이름 변경
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs text-destructive"
                        data-testid={`define-lists-delete-${item.name}`}
                        onClick={() => handleDelete(item.name)}
                      >
                        삭제
                      </Button>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-muted-foreground">
                    <Label className="flex items-center gap-1.5 text-xs font-normal cursor-pointer">
                      <Checkbox
                        checked={item.continueAcrossStories !== false}
                        onCheckedChange={() => handleToggle(item.name, 'continueAcrossStories')}
                        data-testid={`define-lists-stories-${item.name}`}
                      />
                      <span>스토리/프레임 간 이어쓰기</span>
                    </Label>
                    <Label className="flex items-center gap-1.5 text-xs font-normal cursor-pointer">
                      <Checkbox
                        checked={item.continueAcrossPages !== false}
                        onCheckedChange={() => handleToggle(item.name, 'continueAcrossPages')}
                        data-testid={`define-lists-pages-${item.name}`}
                      />
                      <span>페이지 경계 넘어 이어쓰기</span>
                    </Label>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button type="button" data-testid="define-lists-save-btn" onClick={handleSave}>
            저장
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
