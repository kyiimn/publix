import * as React from 'react';
import { createFileRoute, redirect, useNavigate, useBlocker } from '@tanstack/react-router';
import { z } from 'zod';

import { LayoutEditor } from '@/components/editor/layout-editor';
import { fetchApi, getErrorMessage } from '@/lib/api';
import { setLock, clearLock } from '@/lib/layout-lock';
import { formatPubDate } from '@/lib/utils';
import { useAdEditorDialog } from '@/contexts/ad-editor-dialog-context';
import { toast } from '@/components/ui/toast';
import { type PageInfo } from '@/components/editor/layout-editor';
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
import type { DocumentData, BoxData } from 'layout-element/react';
import type { AdLayoutOpenResponse, AdLayoutResponse } from '@paper-gen/dto';

const logger = createLogger('AdEditorUid');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 문서 트리에서 광고박스(role='ad') 하위에 배치된 광고의 UID(contentUid)를 추출한다.
 *
 * role='ad' 박스 자신과 그 모든 자손 박스를 DFS 순회하며, 가장 먼저 발견된
 * contentUid(광고 placegun이 기록한 Ad.uid)를 반환한다.
 * 여러 개라면 트리 순회상 첫 번째를 사용한다.
 * contentUid가 UUID 형식이 아니면 undefined를 반환한다.
 *
 * @param doc - 현재 문서 데이터
 * @returns 배치된 광고의 UID 또는 undefined
 */
const extractAdUid = (doc: DocumentData): string | undefined => {
  const findContentUidInBox = (box: BoxData): string | undefined => {
    if (box.contentUid && UUID_PATTERN.test(box.contentUid)) return box.contentUid;
    if (Array.isArray(box.children)) {
      for (const child of box.children as BoxData[]) {
        const found = findContentUidInBox(child);
        if (found) return found;
      }
    }
    return undefined;
  };

  const findAdBoxContentUid = (boxes: BoxData[] | undefined): string | undefined => {
    if (!boxes) return undefined;
    for (const box of boxes) {
      if (box.role === 'ad') {
        const uid = findContentUidInBox(box);
        if (uid) return uid;
      }
      if (Array.isArray(box.children)) {
        const nested = findAdBoxContentUid(box.children as BoxData[]);
        if (nested) return nested;
      }
    }
    return undefined;
  };

  return findAdBoxContentUid(doc.children);
};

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
    try {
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
      setLock('ad-editor', params.uid, `/ad-editor/${params.uid}`);
      return {
        documentData: openResult.documentData as DocumentData,
        status: openResult.status,
        adLayout: layoutResult,
      };
    } catch (err) {
      logger.error('Failed to load ad layout', { uid: params.uid, error: err });
      throw err;
    }
  },
  staleTime: Infinity,
  errorComponent: AdEditorUidError,
  component: AdEditorUidPage,
});

/** Shows a toast error and navigates back — must return null because the route renders no UI. */
function AdEditorUidError({ error }: { error: Error }): null {
  const navigate = useNavigate();
  const shown = React.useRef(false);

  React.useEffect(() => {
    if (shown.current) return;
    shown.current = true;
    const message = getErrorMessage(error, '광고 지면을 불러올 수 없습니다.');
    toast.add({ type: 'error', description: message });
    void navigate({ to: '/ad-editor' });
  }, [error, navigate]);

  return null;
}

function AdEditorUidPage(): React.ReactElement {
  const { documentData: initialDocumentData, status: initialStatus, adLayout } = Route.useLoaderData();
  const { uid } = Route.useParams();
  const navigate = useNavigate();
  const { registerActions, setPressedState } = useAdEditorDialog();

  const pageInfo = React.useMemo<PageInfo>(() => ({
    mediaUid: adLayout.mediaUid,
    pubDate: adLayout.pubDate,
    page: adLayout.page,
    editionUid: adLayout.editionUid,
    //regionUid: adLayout.regionUid,
    //adRegionUid: adLayout.adRegionUid ?? undefined,
  }), [adLayout.mediaUid, adLayout.pubDate, adLayout.page, adLayout.editionUid, adLayout.regionUid, adLayout.adRegionUid]);

  const [injectedDocumentData, setInjectedDocumentData] = React.useState<DocumentData>(initialDocumentData);
  const [latestDocumentData, setLatestDocumentData] = React.useState<DocumentData>(initialDocumentData);
  const [pageStatus, setPageStatus] = React.useState<AdLayoutOpenResponse['status']>(initialStatus);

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

  const handleClose = React.useCallback((): void => {
    isClosingRef.current = true;
    clearLock('ad-editor', uid);
    void closeLayout(uid);
    void navigate({ to: '/ad-editor' });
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
    const adUid = extractAdUid(latestDocumentData);
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${uid}/save`, {
        method: 'PUT',
        body: JSON.stringify({ documentData: latestDocumentData, ...(adUid ? { adUid } : {}) }),
      });
      if (result) applyOpenResult(result);
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '저장에 실패했습니다.') });
    }
  }, [uid, latestDocumentData, applyOpenResult]);

  const handlePress = React.useCallback(async (): Promise<void> => {
    const adUid = extractAdUid(latestDocumentData);
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${uid}/press`, {
        method: 'PUT',
        body: JSON.stringify({ documentData: latestDocumentData, ...(adUid ? { adUid } : {}) }),
      });
      if (result) applyOpenResult(result);
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '강판에 실패했습니다.') });
    }
  }, [uid, latestDocumentData, applyOpenResult]);

  const handleUnpress = React.useCallback(async (): Promise<void> => {
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${uid}/unpress`, {
        method: 'PUT',
      });
      if (result) applyOpenResult(result);
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '강판 해제에 실패했습니다.') });
    }
  }, [uid, applyOpenResult]);

  const handleCopyToEdition = React.useCallback(async (targetEditionUid: string): Promise<void> => {
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${uid}/copy`, {
        method: 'POST',
        body: JSON.stringify({ editionUid: targetEditionUid, documentData: latestDocumentData }),
      });
      if (result?.uid) {
        isClosingRef.current = true;
        clearLock('ad-editor', uid);
        await fetchApi(`/ad-editor/ad-layout/${uid}/close`, {
          method: 'POST',
          keepalive: true,
        });
        void navigate({ to: '/ad-editor/$uid', params: { uid: result.uid } });
      }
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '개판에 실패했습니다.') });
    }
  }, [uid, latestDocumentData, navigate]);

  const actions = React.useMemo(
    () => ({
      close: handleClose,
      unlock: (): void => { clearLock('ad-editor', uid); void closeLayout(uid); },
      save: (): void => { void handleSave(); },
      press: (): void => { void handlePress(); },
      unpress: (): void => { void handleUnpress(); },
      copyToEdition: (targetEditionUid: string): void => { void handleCopyToEdition(targetEditionUid); },
    }),
    [handleClose, closeLayout, uid, handleSave, handlePress, handleUnpress, handleCopyToEdition],
  );

  React.useEffect(() => {
    registerActions({ actions, pressed: isPressed, editionUid: adLayout.editionUid });
    return () => registerActions({ actions: null, pressed: false, editionUid: '' });
  }, [registerActions, actions, isPressed, adLayout.editionUid]);

  const infoItems = [
    { label: '매체', value: adLayout.mediaName },
    { label: '게재일', value: formatPubDate(adLayout.pubDate) },
    { label: '면', value: String(adLayout.page) },
    { label: '섹션', value: `${adLayout.sectionName}${String(adLayout.sectionPage)}` },
    { label: '지역', value: adLayout.regionName },
    { label: '판', value: adLayout.editionName },
    { label: '면명', value: adLayout.pageName },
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
      <div className="min-h-0 flex-1">
        <LayoutEditor
          initialDocumentData={injectedDocumentData}
          onDocumentDataChange={handleDocumentDataChange}
          role={isPressed ? 'viewer' : 'ad'}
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