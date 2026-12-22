import * as React from 'react';
import { z } from 'zod';
import type {
  DocumentListResponse,
  DocumentResponse,
  DocumentTemplateListResponse,
  DocumentTemplateResponse,
} from '@publix/dtp-dto';
import { fetchApi, buildQueryString } from '@publix/core';
import {
  Button,
  DataTable,
  DataTableColumnHeader,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type ColumnDef,
} from '@publix/ui';
import type { BookDocumentEntry } from 'layout-element/react';
import { CreateTemplateFromSpecDialogs } from '@/components/template';

const PICKER_PAGE_SIZE = 100;

const newDocumentFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, '문서명을 입력하세요')
    .max(200, '문서명은 200자 이하여야 합니다'),
  templateUid: z.string().min(1, '문서 템플릿을 선택하세요'),
});

const pickerColumns: ColumnDef<DocumentResponse>[] = [
  {
    accessorKey: 'title',
    header: ({ column }) => <DataTableColumnHeader column={column} title="문서명" />,
    enableSorting: false,
  },
];

type PickerMode = 'existing' | 'new';

export type UseDocumentPickerParams = {
  editionUid: string;
  titleUid: string;
  preferredTemplateUid?: string | null;
  registerNewDocument?: (entry: { id: string; title: string; templateUid: string }) => void;
};

export type DocumentPickerHandle = {
  pickDocumentsToAdd: () => Promise<BookDocumentEntry[] | null>;
  pickerElement: React.ReactElement;
};

export const useDocumentPicker = (params: UseDocumentPickerParams): DocumentPickerHandle => {
  const { editionUid, titleUid, preferredTemplateUid = null } = params;
  const paramsRef = React.useRef(params);
  paramsRef.current = params;

  const [open, setOpen] = React.useState(false);
  const [mode, setMode] = React.useState<PickerMode>('existing');
  const [documents, setDocuments] = React.useState<DocumentResponse[]>([]);
  const [templates, setTemplates] = React.useState<DocumentTemplateResponse[]>([]);
  const [createdTemplates, setCreatedTemplates] = React.useState<DocumentTemplateResponse[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [templatesLoading, setTemplatesLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [templatesError, setTemplatesError] = React.useState<string | null>(null);
  const [rowSelection, setRowSelection] = React.useState<Record<string, boolean>>({});
  const [newTitle, setNewTitle] = React.useState('');
  const [selectedTemplateUid, setSelectedTemplateUid] = React.useState('');
  const [fieldErrors, setFieldErrors] = React.useState<{
    title?: string;
    templateUid?: string;
  }>({});
  const [specOpen, setSpecOpen] = React.useState(false);
  const resolveRef = React.useRef<((entries: BookDocumentEntry[] | null) => void) | null>(null);

  const resolveOnce = React.useCallback((entries: BookDocumentEntry[] | null): void => {
    resolveRef.current?.(entries);
    resolveRef.current = null;
  }, []);

  const pickDocumentsToAdd = React.useCallback((): Promise<BookDocumentEntry[] | null> => {
    return new Promise<BookDocumentEntry[] | null>((resolve) => {
      resolveRef.current = resolve;
      setMode('existing');
      setRowSelection({});
      setFieldErrors({});
      setNewTitle('');
      setSelectedTemplateUid('');
      setCreatedTemplates([]);
      setSpecOpen(false);
      setError(null);
      setTemplatesError(null);
      setOpen(true);
    });
  }, []);

  React.useEffect(() => {
    setMode('existing');
    setRowSelection({});
    setFieldErrors({});
    setNewTitle('');
    setSelectedTemplateUid('');
    setCreatedTemplates([]);
    setTemplatesError(null);
    setSpecOpen(false);
  }, [titleUid, editionUid]);

  React.useEffect(() => {
    if (!open || editionUid === '') return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const result = await fetchApi<DocumentListResponse>(
          `/documents${buildQueryString({ editionUid, limit: PICKER_PAGE_SIZE })}`,
        );
        if (!cancelled) setDocuments(result?.items ?? []);
      } catch {
        if (!cancelled) setError('문서 목록을 불러올 수 없습니다.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, editionUid]);

  React.useEffect(() => {
    if (!open || titleUid === '') {
      setTemplates([]);
      setTemplatesLoading(false);
      setTemplatesError(null);
      return;
    }
    let cancelled = false;
    setTemplatesLoading(true);
    setTemplatesError(null);
    void (async () => {
      try {
        const result = await fetchApi<DocumentTemplateListResponse>(
          `/document-templates${buildQueryString({ titleUid })}`,
        );
        if (cancelled) return;
        const items = result?.items ?? [];
        setTemplates(items);
        const preferred = paramsRef.current.preferredTemplateUid;
        if (
          preferred !== undefined &&
          preferred !== null &&
          items.some((template) => template.uid === preferred)
        ) {
          setSelectedTemplateUid(preferred);
        }
      } catch {
        if (!cancelled) setTemplatesError('문서 템플릿 목록을 불러올 수 없습니다.');
      } finally {
        if (!cancelled) setTemplatesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, titleUid]);

  const displayTemplates = React.useMemo(() => {
    const seen = new Set<string>();
    const merged: DocumentTemplateResponse[] = [];
    for (const template of [...templates, ...createdTemplates]) {
      if (seen.has(template.uid)) continue;
      seen.add(template.uid);
      merged.push(template);
    }
    return merged;
  }, [templates, createdTemplates]);

  const handleConfirmExisting = React.useCallback((): void => {
    const selected = documents.filter(
      (_doc, index) => rowSelection[String(index)] === true,
    );
    resolveOnce(
      selected.map((doc) => ({ id: doc.uid, title: doc.title, sourceRef: doc.uid })),
    );
    setOpen(false);
  }, [documents, rowSelection, resolveOnce]);

  const handleConfirmNew = React.useCallback((): void => {
    const parsed = newDocumentFormSchema.safeParse({
      title: newTitle,
      templateUid: selectedTemplateUid,
    });
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      setFieldErrors({
        ...(flat.title !== undefined && { title: flat.title[0] }),
        ...(flat.templateUid !== undefined && { templateUid: flat.templateUid[0] }),
      });
      return;
    }
    setFieldErrors({});
    const id = crypto.randomUUID();
    const title = parsed.data.title;
    paramsRef.current.registerNewDocument?.({
      id,
      title,
      templateUid: parsed.data.templateUid,
    });
    resolveOnce([{ id, title, sourceRef: `new-document:${id}` }]);
    setOpen(false);
  }, [newTitle, selectedTemplateUid, resolveOnce]);

  const handleConfirm = React.useCallback((): void => {
    if (mode === 'new') handleConfirmNew();
    else handleConfirmExisting();
  }, [mode, handleConfirmNew, handleConfirmExisting]);

  const handleCancel = React.useCallback((): void => {
    resolveOnce(null);
    setOpen(false);
  }, [resolveOnce]);

  const selectedCount = React.useMemo(
    () => Object.values(rowSelection).filter(Boolean).length,
    [rowSelection],
  );

  const newDocumentAvailable = editionUid !== '' && titleUid !== '';
  const selectedTemplateName =
    displayTemplates.find((template) => template.uid === selectedTemplateUid)?.name ??
    '문서 템플릿을 선택하세요';

  const pickerElement = (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) handleCancel();
        }}
        disablePointerDismissal
      >
      <DialogContent className="sm:max-w-lg" disablePointerDismissal>
        <DialogHeader>
          <DialogTitle>문서 추가</DialogTitle>
          <DialogDescription>
            북에 추가할 문서를 선택하거나 새 문서를 만드세요.
            {mode === 'existing' && selectedCount > 0 && ` (${selectedCount}개 선택됨)`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-1">
          <Button
            type="button"
            size="sm"
            variant={mode === 'existing' ? 'default' : 'outline'}
            aria-pressed={mode === 'existing'}
            onClick={() => setMode('existing')}
          >
            기존 문서 선택
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === 'new' ? 'default' : 'outline'}
            aria-pressed={mode === 'new'}
            disabled={!newDocumentAvailable}
            onClick={() => setMode('new')}
          >
            새 문서 만들기
          </Button>
        </div>
        {!newDocumentAvailable && (
          <div className="text-xs text-muted-foreground">
            새 문서를 만들려면 발행 단위와 출판물 정보가 필요합니다.
          </div>
        )}
        {(mode === 'new' ? templatesError : error) !== null && (
          <div
            role="alert"
            className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            {mode === 'new' ? templatesError : error}
          </div>
        )}
        {mode === 'existing' ? (
          <div className="max-h-80">
            <DataTable
              columns={pickerColumns}
              data={documents}
              enableRowSelection
              rowSelection={rowSelection}
              onRowSelectionChange={setRowSelection}
              hidePagination
              toolbar={() =>
                loading ? (
                  <div className="flex items-center justify-center py-4 text-muted-foreground">
                    불러오는 중...
                  </div>
                ) : null
              }
            />
          </div>
        ) : (
          <div className="flex flex-col gap-3 py-2">
            <div className="grid gap-2">
              <Label htmlFor="picker-document-title">
                문서명 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="picker-document-title"
                value={newTitle}
                maxLength={200}
                onChange={(event) => {
                  setNewTitle(event.target.value);
                  if (fieldErrors.title !== undefined) {
                    setFieldErrors((prev) => {
                      const { title: _removed, ...rest } = prev;
                      return rest;
                    });
                  }
                }}
                placeholder="문서명을 입력하세요"
              />
              {fieldErrors.title !== undefined && (
                <p className="text-sm text-destructive">{fieldErrors.title}</p>
              )}
            </div>
            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="picker-document-template">
                  문서 템플릿 <span className="text-destructive">*</span>
                </Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setSpecOpen(true)}
                >
                  새 용지 규격으로 만들기
                </Button>
              </div>
              <Select
                value={selectedTemplateUid === '' ? null : selectedTemplateUid}
                onValueChange={(value) => {
                  if (value === null) return;
                  setSelectedTemplateUid(value);
                  if (fieldErrors.templateUid !== undefined) {
                    setFieldErrors((prev) => {
                      const { templateUid: _removed, ...rest } = prev;
                      return rest;
                    });
                  }
                }}
              >
                <SelectTrigger id="picker-document-template" className="w-full">
                  <SelectValue placeholder="문서 템플릿을 선택하세요">
                    {templatesLoading ? '불러오는 중...' : selectedTemplateName}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {displayTemplates.map((template) => (
                    <SelectItem key={template.uid} value={template.uid}>
                      {template.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {fieldErrors.templateUid !== undefined && (
                <p className="text-sm text-destructive">{fieldErrors.templateUid}</p>
              )}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={handleCancel}>
            취소
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={mode === 'existing' && (loading || selectedCount === 0)}
          >
            추가
          </Button>
        </DialogFooter>
      </DialogContent>
      </Dialog>
      <CreateTemplateFromSpecDialogs
        specOpen={specOpen}
        onSpecOpenChange={setSpecOpen}
        titleUid={titleUid}
        defaultScope="title"
        onCreated={(template) => {
          setCreatedTemplates((prev) => [...prev, template]);
          setSelectedTemplateUid(template.uid);
          setFieldErrors((prev) => {
            if (prev.templateUid === undefined) return prev;
            const { templateUid: _removed, ...rest } = prev;
            return rest;
          });
        }}
      />
    </>
  );

  return { pickDocumentsToAdd, pickerElement };
};
