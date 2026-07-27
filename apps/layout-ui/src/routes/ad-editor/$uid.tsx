import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';

import { LayoutEditor } from '@/components/editor/layout-editor';
import { fetchApi } from '@/lib/api';
import { useAdEditorDialog } from '@/contexts/ad-editor-dialog-context';
import { createLogger } from '@paper-gen/core';
import type { DocumentData } from 'layout-element/react';
import type { AdLayoutOpenResponse, AdLayoutResponse } from '@paper-gen/dto';

const logger = createLogger('AdEditorUid');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const adEditorUidParamsSchema = z.object({
  uid: z.string().regex(UUID_PATTERN, 'Invalid UUID'),
});

type AdEditorLoaderData = {
  documentData: DocumentData;
  status: AdLayoutOpenResponse['status'];
  adLayout: AdLayoutResponse;
};

export const Route = createFileRoute('/ad-editor/$uid')({
  params: {
    parse: (params) => {
      const parsed = adEditorUidParamsSchema.safeParse(params);
      if (!parsed.success) {
        return false;
      }
      return parsed.data;
    },
    stringify: ({ uid }) => ({ uid }),
  },
  beforeLoad: ({ context, params }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isAd } = context.auth.user ?? {};
    if (isAdmin !== true && isAd !== true) {
      throw redirect({ to: '/' });
    }
    logger.debug('opening ad-editor ad layout', { uid: params.uid });
  },
  loader: async ({ params }): Promise<AdEditorLoaderData> => {
    const [openResult, layoutResult] = await Promise.all([
      fetchApi<AdLayoutOpenResponse>(
        `/ad-editor/ad-layout/${params.uid}/open`,
        { method: 'POST' },
      ),
      fetchApi<AdLayoutResponse>(`/ad-editor/ad-layout/${params.uid}`),
    ]);
    if (!openResult || !layoutResult) {
      logger.error('open API returned empty response', { uid: params.uid });
      throw new Error('광고 지면 열기에 실패했습니다.');
    }
    logger.debug('ad-editor ad layout opened', {
      uid: openResult.uid,
      status: openResult.status,
    });
    return {
      documentData: openResult.documentData as DocumentData,
      status: openResult.status,
      adLayout: layoutResult,
    };
  },
  component: AdEditorUidPage,
});

function AdEditorUidPage(): React.ReactElement {
  const { documentData: initialDocumentData, status: initialStatus, adLayout } = Route.useLoaderData();
  const { uid } = Route.useParams();
  const navigate = useNavigate();
  const { registerActions, setPressedState, setCurrentEditionUid } = useAdEditorDialog();

  const [injectedDocumentData, setInjectedDocumentData] = React.useState<DocumentData>(initialDocumentData);
  const [latestDocumentData, setLatestDocumentData] = React.useState<DocumentData>(initialDocumentData);
  const [pageStatus, setPageStatus] = React.useState<AdLayoutOpenResponse['status']>(initialStatus);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const isPressed = pageStatus === 'PRESS';

  React.useEffect(() => {
    setInjectedDocumentData(initialDocumentData);
    setLatestDocumentData(initialDocumentData);
    setPageStatus(initialStatus);
    setPressedState(initialStatus === 'PRESS');
    setCurrentEditionUid(adLayout.editionUid);
  }, [initialDocumentData, initialStatus, setPressedState, setCurrentEditionUid, adLayout.editionUid]);

  const handleDocumentDataChange = React.useCallback((next: DocumentData): void => {
    setLatestDocumentData(next);
    logger.debug('documentData changed', { uid, children: next.children?.length ?? 0 });
  }, [uid]);

  const applyOpenResult = React.useCallback((result: AdLayoutOpenResponse): void => {
    const data = result.documentData as DocumentData;
    setInjectedDocumentData(data);
    setLatestDocumentData(data);
    setPageStatus(result.status);
    setPressedState(result.status === 'PRESS');
  }, [setPressedState]);

  const closeLayout = React.useCallback(async (layoutUid: string): Promise<void> => {
    try {
      await fetchApi(`/ad-editor/ad-layout/${layoutUid}/close`, {
        method: 'POST',
        keepalive: true,
      });
    } catch (err) {
      logger.warn('Failed to close ad layout', { uid: layoutUid, error: err });
    }
  }, []);

  React.useEffect(() => {
    const handleBeforeUnload = (): void => {
      void closeLayout(uid);
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return (): void => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      void closeLayout(uid);
    };
  }, [uid, closeLayout]);

  const handleClose = React.useCallback((): void => {
    void closeLayout(uid);
    void navigate({ to: '/ad-editor' });
  }, [navigate, uid, closeLayout]);

  const handleSave = React.useCallback(async (): Promise<void> => {
    setActionError(null);
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${uid}/save`, {
        method: 'PUT',
        body: JSON.stringify({ documentData: latestDocumentData }),
      });
      if (result) applyOpenResult(result);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '저장에 실패했습니다.');
    }
  }, [uid, latestDocumentData, applyOpenResult]);

  const handlePress = React.useCallback(async (): Promise<void> => {
    setActionError(null);
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${uid}/press`, {
        method: 'PUT',
        body: JSON.stringify({ documentData: latestDocumentData }),
      });
      if (result) applyOpenResult(result);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '강판에 실패했습니다.');
    }
  }, [uid, latestDocumentData, applyOpenResult]);

  const handleUnpress = React.useCallback(async (): Promise<void> => {
    setActionError(null);
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${uid}/unpress`, {
        method: 'PUT',
      });
      if (result) applyOpenResult(result);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '강판 해제에 실패했습니다.');
    }
  }, [uid, applyOpenResult]);

  const handleCopyToEdition = React.useCallback(async (targetEditionUid: string): Promise<void> => {
    setActionError(null);
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${uid}/copy`, {
        method: 'POST',
        body: JSON.stringify({ editionUid: targetEditionUid, documentData: latestDocumentData }),
      });
      if (result?.uid) {
        await fetchApi(`/ad-editor/ad-layout/${uid}/close`, {
          method: 'POST',
          keepalive: true,
        });
        void navigate({ to: '/ad-editor/$uid', params: { uid: result.uid } });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '개판에 실패했습니다.');
    }
  }, [uid, latestDocumentData, navigate]);

  const actions = React.useMemo(
    () => ({
      close: handleClose,
      unlock: (): void => { void closeLayout(uid); },
      save: (): void => { void handleSave(); },
      press: (): void => { void handlePress(); },
      unpress: (): void => { void handleUnpress(); },
      copyToEdition: (targetEditionUid: string): void => { void handleCopyToEdition(targetEditionUid); },
    }),
    [handleClose, closeLayout, uid, handleSave, handlePress, handleUnpress, handleCopyToEdition],
  );

  React.useEffect(() => {
    registerActions(actions);
    return () => registerActions(null);
  }, [registerActions, actions]);

  const infoItems = [
    { label: '매체', value: adLayout.mediaName },
    { label: '면', value: String(adLayout.page) },
    { label: '섹션', value: adLayout.sectionName },
    { label: '섹션면', value: String(adLayout.sectionPage) },
    { label: '지역', value: adLayout.regionName },
    { label: '판', value: adLayout.editionName },
    { label: '면제목', value: adLayout.pageName },
    { label: '광고지역', value: adLayout.adRegionName ?? '-' },
    { label: '광고규격', value: adLayout.adInfoName ?? '-' },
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
      {actionError && (
        <div className="border-b border-destructive/30 bg-destructive/10 px-4 py-1.5 text-sm text-destructive">
          {actionError}
        </div>
      )}
      <div className="min-h-0 flex-1">
        <LayoutEditor
          initialDocumentData={injectedDocumentData}
          onDocumentDataChange={handleDocumentDataChange}
          role={isPressed ? 'viewer' : 'ad'}
        />
      </div>
    </div>
  );
}