import * as React from 'react';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Separator,
  useDebouncedSearch,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import { useWorkspaceActions } from './use-workspace-actions';
import { useWorkspaceData } from './use-workspace-data';
import { WorkspaceEditionView } from './workspace-edition-view';
import { WorkspaceDocumentList, WorkspaceDueList } from './workspace-lists';
import { getDueEditions, type WorkspaceView } from './workspace-model';
import { WorkspaceSidebar } from './workspace-sidebar';

const SEARCH_DELAY_MS = 300;

export type PublicationWorkspaceDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Title whose first edition is shown on open. */
  initialTitleUid?: string;
  /** Navigates to the editor. The dialog does not close itself, so the two navigations cannot race. */
  onOpenDocument: (documentUid: string) => void;
  /** Navigates to the template editor; the dialog does not close itself either. */
  onOpenTemplate: (template: DocumentTemplateResponse) => void;
};

const PaneMessage = ({ children }: { children: React.ReactNode }): React.ReactElement => (
  <div className="flex flex-1 items-center justify-center px-4 text-sm text-muted-foreground">
    {children}
  </div>
);

/**
 * Renders the publication workspace: titles, editions, books and documents in one dialog.
 *
 * The left pane navigates, the right pane shows documents grouped by book with
 * their editing status and assignee. Commands live in the row context menus.
 *
 * @param props - Dialog state, optional initial title, and editor navigation callbacks.
 * @returns The workspace dialog element.
 * @throws This component does not throw; load errors are rendered inline.
 */
export const PublicationWorkspaceDialog = ({
  open,
  onOpenChange,
  initialTitleUid,
  onOpenDocument,
  onOpenTemplate,
}: PublicationWorkspaceDialogProps): React.ReactElement => {
  const [search, setSearch] = React.useState('');
  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (value) => setSearch(value.trim()),
    delay: SEARCH_DELAY_MS,
  });
  const { tree, view, setView, edition, documents, error, refresh } = useWorkspaceData(
    open,
    search,
    initialTitleUid,
  );
  const titles = tree?.titles ?? [];
  const now = new Date();

  const { actions, dialogs } = useWorkspaceActions({
    open,
    titles,
    current: edition,
    refresh,
    setView,
    onOpenDocument,
    onOpenTemplate,
  });

  const showView = (next: WorkspaceView): void => {
    setSearch('');
    setInputValue('');
    setView(next);
  };

  const showEdition = (editionUid: string): void => showView({ kind: 'edition', editionUid });

  const renderContent = (): React.ReactElement => {
    if (search === '' && view === null) {
      return <PaneMessage>발행본이 없습니다. 새 발행본을 만들어 시작하세요.</PaneMessage>;
    }
    if (search === '' && view?.kind === 'due') {
      return (
        <WorkspaceDueList
          editions={getDueEditions(titles, now)}
          actions={actions}
          onShowEdition={showEdition}
        />
      );
    }
    if (edition !== null) {
      return (
        <WorkspaceEditionView
          key={edition.edition.uid}
          data={edition}
          titleName={
            titles.find((title) => title.uid === edition.edition.titleUid)?.name ?? ''
          }
          now={now}
          actions={actions}
        />
      );
    }
    if (documents !== null) {
      const heading =
        search !== ''
          ? `"${search}" 문서 검색 결과`
          : view?.kind === 'editing'
            ? '지금 편집 중'
            : '내 담당 문서';
      return (
        <WorkspaceDocumentList
          heading={heading}
          documents={documents}
          onOpenDocument={onOpenDocument}
          onShowEdition={showEdition}
        />
      );
    }
    return <PaneMessage>{error === null ? '불러오는 중...' : '표시할 내용이 없습니다.'}</PaneMessage>;
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
        <DialogContent
          className="flex h-[80svh] w-[min(72rem,80vw)] flex-col gap-0 p-0 sm:max-w-none"
          showCloseButton={false}
        >
          <DialogHeader className="shrink-0 border-b px-4 py-2">
            <DialogTitle>출판물</DialogTitle>
            <DialogDescription>
              출판물의 발행본, 북, 문서를 관리하고 편집 상태를 확인합니다.
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4">
            {error !== null && (
              <div
                role="alert"
                className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
              >
                {error}
              </div>
            )}
            <div className="flex items-center gap-2">
              <Input
                placeholder="출판물, 발행본, 문서명으로 검색..."
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                className="max-w-60"
              />
              <Button variant="outline" className="ml-auto" onClick={() => actions.editTitle()}>
                <Plus />
                출판물 추가
              </Button>
              <Button onClick={actions.startWizard}>
                <Plus />새 발행본 만들기
              </Button>
            </div>
            <Separator />
            {tree === null ? (
              <PaneMessage>
                {error === null ? '불러오는 중...' : '잠시 후 자동으로 다시 불러옵니다.'}
              </PaneMessage>
            ) : (
              <div className="flex min-h-0 flex-1 gap-4 overflow-hidden">
                <WorkspaceSidebar
                  tree={tree}
                  view={view}
                  search={search}
                  now={now}
                  actions={actions}
                  onSelectView={showView}
                />
                {renderContent()}
              </div>
            )}
          </div>
          <DialogFooter className="shrink-0 border-t px-4 py-2">
            <DialogClose render={<Button variant="outline" />}>닫기</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {dialogs}
    </>
  );
};
