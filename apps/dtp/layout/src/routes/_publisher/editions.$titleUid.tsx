import * as React from 'react';
import { createFileRoute, Link, redirect, useNavigate } from '@tanstack/react-router';
import { fetchApi, getErrorMessage } from '@publix/core';
import type {
  CreateEditionRequest,
  DocumentListResponse,
  DocumentResponse,
  DocumentTemplateListResponse,
  DocumentTemplateResponse,
  EditionListResponse,
  EditionResponse,
  EditionStatus,
  ForkEditionRequest,
  OutputPresetResponse,
  TitleResponse,
  UpdateEditionRequest,
} from '@publix/dtp-dto';
import { Button } from '@publix/ui';
import { Plus } from 'lucide-react';
import { DocumentDialog, type DocumentFormData } from '@/components/document';
import {
  EditionDialog,
  EditionStatusDialog,
  ForkDialog,
  formatEditionStatus,
} from '@/components/edition';
import { resolveSubmitError } from '@/lib/resolve-submit-error';
import { collectEditionBookSyncDrift, loadSourceDocumentTemplateData } from '@/lib/book';
import { SaveAsTemplateDialog } from '@/components/template';
import type { OutputPresetListResponse } from '@/lib/list-responses';

const EditionListPage = (): React.ReactElement => {
  const { titleUid } = Route.useParams();
  const navigate = useNavigate();
  const [title, setTitle] = React.useState<TitleResponse | null>(null);
  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [documentsByEdition, setDocumentsByEdition] = React.useState<
    Record<string, DocumentResponse[]>
  >({});
  const [templates, setTemplates] = React.useState<DocumentTemplateResponse[]>([]);
  const [outputPresets, setOutputPresets] = React.useState<OutputPresetResponse[]>([]);
  const [truncatedNotice, setTruncatedNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [editionDialogOpen, setEditionDialogOpen] = React.useState(false);
  const [statusEdition, setStatusEdition] = React.useState<EditionResponse | undefined>(undefined);
  const [forkEdition, setForkEdition] = React.useState<EditionResponse | undefined>(undefined);
  const [documentDialogOpen, setDocumentDialogOpen] = React.useState(false);
  const [documentEditionUid, setDocumentEditionUid] = React.useState('');
  const [templateOpen, setTemplateOpen] = React.useState(false);
  const [templateData, setTemplateData] = React.useState<Record<string, unknown> | null>(null);
  const [templateInitialName, setTemplateInitialName] = React.useState('');
  const [templateLoading, setTemplateLoading] = React.useState(false);
  const templateSeqRef = React.useRef(0);
  const refreshSeqRef = React.useRef(0);

  React.useEffect(() => {
    templateSeqRef.current += 1;
    refreshSeqRef.current += 1;
    setTemplateOpen(false);
    setTemplateData(null);
    setTemplateInitialName('');
    setTemplateLoading(false);
  }, [titleUid]);

  const refreshData = React.useCallback(async (): Promise<void> => {
    const seq = ++refreshSeqRef.current;
    try {
      setError(null);
      const data = await fetchApi<EditionListResponse>(
        `/editions?titleUid=${encodeURIComponent(titleUid)}&page=1&limit=100`,
      );
      if (seq !== refreshSeqRef.current) return;
      const items = data?.items ?? [];
      setEditions(items);
      let truncated = (data?.total ?? 0) > items.length;
      const docsEntries = await Promise.all(
        items.map(async (edition) => {
          const docs = await fetchApi<DocumentListResponse>(
            `/documents?editionUid=${encodeURIComponent(edition.uid)}&page=1&limit=100`,
          );
          const docItems = docs?.items ?? [];
          if ((docs?.total ?? 0) > docItems.length) truncated = true;
          return [edition.uid, docItems] as const;
        }),
      );
      if (seq !== refreshSeqRef.current) return;
      setDocumentsByEdition(Object.fromEntries(docsEntries));
      setTruncatedNotice(truncated ? '항목이 많아 처음 100건만 표시하고 있습니다.' : null);
    } catch (err) {
      if (seq === refreshSeqRef.current) setError(getErrorMessage(err));
    }
  }, [titleUid]);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const titleRes = await fetchApi<TitleResponse>(
          `/titles/${encodeURIComponent(titleUid)}`,
        );
        if (!cancelled && titleRes !== undefined) setTitle(titleRes);
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err, '출판물 정보를 불러올 수 없습니다.'));
      }
      try {
        const templatesRes = await fetchApi<DocumentTemplateListResponse>(
          `/document-templates?titleUid=${encodeURIComponent(titleUid)}`,
        );
        if (!cancelled) setTemplates(templatesRes?.items ?? []);
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err, '문서 템플릿 목록을 불러올 수 없습니다.'));
      }
      try {
        const presetsRes = await fetchApi<OutputPresetListResponse>(
          '/resources/output-presets?sortBy=name&sortOrder=asc',
        );
        if (!cancelled) setOutputPresets(presetsRes?.items ?? []);
      } catch {
        // Output preset list is optional when rendering editions.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [titleUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const handleOpenEditor = React.useCallback(
    (documentUid: string): void => {
      void navigate({
        to: '/editor/$documentUid',
        params: { documentUid },
      });
    },
    [navigate],
  );

  const handleLoadEdition = React.useCallback(async (uid: string): Promise<EditionResponse> => {
    const result = await fetchApi<EditionResponse>(`/editions/${encodeURIComponent(uid)}`);
    if (result === undefined) throw new Error('발행 단위를 불러올 수 없습니다.');
    return result;
  }, []);

  const handleEditionSubmit = React.useCallback(
    async (
      payload: { create: CreateEditionRequest; update: UpdateEditionRequest },
      isEdit: boolean,
      editionUid?: string,
    ): Promise<void> => {
      try {
        if (isEdit && editionUid !== undefined) {
          await fetchApi<EditionResponse>(`/editions/${encodeURIComponent(editionUid)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload.update),
          });
        } else {
          await fetchApi<EditionResponse>('/editions', {
            method: 'POST',
            body: JSON.stringify({ ...payload.create, titleUid }),
          });
        }
        await refreshData();
      } catch (err) {
        throw new Error(resolveSubmitError(err, '발행 단위 생성에 실패했습니다.'));
      }
    },
    [refreshData, titleUid],
  );

  const handleEditionDelete = React.useCallback(
    async (editionUid: string): Promise<void> => {
      await fetchApi(`/editions/${encodeURIComponent(editionUid)}`, { method: 'DELETE' });
      await refreshData();
    },
    [refreshData],
  );

  const handleStatusChange = React.useCallback(
    async (edition: EditionResponse, to: EditionStatus): Promise<void> => {
      try {
        await fetchApi<EditionResponse>(`/editions/${encodeURIComponent(edition.uid)}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ to }),
        });
        await refreshData();
      } catch (err) {
        throw new Error(resolveSubmitError(err, '상태 변경에 실패했습니다.'));
      }
    },
    [refreshData],
  );

  const handleFork = React.useCallback(
    async (edition: EditionResponse, payload: ForkEditionRequest): Promise<void> => {
      try {
        await fetchApi<EditionResponse>(`/editions/${encodeURIComponent(edition.uid)}/fork`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        await refreshData();
      } catch (err) {
        throw new Error(resolveSubmitError(err, '발행 단위 복제에 실패했습니다.'));
      }
    },
    [refreshData],
  );

  const handleOpenTemplateCatalog = React.useCallback((): void => {
    void navigate({
      to: '/templates',
      search: { search: '', page: 1, limit: 20, titleUid },
    });
  }, [navigate, titleUid]);

  const handleOpenSaveTemplate = React.useCallback(
    async (doc: DocumentResponse): Promise<void> => {
      const seq = ++templateSeqRef.current;
      setError(null);
      setTemplateLoading(true);
      try {
        const source = await loadSourceDocumentTemplateData(doc.uid);
        if (seq !== templateSeqRef.current) return;
        if (source === null) {
          setError('문서 내용을 불러올 수 없습니다.');
          return;
        }
        setTemplateData(source.data);
        setTemplateInitialName(source.title);
        setTemplateOpen(true);
      } catch (err) {
        if (seq === templateSeqRef.current) {
          setError(getErrorMessage(err, '문서 내용을 불러올 수 없습니다.'));
        }
      } finally {
        if (seq === templateSeqRef.current) {
          setTemplateLoading(false);
        }
      }
    },
    [],
  );

  const handleLoadDocument = React.useCallback(async (uid: string): Promise<DocumentResponse> => {
    const result = await fetchApi<DocumentResponse>(`/documents/${encodeURIComponent(uid)}`);
    if (result === undefined) throw new Error('문서를 불러올 수 없습니다.');
    return result;
  }, []);

  const handleDocumentSubmit = React.useCallback(
    async (formData: DocumentFormData, isEdit: boolean, documentUid?: string): Promise<void> => {
      try {
        if (isEdit && documentUid !== undefined) {
          await fetchApi<DocumentResponse>(`/documents/${encodeURIComponent(documentUid)}`, {
            method: 'PATCH',
            body: JSON.stringify({ title: formData.title }),
          });
        } else {
          await fetchApi<DocumentResponse>('/documents', {
            method: 'POST',
            body: JSON.stringify({
              editionUid: formData.editionUid,
              title: formData.title,
              ...(formData.documentTemplateUid !== '' && {
                documentTemplateUid: formData.documentTemplateUid,
              }),
            }),
          });
        }
        await refreshData();
      } catch (err) {
        throw new Error(
          resolveSubmitError(err, `문서 ${isEdit ? '수정' : '생성'}에 실패했습니다.`),
        );
      }
    },
    [refreshData],
  );

  const handleDocumentDelete = React.useCallback(
    async (documentUid: string): Promise<void> => {
      await fetchApi(`/documents/${encodeURIComponent(documentUid)}`, { method: 'DELETE' });
      await refreshData();
    },
    [refreshData],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-auto pr-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold">{title?.name ?? '발행 단위'}</h1>
          <Link to="/" className="text-sm text-muted-foreground underline-offset-2 hover:underline">
            ← 출판물 목록
          </Link>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={handleOpenTemplateCatalog}>
            문서 템플릿
          </Button>
          <Button onClick={() => setEditionDialogOpen(true)} disabled={title === null}>
            <Plus />
            발행 단위 추가
          </Button>
        </div>
      </div>
      {error !== null && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {truncatedNotice !== null && (
        <div role="status" className="text-xs text-muted-foreground">
          {truncatedNotice}
        </div>
      )}
      {editions.length === 0 ? (
        <p className="text-sm text-muted-foreground">발행 단위가 없습니다.</p>
      ) : (
        editions.map((edition) => {
          const docs = documentsByEdition[edition.uid] ?? [];
          return (
            <section key={edition.uid} className="rounded border">
              <header className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-4 py-2">
                <h2 className="font-semibold">{edition.name}</h2>
                <span className="rounded border px-2 py-0.5 text-xs text-muted-foreground">
                  {formatEditionStatus(edition.status)}
                </span>
                <div className="ml-auto flex items-center gap-1">
                  <Button size="sm" variant="outline" onClick={() => setStatusEdition(edition)}>
                    상태 변경
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={title === null}
                    onClick={() => setForkEdition(edition)}
                  >
                    복제
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setDocumentEditionUid(edition.uid);
                      setDocumentDialogOpen(true);
                    }}
                  >
                    문서 추가
                  </Button>
                </div>
              </header>
              <ul className="divide-y">
                {docs.length === 0 ? (
                  <li className="px-4 py-2 text-sm text-muted-foreground">문서가 없습니다.</li>
                ) : (
                  docs.map((doc) => (
                    <li key={doc.uid} className="flex items-center gap-2 px-4 py-2 text-sm">
                      <span>{doc.title}</span>
                      <span className="text-xs text-muted-foreground">v{doc.version}</span>
                      <div className="ml-auto flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={templateLoading}
                          onClick={() => void handleOpenSaveTemplate(doc)}
                        >
                          템플릿으로 저장
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleOpenEditor(doc.uid)}
                        >
                          편집기 열기
                        </Button>
                      </div>
                    </li>
                  ))
                )}
              </ul>
            </section>
          );
        })
      )}

      <EditionDialog
        open={editionDialogOpen}
        onOpenChange={setEditionDialogOpen}
        onSaved={() => undefined}
        titles={title !== null ? [title] : []}
        outputPresets={outputPresets}
        onLoadData={handleLoadEdition}
        onSubmit={handleEditionSubmit}
        onDelete={handleEditionDelete}
      />
      <EditionStatusDialog
        open={statusEdition !== undefined}
        onOpenChange={(open) => {
          if (!open) setStatusEdition(undefined);
        }}
        edition={statusEdition}
        onSubmit={handleStatusChange}
        checkSyncDrift={(edition) => collectEditionBookSyncDrift(edition.uid)}
      />
      <ForkDialog
        open={forkEdition !== undefined}
        onOpenChange={(open) => {
          if (!open) setForkEdition(undefined);
        }}
        edition={forkEdition}
        publicationType={title?.publicationType ?? 'BOOK'}
        onSubmit={handleFork}
      />
      <DocumentDialog
        open={documentDialogOpen}
        onOpenChange={setDocumentDialogOpen}
        onSaved={() => undefined}
        editions={editions}
        defaultEditionUid={documentEditionUid}
        templates={templates}
        onLoadData={handleLoadDocument}
        onSubmit={handleDocumentSubmit}
        onDelete={handleDocumentDelete}
      />
      <SaveAsTemplateDialog
        open={templateOpen}
        onOpenChange={(open) => {
          setTemplateOpen(open);
          if (!open) setTemplateData(null);
        }}
        data={templateData}
        titleUid={titleUid}
        defaultScope="title"
        initialName={templateInitialName}
        onCreated={(created) =>
          setTemplates((prev) =>
            prev.some((item) => item.uid === created.uid) ? prev : [...prev, created],
          )
        }
        createdActions={(created) => (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void navigate({
                to: '/template-editor/$templateUid',
                params: { templateUid: created.uid },
              })
            }
          >
            작성 화면에서 열기
          </Button>
        )}
      />
    </div>
  );
};

export const Route = createFileRoute('/_publisher/editions/$titleUid')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: EditionListPage,
});
