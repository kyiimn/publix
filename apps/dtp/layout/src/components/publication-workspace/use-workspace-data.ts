import * as React from 'react';
import { getErrorMessage } from '@publix/core';
import type {
  WorkspaceDocumentListResponse,
  WorkspaceEditionResponse,
  WorkspaceTreeResponse,
} from '@publix/dtp-dto';
import { workspaceApi } from './workspace-api';
import { resolveInitialView, type WorkspaceView } from './workspace-model';

/** Editing status is refreshed on this interval while the workspace is open. */
export const WORKSPACE_REFRESH_MS = 30_000;

type WorkspaceContent =
  | { key: string; kind: 'edition'; data: WorkspaceEditionResponse }
  | { key: string; kind: 'documents'; data: WorkspaceDocumentListResponse };

export type WorkspaceData = {
  tree: WorkspaceTreeResponse | null;
  view: WorkspaceView | null;
  setView: (view: WorkspaceView | null) => void;
  /** Content of the current view, or `null` while its first load is pending. */
  edition: WorkspaceEditionResponse | null;
  documents: WorkspaceDocumentListResponse | null;
  error: string | null;
  refresh: () => Promise<void>;
};

const getContentKey = (view: WorkspaceView | null, search: string): string | null => {
  if (search !== '') return `search:${search}`;
  if (view === null || view.kind === 'due') return null;
  return view.kind === 'edition' ? `edition:${view.editionUid}` : view.kind;
};

const loadContent = async (
  key: string,
  view: WorkspaceView | null,
  search: string,
): Promise<WorkspaceContent> => {
  if (search !== '') {
    const data = await workspaceApi.listDocuments({ view: 'search', search });
    return { key, kind: 'documents', data };
  }
  if (view?.kind === 'edition') {
    return { key, kind: 'edition', data: await workspaceApi.getEditionView(view.editionUid) };
  }
  const data = await workspaceApi.listDocuments({
    view: view?.kind === 'editing' ? 'editing' : 'mine',
  });
  return { key, kind: 'documents', data };
};

/**
 * Loads the workspace tree and the content of the current view, and keeps both fresh.
 *
 * Responses of superseded requests are dropped, so quickly switching views never
 * shows the wrong edition.
 *
 * @param open - Whether the workspace is visible; loading and polling stop when closed.
 * @param search - Applied search term; a non-empty term overrides the view.
 * @param initialTitleUid - Title whose first edition is shown on open.
 * @returns Tree, view state, view content and a refresh function.
 */
export const useWorkspaceData = (
  open: boolean,
  search: string,
  initialTitleUid?: string,
): WorkspaceData => {
  const [tree, setTree] = React.useState<WorkspaceTreeResponse | null>(null);
  const [view, setView] = React.useState<WorkspaceView | null>(null);
  const [content, setContent] = React.useState<WorkspaceContent | null>(null);
  const [treeError, setTreeError] = React.useState<string | null>(null);
  const [contentError, setContentError] = React.useState<string | null>(null);
  const treeSeqRef = React.useRef(0);
  const contentSeqRef = React.useRef(0);
  const contentKey = getContentKey(view, search);

  const refreshTree = React.useCallback(async (): Promise<void> => {
    const seq = ++treeSeqRef.current;
    try {
      const next = await workspaceApi.getTree();
      if (seq !== treeSeqRef.current) return;
      setTree(next);
      setTreeError(null);
      setView((current) => {
        const stillExists =
          current !== null &&
          (current.kind !== 'edition' ||
            next.titles.some((title) =>
              title.editions.some((edition) => edition.uid === current.editionUid),
            ));
        return stillExists ? current : resolveInitialView(next, initialTitleUid);
      });
    } catch (err) {
      if (seq === treeSeqRef.current) {
        setTreeError(getErrorMessage(err, '출판물을 불러올 수 없습니다.'));
      }
    }
  }, [initialTitleUid]);

  const refreshContent = React.useCallback(async (): Promise<void> => {
    const seq = ++contentSeqRef.current;
    if (contentKey === null) {
      setContentError(null);
      return;
    }
    try {
      const next = await loadContent(contentKey, view, search);
      if (seq !== contentSeqRef.current) return;
      setContent(next);
      setContentError(null);
    } catch (err) {
      if (seq === contentSeqRef.current) {
        setContentError(getErrorMessage(err, '문서 정보를 불러올 수 없습니다.'));
      }
    }
  }, [contentKey, search, view]);

  const refresh = React.useCallback(async (): Promise<void> => {
    await Promise.all([refreshTree(), refreshContent()]);
  }, [refreshContent, refreshTree]);

  React.useEffect(() => {
    if (open) void refreshTree();
  }, [open, refreshTree]);

  React.useEffect(() => {
    if (open) void refreshContent();
  }, [open, refreshContent]);

  React.useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, WORKSPACE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [open, refresh]);

  const current = content !== null && content.key === contentKey ? content : null;
  return {
    tree,
    view,
    setView,
    edition: current?.kind === 'edition' ? current.data : null,
    documents: current?.kind === 'documents' ? current.data : null,
    error: treeError ?? contentError,
    refresh,
  };
};
