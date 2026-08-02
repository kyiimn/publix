import * as React from 'react';
import { createFileRoute, redirect, useNavigate, useBlocker } from '@tanstack/react-router';
import { z } from 'zod';

import { LayoutEditor } from '@/components/editor/layout-editor';
import { fetchApi, getErrorMessage } from '@/lib/api';
import { setLock, clearLock } from '@/lib/layout-lock';
import { formatPubDate } from '@/lib/utils';
import { useEditorDialog } from '@/contexts/editor-dialog-context';
import { useWorkspace } from '@/contexts/workspace-context';
import { toast } from '@/components/ui/toast';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { createLogger } from '@paper-gen/core';
import type { DocumentData } from 'layout-element/react';
import type { PageLayoutOpenResponse, PageLayoutResponse } from '@paper-gen/dto';
import type { PageInfo } from '@/components/editor/editor-sidebar';

const logger = createLogger('EditorUid');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const editorUidParamsSchema = z.object({
  uid: z.string().regex(UUID_PATTERN, 'Invalid UUID'),
});

type EditorLoaderData = {
  documentData: DocumentData;
  status: PageLayoutOpenResponse['status'];
  pageLayout: PageLayoutResponse;
};

export const Route = createFileRoute('/editor/$uid')({
  params: {
    parse: (params) => {
      const parsed = editorUidParamsSchema.safeParse(params);
      if (!parsed.success) {
        return false;
      }
      return parsed.data;
    },
    stringify: ({ uid }) => ({ uid }),
  },
  beforeLoad: ({ context, params }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isEditor } = context.auth.user ?? {};
    if (isAdmin !== true && isEditor !== true) {
      throw redirect({ to: '/' });
    }
    logger.debug('opening page layout', { uid: params.uid });
  },
  loader: async ({ params }): Promise<EditorLoaderData> => {
    try {
      const [openResult, layoutResult] = await Promise.all([
        fetchApi<PageLayoutOpenResponse>(
          `/editor/page-layout/${params.uid}/open`,
          { method: 'POST' },
        ),
        fetchApi<PageLayoutResponse>(`/editor/page-layout/${params.uid}`),
      ]);
      if (!openResult || !layoutResult) {
        logger.error('open API returned empty response', { uid: params.uid });
        throw new Error('지면 열기에 실패했습니다.');
      }
      logger.debug('page layout opened', {
        uid: openResult.uid,
        version: openResult.version,
        status: openResult.status,
      });
      setLock('editor', params.uid, `/editor/${params.uid}`);
      return {
        documentData: openResult.documentData as DocumentData,
        status: openResult.status,
        pageLayout: layoutResult,
      };
    } catch (err) {
      logger.error('Failed to load page layout', { uid: params.uid, error: err });
      throw err;
    }
  },
  errorComponent: EditorUidError,
  component: EditorUidPage,
});

/** Shows a toast error and navigates back — must return null because the route renders no UI. */
function EditorUidError({ error }: { error: Error }): null {
  const navigate = useNavigate();
  const shown = React.useRef(false);

  React.useEffect(() => {
    if (shown.current) return;
    shown.current = true;
    const message = getErrorMessage(error, '지면을 불러올 수 없습니다.');
    toast.add({ type: 'error', description: message });
    void navigate({ to: '/editor' });
  }, [error, navigate]);

  return null;
}

function EditorUidPage(): React.ReactElement {
  const { documentData: initialDocumentData, status: initialStatus, pageLayout } = Route.useLoaderData();
  const { uid } = Route.useParams();
  const navigate = useNavigate();
  const { registerActions, setPressedState } = useEditorDialog();
  const { mediaUid } = useWorkspace();

  const pageInfo = React.useMemo<PageInfo>(() => ({
    pubDate: pageLayout.pubDate,
    page: pageLayout.page,
    editionUid: pageLayout.editionUid,
    regionUid: pageLayout.regionUid,
  }), [pageLayout.pubDate, pageLayout.page, pageLayout.editionUid, pageLayout.regionUid]);

  const [injectedDocumentData, setInjectedDocumentData] = React.useState<DocumentData>(initialDocumentData);
  const [latestDocumentData, setLatestDocumentData] = React.useState<DocumentData>(initialDocumentData);
  const [pageStatus, setPageStatus] = React.useState<PageLayoutOpenResponse['status']>(initialStatus);
  const isPressed = pageStatus === 'PRESS';

  const isDirty = React.useMemo(
    () => JSON.stringify(injectedDocumentData) !== JSON.stringify(latestDocumentData),
    [injectedDocumentData, latestDocumentData],
  );

  React.useEffect(() => {
    setInjectedDocumentData(initialDocumentData);
    setLatestDocumentData(initialDocumentData);
    setPageStatus(initialStatus);
  }, [initialDocumentData, initialStatus]);

  const handleDocumentDataChange = React.useCallback((next: DocumentData): void => {
    setLatestDocumentData(next);
    logger.debug('documentData changed', { uid, children: next.children?.length ?? 0 });
  }, [uid]);

  const applyOpenResult = React.useCallback((result: PageLayoutOpenResponse): void => {
    const data = result.documentData as DocumentData;
    setInjectedDocumentData(data);
    setLatestDocumentData(data);
    setPageStatus(result.status);
    setPressedState(result.status === 'PRESS');
  }, [setPressedState]);

  const closeLayout = React.useCallback(async (layoutUid: string): Promise<void> => {
    try {
      await fetchApi(`/editor/page-layout/${layoutUid}/close`, {
        method: 'POST',
        keepalive: true,
      });
    } catch (err) {
      logger.warn('Failed to close page layout', { uid: layoutUid, error: err });
    }
  }, []);

  const handleClose = React.useCallback((): void => {
    isClosingRef.current = true;
    clearLock('editor', uid);
    void closeLayout(uid);
    void navigate({ to: '/editor' });
  }, [navigate, uid, closeLayout]);

  const isClosingRef = React.useRef(false);

  const blocker = useBlocker({
    shouldBlockFn: () => {
      if (isClosingRef.current) return false;
      return isDirty;
    },
    enableBeforeUnload: () => isDirty,
    withResolver: true,
  });

  const handleSave = React.useCallback(async (): Promise<void> => {
    try {
      const result = await fetchApi<PageLayoutOpenResponse>(`/editor/page-layout/${uid}/save`, {
        method: 'PUT',
        body: JSON.stringify({ documentData: latestDocumentData }),
      });
      if (result) applyOpenResult(result);
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '저장에 실패했습니다.') });
    }
  }, [uid, latestDocumentData, applyOpenResult]);

  const handlePress = React.useCallback(async (): Promise<void> => {
    try {
      const result = await fetchApi<PageLayoutOpenResponse>(`/editor/page-layout/${uid}/press`, {
        method: 'PUT',
        body: JSON.stringify({ documentData: latestDocumentData }),
      });
      if (result) applyOpenResult(result);
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '강판에 실패했습니다.') });
    }
  }, [uid, latestDocumentData, applyOpenResult]);

  const handleUnpress = React.useCallback(async (): Promise<void> => {
    try {
      const result = await fetchApi<PageLayoutOpenResponse>(`/editor/page-layout/${uid}/unpress`, {
        method: 'PUT',
      });
      if (result) applyOpenResult(result);
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '강판 해제에 실패했습니다.') });
    }
  }, [uid, applyOpenResult]);

  const handleCopyToEdition = React.useCallback(async (targetEditionUid: string): Promise<void> => {
    try {
      const result = await fetchApi<PageLayoutOpenResponse>(`/editor/page-layout/${uid}/copy`, {
        method: 'POST',
        body: JSON.stringify({ editionUid: targetEditionUid, documentData: latestDocumentData }),
      });
      if (result?.uid) {
        isClosingRef.current = true;
        clearLock('editor', uid);
        await fetchApi(`/editor/page-layout/${uid}/close`, {
          method: 'POST',
          keepalive: true,
        });
        void navigate({ to: '/editor/$uid', params: { uid: result.uid } });
      }
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '개판에 실패했습니다.') });
    }
  }, [uid, latestDocumentData, navigate]);

  const actions = React.useMemo(
    () => ({
      close: handleClose,
      unlock: (): void => { clearLock('editor', uid); void closeLayout(uid); },
      save: (): void => { void handleSave(); },
      press: (): void => { void handlePress(); },
      unpress: (): void => { void handleUnpress(); },
      copyToEdition: (targetEditionUid: string): void => { void handleCopyToEdition(targetEditionUid); },
    }),
    [handleClose, closeLayout, uid, handleSave, handlePress, handleUnpress, handleCopyToEdition],
  );

  React.useEffect(() => {
    registerActions({ actions, pressed: isPressed, editionUid: pageLayout.editionUid });
    return () => registerActions({ actions: null, pressed: false, editionUid: '' });
  }, [registerActions, actions, isPressed, pageLayout.editionUid]);

  const infoItems = [
    { label: '매체', value: pageLayout.mediaName },
    { label: '게재일', value: formatPubDate(pageLayout.pubDate) },
    { label: '면', value: String(pageLayout.page) },
    { label: '섹션', value: `${pageLayout.sectionName}${String(pageLayout.sectionPage)}` },
    { label: '지역', value: pageLayout.regionName },
    { label: '판', value: pageLayout.editionName },
    { label: '면명', value: pageLayout.pageName },
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-4 px-4 pb-2 text-sm">
        {infoItems.map((item) => (
          <div key={item.label} className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{item.label}</span>
            <span className="font-medium">{item.value}</span>
          </div>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        <LayoutEditor
          initialDocumentData={injectedDocumentData}
          onDocumentDataChange={handleDocumentDataChange}
          role={isPressed ? 'viewer' : 'layout'}
          mediaUid={mediaUid}
          pageInfo={pageInfo}
        />
      </div>

      {blocker.status === 'blocked' && (
        <AlertDialog open>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>저장하지 않은 변경사항이 있습니다</AlertDialogTitle>
              <AlertDialogDescription>
                저장하지 않고 이동하면 변경사항이 손실됩니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => blocker.reset?.()}>취소</AlertDialogCancel>
              <AlertDialogAction onClick={() => blocker.proceed?.()}>이동</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}