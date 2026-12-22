import * as React from 'react';
import { buildQueryString, fetchApi, getErrorMessage } from '@publix/core';
import type {
  DocumentListResponse,
  DocumentResponse,
  DocumentTemplateResponse,
  EditionListResponse,
  EditionResponse,
} from '@publix/dtp-dto';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import { loadSourceDocumentTemplateData } from '@/lib/book';
import { SaveAsTemplateDialog, type SaveAsTemplateTitleOption } from './save-as-template-dialog';

const LIST_PAGE_SIZE = 100;

export type CreateTemplateFromDocumentDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  titles: readonly SaveAsTemplateTitleOption[];
  onCreated: (template: DocumentTemplateResponse) => void;
  onOpenTemplateEditor: (template: DocumentTemplateResponse) => void;
};

type PendingTemplate = {
  data: Record<string, unknown>;
  title: string;
};

/**
 * Creates a document template from an existing edition document by selecting a
 * title → edition → document, loading its stored content, and reusing
 * `SaveAsTemplateDialog`.
 *
 * @param props - Dialog state, title options, and creation/editor callbacks.
 * @returns The selector dialog element plus the stacked save-as-template dialog.
 * @throws This component does not throw; request errors are rendered inline.
 *
 * @example
 * ```tsx
 * <CreateTemplateFromDocumentDialog
 *   open={open}
 *   onOpenChange={setOpen}
 *   titles={titles}
 *   onCreated={refreshData}
 *   onOpenTemplateEditor={openEditor}
 * />
 * ```
 */
export const CreateTemplateFromDocumentDialog = ({
  open,
  onOpenChange,
  titles,
  onCreated,
  onOpenTemplateEditor,
}: CreateTemplateFromDocumentDialogProps): React.ReactElement => {
  const [titleUid, setTitleUid] = React.useState('');
  const [editionUid, setEditionUid] = React.useState('');
  const [documentUid, setDocumentUid] = React.useState('');
  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [documents, setDocuments] = React.useState<DocumentResponse[]>([]);
  const [loadingEditions, setLoadingEditions] = React.useState(false);
  const [loadingDocuments, setLoadingDocuments] = React.useState(false);
  const [preparing, setPreparing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saveOpen, setSaveOpen] = React.useState(false);
  const [pendingTemplate, setPendingTemplate] = React.useState<PendingTemplate | null>(null);
  const confirmSeqRef = React.useRef(0);

  React.useEffect(() => {
    confirmSeqRef.current += 1;
    if (!open) return;
    setTitleUid('');
    setEditionUid('');
    setDocumentUid('');
    setEditions([]);
    setDocuments([]);
    setLoadingEditions(false);
    setLoadingDocuments(false);
    setPreparing(false);
    setError(null);
    setSaveOpen(false);
    setPendingTemplate(null);
  }, [open]);

  React.useEffect(() => {
    return () => {
      confirmSeqRef.current += 1;
    };
  }, []);

  React.useEffect(() => {
    if (!open || titleUid === '') return;
    let cancelled = false;
    setLoadingEditions(true);
    setError(null);
    void (async () => {
      try {
        const result = await fetchApi<EditionListResponse>(
          `/editions${buildQueryString({ titleUid, page: 1, limit: LIST_PAGE_SIZE })}`,
        );
        if (!cancelled) setEditions(result?.items ?? []);
      } catch (err) {
        if (!cancelled) {
          setEditions([]);
          setError(getErrorMessage(err, '발행 단위 목록을 불러올 수 없습니다.'));
        }
      } finally {
        if (!cancelled) setLoadingEditions(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, titleUid]);

  React.useEffect(() => {
    if (!open || editionUid === '') return;
    let cancelled = false;
    setLoadingDocuments(true);
    setError(null);
    void (async () => {
      try {
        const result = await fetchApi<DocumentListResponse>(
          `/documents${buildQueryString({ editionUid, page: 1, limit: LIST_PAGE_SIZE })}`,
        );
        if (!cancelled) setDocuments(result?.items ?? []);
      } catch (err) {
        if (!cancelled) {
          setDocuments([]);
          setError(getErrorMessage(err, '문서 목록을 불러올 수 없습니다.'));
        }
      } finally {
        if (!cancelled) setLoadingDocuments(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, editionUid]);

  const handleConfirm = React.useCallback(async (): Promise<void> => {
    if (documentUid === '') return;
    const seq = ++confirmSeqRef.current;
    setError(null);
    setPreparing(true);
    try {
      const source = await loadSourceDocumentTemplateData(documentUid);
      if (seq !== confirmSeqRef.current) return;
      if (source === null) {
        setError('문서 내용을 불러올 수 없습니다.');
        return;
      }
      setPendingTemplate({ data: source.data, title: source.title });
      setSaveOpen(true);
    } catch (err) {
      if (seq === confirmSeqRef.current) {
        setError(getErrorMessage(err, '문서 내용을 불러올 수 없습니다.'));
      }
    } finally {
      if (seq === confirmSeqRef.current) {
        setPreparing(false);
      }
    }
  }, [documentUid]);

  const handleSaveOpenChange = React.useCallback((next: boolean): void => {
    setSaveOpen(next);
    if (!next) setPendingTemplate(null);
  }, []);

  const selectedTitleName =
    titles.find((option) => option.uid === titleUid)?.name ?? '출판물을 선택하세요';
  const selectedEditionName =
    editions.find((edition) => edition.uid === editionUid)?.name ?? '발행 단위를 선택하세요';
  const selectedDocumentName =
    documents.find((document) => document.uid === documentUid)?.title ?? '문서를 선택하세요';

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
        <DialogContent className="sm:max-w-lg" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>기존 문서에서 템플릿 만들기</DialogTitle>
            <DialogDescription>
              발행 단위의 문서를 선택해 그 내용으로 새 문서 템플릿을 만듭니다.
            </DialogDescription>
          </DialogHeader>
          {error !== null && (
            <div
              role="alert"
              className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              {error}
            </div>
          )}
          <div className="flex flex-col gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="template-from-doc-title">출판물</Label>
              <Select
                value={titleUid === '' ? null : titleUid}
                onValueChange={(value) => {
                  if (value === null || value === titleUid) return;
                  confirmSeqRef.current += 1;
                  setTitleUid(value);
                  setEditionUid('');
                  setDocumentUid('');
                  setEditions([]);
                  setDocuments([]);
                  setPreparing(false);
                }}
              >
                <SelectTrigger id="template-from-doc-title" className="w-full">
                  <SelectValue placeholder="출판물을 선택하세요">{selectedTitleName}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {titles.map((option) => (
                    <SelectItem key={option.uid} value={option.uid}>
                      {option.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="template-from-doc-edition">발행 단위</Label>
              <Select
                value={editionUid === '' ? null : editionUid}
                onValueChange={(value) => {
                  if (value === null || value === editionUid) return;
                  confirmSeqRef.current += 1;
                  setEditionUid(value);
                  setDocumentUid('');
                  setDocuments([]);
                  setPreparing(false);
                }}
              >
                <SelectTrigger
                  id="template-from-doc-edition"
                  className="w-full"
                  disabled={titleUid === '' || loadingEditions}
                >
                  <SelectValue placeholder="발행 단위를 선택하세요">
                    {loadingEditions ? '불러오는 중...' : selectedEditionName}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {editions.map((edition) => (
                    <SelectItem key={edition.uid} value={edition.uid}>
                      {edition.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="template-from-doc-document">문서</Label>
              <Select
                value={documentUid === '' ? null : documentUid}
                onValueChange={(value) => {
                  if (value === null) return;
                  confirmSeqRef.current += 1;
                  setDocumentUid(value);
                  setPreparing(false);
                }}
              >
                <SelectTrigger
                  id="template-from-doc-document"
                  className="w-full"
                  disabled={editionUid === '' || loadingDocuments}
                >
                  <SelectValue placeholder="문서를 선택하세요">
                    {loadingDocuments ? '불러오는 중...' : selectedDocumentName}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {documents.map((document) => (
                    <SelectItem key={document.uid} value={document.uid}>
                      {document.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button
              type="button"
              disabled={documentUid === '' || preparing}
              onClick={() => void handleConfirm()}
            >
              {preparing ? '불러오는 중...' : '이 문서로 템플릿 만들기'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <SaveAsTemplateDialog
        open={saveOpen}
        onOpenChange={handleSaveOpenChange}
        data={pendingTemplate?.data ?? null}
        titleUid=""
        titleOptions={titles}
        defaultTitleUid={titleUid}
        defaultScope="title"
        initialName={pendingTemplate?.title ?? ''}
        onCreated={onCreated}
        createdActions={(template) => (
          <Button size="sm" variant="outline" onClick={() => onOpenTemplateEditor(template)}>
            작성 화면에서 열기
          </Button>
        )}
      />
    </>
  );
};
