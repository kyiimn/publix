import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { FilePenLine } from 'lucide-react';
import { z } from 'zod';
import { ApiError, fetchApi, getErrorMessage } from '@publix/core';
import type { DocumentTemplateListResponse, DocumentTemplateResponse } from '@publix/dtp-dto';
import {
  Button,
  ContextMenuItem,
  DataTable,
  Input,
  useCrudRowMenu,
  useDebouncedSearch,
  useSaveRouteSearch,
  type OnChangeFn,
  type SortingState,
} from '@publix/ui';
import {
  createColumns,
  DocumentTemplateMetadataDialog,
  TemplateCreateActions,
} from '@/components/template';
import type { TitleListResponse } from '@/lib/list-responses';
import { buildDocumentTemplateListQuery } from '@/lib/template-list-query';

const publisherTemplateSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  titleUid: z.string().uuid().optional().catch(undefined),
});

const TemplateCatalogPage = (): React.ReactElement => {
  useSaveRouteSearch();
  const { search, page, limit, titleUid } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<DocumentTemplateListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [titleNames, setTitleNames] = React.useState<Map<string, string>>(new Map());
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [editing, setEditing] = React.useState<DocumentTemplateResponse | undefined>(undefined);
  const listSeqRef = React.useRef(0);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/templates',
        search: {
          search: debouncedValue,
          page: 1,
          limit,
          ...(titleUid !== undefined && { titleUid }),
        },
      });
    },
  });

  const refreshData = React.useCallback(async (): Promise<void> => {
    const seq = ++listSeqRef.current;
    try {
      setError(null);
      const qs = buildDocumentTemplateListQuery({
        search,
        page,
        limit,
        ...(titleUid !== undefined && { titleUid }),
      });
      const result = await fetchApi<DocumentTemplateListResponse>(`/document-templates${qs}`);
      if (seq === listSeqRef.current && result) setData(result);
    } catch (err) {
      if (seq === listSeqRef.current) {
        setError(getErrorMessage(err, '문서 템플릿 목록을 불러올 수 없습니다.'));
      }
    }
  }, [page, limit, search, titleUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  React.useEffect(() => {
    let cancelled = false;
    void fetchApi<TitleListResponse>('/titles?mine=true')
      .then((result) => {
        if (cancelled || !result) return;
        setTitleNames(new Map(result.items.map((title) => [title.uid, title.name])));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError((prev) => prev ?? getErrorMessage(err, '출판물을 불러올 수 없습니다.'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleOpenTemplateEditor = React.useCallback(
    (template: DocumentTemplateResponse): void => {
      void navigate({
        to: '/templates/$templateUid',
        params: { templateUid: template.uid },
      });
    },
    [navigate],
  );

  const handleEdit = React.useCallback((template: DocumentTemplateResponse): void => {
    setEditing(template);
  }, []);

  const columns = React.useMemo(
    () => createColumns({ titleLabel: (uid) => titleNames.get(uid) }),
    [titleNames],
  );

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<DocumentTemplateResponse>({
    subject: '문서 템플릿',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    editLabel: '정보 수정',
    onEdit: handleEdit,
    onDelete: async (template) => {
      try {
        await fetchApi(`/document-templates/${encodeURIComponent(template.uid)}`, {
          method: 'DELETE',
        });
        await refreshData();
      } catch (err) {
        if (err instanceof ApiError && err.code === 'TEMPLATE_IN_USE') {
          throw new Error('북 구성 템플릿에서 사용 중이므로 삭제할 수 없습니다.');
        }
        throw new Error(getErrorMessage(err, '문서 템플릿 삭제에 실패했습니다.'));
      }
    },
    extraItems: (template) => (
      <ContextMenuItem onClick={() => handleOpenTemplateEditor(template)}>
        <FilePenLine className="mr-2 h-4 w-4" />
        템플릿 편집
      </ContextMenuItem>
    ),
  });

  const titleOptions = React.useMemo(
    () => Array.from(titleNames.entries()).map(([uid, name]) => ({ uid, name })),
    [titleNames],
  );

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/templates',
        search: {
          search,
          page: next + 1,
          limit,
          ...(titleUid !== undefined && { titleUid }),
        },
      });
    },
    [page, search, limit, titleUid, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/templates',
        search: {
          search,
          page: 1,
          limit: next,
          ...(titleUid !== undefined && { titleUid }),
        },
      });
    },
    [search, limit, titleUid, navigate],
  );

  const handleClearTitleScope = React.useCallback((): void => {
    void navigate({
      to: '/templates',
      search: { search: '', page: 1, limit: 20 },
    });
  }, [navigate]);

  const scopedTitleName = titleUid !== undefined ? (titleNames.get(titleUid) ?? titleUid) : '';

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-bold">문서 템플릿</h1>
        {titleUid !== undefined && (
          <>
            <span
              data-template-title-scope
              className="rounded border px-2 py-0.5 text-xs text-muted-foreground"
            >
              출판물: {scopedTitleName} 범위
            </span>
            <Button size="sm" variant="outline" onClick={handleClearTitleScope}>
              전체 보기
            </Button>
          </>
        )}
      </div>
      {error !== null && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {contextMenuWrapper((onRowContextMenu) => (
        <DataTable
          columns={columns}
          data={data.items}
          serverSide
          total={data.total}
          pageCount={pageCount}
          sorting={sorting}
          onSortingChange={setSorting}
          pageIndex={page - 1}
          onPageIndexChange={handlePageIndexChange}
          pageSize={limit}
          onPageSizeChange={handlePageSizeChange}
          onRowDoubleClick={handleEdit}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Input
                placeholder="문서 템플릿명으로 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-52"
              />
              <div className="ml-auto">
                <TemplateCreateActions
                  titles={titleOptions}
                  onCreated={() => void refreshData()}
                  onOpenTemplateEditor={handleOpenTemplateEditor}
                />
              </div>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <DocumentTemplateMetadataDialog
        open={editing !== undefined}
        onOpenChange={(open) => {
          if (!open) setEditing(undefined);
        }}
        template={editing}
        titleLabel={(uid) => titleNames.get(uid)}
        onSaved={() => void refreshData()}
        onDeleted={() => void refreshData()}
      />
    </div>
  );
};

export const Route = createFileRoute('/_publisher/templates')({
  validateSearch: publisherTemplateSearchSchema,
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: TemplateCatalogPage,
});
