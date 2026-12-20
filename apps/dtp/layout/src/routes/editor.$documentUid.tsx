import * as React from 'react';
import { createFileRoute, Link, redirect, useNavigate } from '@tanstack/react-router';
import { ApiError, fetchApi, getApiOrigin, getErrorMessage } from '@publix/core';
import { Button } from '@publix/ui';
import {
  LayoutEditor,
  DTP_PROFILE,
  UnitProvider,
  type BookHostAdapter,
  type LayoutEditorHandle,
} from '@publix/layout-editor';
import type {
  BookListResponse,
  DocumentContentResponse,
  DocumentResponse,
  EditionResponse,
} from '@publix/dtp-dto';
import type { DocumentData } from 'layout-element/react';
import { releaseAssetImageCache } from '@/lib/asset-image-loader';
import { createApiBookAdapter } from '@/lib/book';
import {
  buildDocumentLockPath,
  createDocumentLockApi,
  createDocumentLockController,
  type DocumentLockController,
  type DocumentLockState,
} from '@/lib/document-lock';
import { setLayoutResourceTitleUid } from '@/lib/layout-loader';
import { useAuth } from '@/stores/auth-store';

const EditorPage = (): React.ReactElement => {
  const { documentUid } = Route.useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const editorRef = React.useRef<LayoutEditorHandle | null>(null);
  const mountedRef = React.useRef(true);
  const lockControllerRef = React.useRef<DocumentLockController | null>(null);
  const documentVersionsRef = React.useRef<Map<string, number>>(new Map());
  const [documentData, setDocumentData] = React.useState<DocumentData | null>(null);
  const [version, setVersion] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const [bookAdapter, setBookAdapter] = React.useState<BookHostAdapter | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [versionConflict, setVersionConflict] = React.useState(false);
  const [status, setStatus] = React.useState<string | null>(null);
  const [lockState, setLockState] = React.useState<DocumentLockState>({
    status: 'idle',
    lockExpiresAt: null,
  });

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setLayoutResourceTitleUid(null);
      releaseAssetImageCache();
    };
  }, []);

  React.useEffect(() => {
    const controller = createDocumentLockController(documentUid, createDocumentLockApi(), {
      onStateChange: (next) => {
        if (mountedRef.current) setLockState(next);
      },
    });
    lockControllerRef.current = controller;
    void controller.acquire();

    const releaseOnUnload = (): void => {
      if (controller.getState().status !== 'locked') return;
      const origin = getApiOrigin();
      void fetch(`${origin}${buildDocumentLockPath(documentUid)}`, {
        method: 'DELETE',
        credentials: 'include',
        keepalive: true,
      }).catch(() => undefined);
    };

    window.addEventListener('pagehide', releaseOnUnload);
    window.addEventListener('beforeunload', releaseOnUnload);
    return () => {
      window.removeEventListener('pagehide', releaseOnUnload);
      window.removeEventListener('beforeunload', releaseOnUnload);
      lockControllerRef.current = null;
      void controller.release();
    };
  }, [documentUid]);

  const loadDocument = React.useCallback(
    async (cancelled: () => boolean): Promise<boolean> => {
      try {
        const encodedDocUid = encodeURIComponent(documentUid);
        const [meta, content] = await Promise.all([
          fetchApi<DocumentResponse>(`/documents/${encodedDocUid}`),
          fetchApi<DocumentContentResponse>(`/documents/${encodedDocUid}/content`),
        ]);
        if (cancelled()) return false;
        if (meta === undefined || content === undefined) {
          setError('문서를 찾을 수 없습니다.');
          return false;
        }
        const edition = await fetchApi<EditionResponse>(
          `/editions/${encodeURIComponent(meta.editionUid)}`,
        );
        if (cancelled()) return false;
        if (edition === undefined) {
          setError('발행 단위 정보를 찾을 수 없습니다.');
          return false;
        }
        setLayoutResourceTitleUid(edition.titleUid);
        documentVersionsRef.current.set(documentUid, content.version);
        setVersion(content.version);
        setDocumentData(content.data as DocumentData);
        try {
          const books = await fetchApi<BookListResponse>(
            `/books?editionUid=${encodeURIComponent(meta.editionUid)}&documentUid=${encodeURIComponent(documentUid)}`,
          );
          const summary = books?.items?.[0];
          if (summary !== undefined && !cancelled()) {
            const adapter = await createApiBookAdapter({
              bookUid: summary.uid,
              activeDocumentId: documentUid,
              edition,
              documentVersions: documentVersionsRef.current,
              onDocumentVersionChange: (changedDocUid, nextVersion) => {
                if (mountedRef.current && changedDocUid === documentUid) {
                  setVersion(nextVersion);
                }
              },
              onOpenDocument: async (id) => {
                await navigate({ to: '/editor/$documentUid', params: { documentUid: id } });
              },
            });
            if (!cancelled() && adapter.book?.documents.some((doc) => doc.id === documentUid)) {
              setBookAdapter(adapter);
            }
          }
        } catch (bookErr) {
          if (!(bookErr instanceof ApiError && bookErr.status === 404) && !cancelled()) {
            setError(getErrorMessage(bookErr));
          }
        }
        return true;
      } catch (err) {
        if (!cancelled()) setError(getErrorMessage(err));
        return false;
      } finally {
        if (!cancelled()) setLoading(false);
      }
    },
    [documentUid, navigate],
  );

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setDocumentData(null);
    setVersion(0);
    setError(null);
    setVersionConflict(false);
    setStatus(null);
    setBookAdapter(null);
    setLayoutResourceTitleUid(null);
    void loadDocument(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadDocument]);

  const handleSave = async (): Promise<void> => {
    if (saving) return;
    const data = editorRef.current?.getPageData();
    if (data === undefined) return;
    const baseVersion = documentVersionsRef.current.get(documentUid) ?? version;
    setSaving(true);
    setStatus(null);
    setVersionConflict(false);
    try {
      const response = await fetchApi<{ version: number }>(
        `/documents/${encodeURIComponent(documentUid)}/content`,
        {
          method: 'PUT',
          body: JSON.stringify({ data, baseVersion }),
        },
      );
      if (response !== undefined) {
        documentVersionsRef.current.set(documentUid, response.version);
        setVersion(response.version);
      }
      setStatus('저장되었습니다');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === 'VERSION_CONFLICT') {
        setVersionConflict(true);
        setError(
          '문서가 이미 갱신되었습니다. 현재 편집 내용이 덮어쓰이지 않도록 자동 새로고침을 보류했습니다.',
        );
      } else {
        setError(getErrorMessage(err));
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleReload = async (): Promise<void> => {
    setLoading(true);
    setStatus(null);
    const ok = await loadDocument(() => !mountedRef.current);
    if (ok && mountedRef.current) {
      setError(null);
      setVersionConflict(false);
    }
  };

  const readOnly = lockState.status === 'locked-by-other' || lockState.status === 'immutable';

  return (
    <UnitProvider companyUid={user?.companyUid ?? ''}>
    <div className="flex h-screen flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2 text-sm">
        <Link to="/" className="underline-offset-2 hover:underline">← 출판물 목록</Link>
        <div className="flex-1" />
        {status !== null && <span className="text-xs text-muted-foreground">{status}</span>}
        <Button size="sm" onClick={() => void handleSave()} disabled={readOnly || saving}>
          저장
        </Button>
      </header>
      {lockState.status === 'locked-by-other' && (
        <div role="alert" className="shrink-0 border-b bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          다른 사용자가 편집 중인 문서입니다. 읽기 전용으로 표시됩니다.
        </div>
      )}
      {lockState.status === 'immutable' && (
        <div role="alert" className="shrink-0 border-b bg-muted px-3 py-1.5 text-xs text-muted-foreground">
          발행 완료 또는 보관된 발행 단위의 문서입니다. 읽기 전용으로 표시됩니다.
        </div>
      )}
      {lockState.status === 'error' && (
        <div role="alert" className="flex shrink-0 items-center gap-2 border-b bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          <span className="flex-1">편집 잠금 상태를 유지할 수 없습니다. 저장 전 네트워크 상태를 확인하세요.</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void lockControllerRef.current?.acquire()}
          >
            잠금 다시 시도
          </Button>
        </div>
      )}
      {error !== null && (
        <div role="alert" className="flex shrink-0 items-center justify-between gap-2 border-b bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          <span>{error}</span>
          {versionConflict && (
            <Button size="sm" variant="outline" onClick={() => void handleReload()}>
              다시 불러오기
            </Button>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {loading && (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">문서를 불러오는 중…</div>
        )}
        {!loading && documentData !== null && (
          <LayoutEditor
            ref={editorRef}
            initialPageData={documentData}
            features={DTP_PROFILE}
            role={readOnly ? 'viewer' : 'layout'}
            layoutSessionLayoutUid={documentUid}
            {...(bookAdapter !== null && { bookAdapter })}
          />
        )}
      </div>
    </div>
    </UnitProvider>
  );
};

export const Route = createFileRoute('/editor/$documentUid')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: EditorPage,
});
