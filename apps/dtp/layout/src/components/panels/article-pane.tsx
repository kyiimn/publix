import * as React from 'react';
import type { ColumnDef } from '@publix/ui';
import { Plus } from 'lucide-react';
import { ApiError, buildQueryString, createLogger, fetchApi, getErrorMessage } from '@publix/core';
import type { ArticleListResponse, ArticleResponse } from '@publix/dtp-dto';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DataTable,
  DataTableColumnHeader,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
  toast,
} from '@publix/ui';
import {
  EditorContextMenu,
  useEditManagerContext,
  type ContextMenuItemDescriptor,
  type PanelSlotProps,
} from '@publix/layout-editor';
import { formatDate } from '@publix/dtp-ui';
import { useEditorContext } from './editor-context';
import { addArticleToPlaceGun } from './place-gun-helpers';

const logger = createLogger('EditorArticlePane');
const LIST_LIMIT = 100;

/**
 * Truncates an article body for the compact table preview.
 *
 * @param body - Article body (`null` when empty).
 * @param max - Maximum characters before truncation.
 * @returns Truncated body text (empty string for `null`).
 */
const truncateBody = (body: string | null, max = 60): string => {
  const text = body ?? '';
  return text.length <= max ? text : `${text.slice(0, max)}…`;
};

const articlePaneColumns: ColumnDef<ArticleResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="제목" />,
  },
  {
    accessorKey: 'body',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="본문" />,
    cell: ({ row }) => truncateBody(row.original.body),
  },
  {
    accessorKey: 'version',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="버전" />,
  },
  {
    accessorKey: 'updatedAt',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="수정일" />,
    cell: ({ row }) => formatDate(row.original.updatedAt),
  },
];

type ArticleFormState = {
  name: string;
  body: string;
};

const EMPTY_FORM: ArticleFormState = { name: '', body: '' };

/**
 * DTP 기사 사이드바 패널 — 제목 스코프 기사를 나열·등록·수정·삭제하고
 * Place Gun에 장전한다. 신문(CTS)과 달리 게재일·판·섹션 필터가 없다.
 *
 * @param _props - `@publix/layout-editor` 사이드바가 공급하는 패널 props (미사용).
 * @returns 기사 패널 엘리먼트.
 * @throws 이 컴포넌트는 throw하지 않는다 — fetch 오류는 인라인으로 렌더한다.
 */
export function ArticlePane(_props: PanelSlotProps): React.ReactElement {
  const editorContext = useEditorContext();
  const titleUid = editorContext?.titleUid;
  const editManager = useEditManagerContext();

  const [data, setData] = React.useState<ArticleListResponse>({ items: [], total: 0 });
  const [selectedArticle, setSelectedArticle] = React.useState<ArticleResponse | null>(null);
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'create' | 'edit'>('create');
  const [editingArticle, setEditingArticle] = React.useState<ArticleResponse | null>(null);
  const [form, setForm] = React.useState<ArticleFormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [contextMenuOpen, setContextMenuOpen] = React.useState(false);
  const [contextMenuAnchor, setContextMenuAnchor] = React.useState<DOMRect | null>(null);

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!titleUid) {
      setData({ items: [], total: 0 });
      return;
    }
    try {
      const qs = buildQueryString({ titleUid, page: 1, limit: LIST_LIMIT });
      const result = await fetchApi<ArticleListResponse>(`/articles${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `기사 목록을 불러올 수 없습니다. ${getErrorMessage(err)}`
          : '기사 목록을 불러올 수 없습니다.';
      toast.add({ type: 'error', description: message });
      logger.error('Failed to load articles', { err });
    }
  }, [titleUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const startCreate = React.useCallback((): void => {
    setMode('create');
    setEditingArticle(null);
    setForm(EMPTY_FORM);
    setEditorOpen(true);
  }, []);

  const openEditor = React.useCallback((article: ArticleResponse): void => {
    setMode('edit');
    setEditingArticle(article);
    setForm({ name: article.name, body: article.body ?? '' });
    setEditorOpen(true);
  }, []);

  const closeEditor = React.useCallback((): void => {
    setEditorOpen(false);
    setEditingArticle(null);
    setForm(EMPTY_FORM);
  }, []);

  const handleRowDoubleClick = React.useCallback(
    (article: ArticleResponse): void => {
      if (editManager) addArticleToPlaceGun(editManager, article);
    },
    [editManager],
  );

  const handleRowContextMenu = React.useCallback((article: ArticleResponse, event: React.MouseEvent): void => {
    setSelectedArticle(article);
    setContextMenuAnchor(new DOMRect(event.clientX, event.clientY, 0, 0));
    setContextMenuOpen(true);
  }, []);

  const handleContextMenuDelete = React.useCallback((article: ArticleResponse): void => {
    setEditingArticle(article);
    setDeleteAlertOpen(true);
  }, []);

  const contextMenuItems = React.useMemo<ContextMenuItemDescriptor[]>(() => {
    if (!selectedArticle) {
      return [
        {
          type: 'item',
          label: 'Place Gun에 추가',
          onSelect: (): void => {},
          disabled: true,
        },
      ];
    }
    return [
      {
        type: 'item',
        label: 'Place Gun에 추가',
        onSelect: (): void => {
          if (editManager) addArticleToPlaceGun(editManager, selectedArticle);
        },
      },
      { type: 'separator' },
      {
        type: 'item',
        label: '편집',
        onSelect: (): void => {
          openEditor(selectedArticle);
        },
      },
      { type: 'separator' },
      {
        type: 'item',
        label: '삭제',
        onSelect: (): void => {
          handleContextMenuDelete(selectedArticle);
        },
        destructive: true,
      },
    ];
  }, [selectedArticle, editManager, openEditor, handleContextMenuDelete]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (!titleUid) {
        toast.add({ type: 'error', description: '제목 정보가 없습니다.' });
        return;
      }
      if (form.name.trim() === '') {
        toast.add({ type: 'error', description: '제목을 입력하세요.' });
        return;
      }
      setSubmitting(true);
      try {
        if (mode === 'create') {
          await fetchApi<ArticleResponse>('/articles', {
            method: 'POST',
            body: JSON.stringify({
              titleUid,
              name: form.name,
              ...(form.body ? { body: form.body } : {}),
            }),
          });
        } else if (editingArticle) {
          const patch: Record<string, unknown> = {};
          if (form.name !== editingArticle.name) patch.name = form.name;
          if (form.body !== (editingArticle.body ?? '')) patch.body = form.body || null;
          await fetchApi<ArticleResponse>(`/articles/${editingArticle.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(patch),
          });
        }
        await refreshData();
        closeEditor();
      } catch (err) {
        toast.add({ type: 'error', description: getErrorMessage(err) });
        logger.error('Failed to save article', { err });
      } finally {
        setSubmitting(false);
      }
    },
    [titleUid, form, mode, editingArticle, refreshData, closeEditor],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    const target = editingArticle;
    if (!target) return;
    setSubmitting(true);
    try {
      await fetchApi(`/articles/${target.uid}`, { method: 'DELETE' });
      await refreshData();
      setDeleteAlertOpen(false);
      closeEditor();
      setSelectedArticle((prev) => (prev?.uid === target.uid ? null : prev));
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err) });
      logger.error('Failed to delete article', { err });
    } finally {
      setSubmitting(false);
    }
  }, [editingArticle, refreshData, closeEditor]);

  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <div className="flex items-center gap-1.5">
        <div className="flex-1" />
        <Button type="button" onClick={startCreate} disabled={!titleUid}>
          <Plus className="size-4" />
          등록
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <>
          <div
            className="flex h-full flex-col overflow-hidden"
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenuAnchor(new DOMRect(e.clientX, e.clientY, 0, 0));
              setContextMenuOpen(true);
            }}
          >
            <DataTable
              columns={articlePaneColumns}
              data={data.items}
              hidePagination
              onRowDoubleClick={handleRowDoubleClick}
              onRowContextMenu={handleRowContextMenu}
            />
          </div>
          <EditorContextMenu
            open={contextMenuOpen}
            anchorRect={contextMenuAnchor}
            items={contextMenuItems}
            onClose={() => setContextMenuOpen(false)}
          />
        </>
      </div>

      <Dialog open={editorOpen} onOpenChange={setEditorOpen} disablePointerDismissal>
        <DialogContent className="sm:max-w-lg" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{mode === 'create' ? '기사 등록' : '기사 수정'}</DialogTitle>
            <DialogDescription>제목 스코프의 기사를 등록하거나 수정합니다.</DialogDescription>
          </DialogHeader>
          <form id="article-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="article-name">
                제목 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="article-name"
                value={form.name}
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                placeholder="기사 제목을 입력하세요"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="article-body">본문</Label>
              <Textarea
                id="article-body"
                value={form.body}
                onChange={(event) => setForm((prev) => ({ ...prev, body: event.target.value }))}
                placeholder="본문을 입력하세요"
                rows={6}
              />
            </div>
          </form>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="article-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>기사 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{editingArticle?.name}&quot; 기사를 삭제하시겠습니까? 이 작업은 되돌릴 수
              없습니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>취소</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void handleDelete()} disabled={submitting}>
              {submitting ? '삭제 중...' : '삭제'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
