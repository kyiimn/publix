import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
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
import type { DocumentData, TocStyleDefinition } from 'layout-element/react';
import { canonicalizeTocStyle } from 'layout-element/react';
import { useBookContext, useEditManagerContext } from '../../contexts';
import { runBookScopedEdit } from '../../lib/book-io';
import { TocStyleManagerDialog } from './toc-style-manager-dialog';
import { TocStyleForm, type TocStyleDraft, defaultTocStyleDraft, toTocStyleDraft } from './toc-style-form';
import { resolvePlacedTargetFrameId } from './resolve-placed-target-frame';

export type TocDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

export const TocDialog: React.FC<TocDialogProps> = ({ open, onOpenChange, pageData }) => {
  const formId = React.useId();
  const editManager = useEditManagerContext();
  const bookCtx = useBookContext();
  const bookOpen = bookCtx !== null;
  const [busy, setBusy] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const tocStyles = pageData?.tocStyles ?? [];
  const tocStylesRef = React.useRef(tocStyles);
  tocStylesRef.current = tocStyles;

  const [selectedStyleId, setSelectedStyleId] = React.useState('');
  const [managerOpen, setManagerOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<TocStyleDraft>(defaultTocStyleDraft());
  const inlineNewIdRef = React.useRef<string>('');

  React.useEffect(() => {
    if (!open) return;
    const firstStyle = tocStyles[0];
    if (!firstStyle) {
      if (selectedStyleId !== '') setSelectedStyleId('');
      if (inlineNewIdRef.current === '') inlineNewIdRef.current = `toc-${crypto.randomUUID()}`;
    } else if (!tocStyles.some((s) => s.id === selectedStyleId)) {
      setSelectedStyleId(firstStyle.id);
    }
  }, [open, tocStyles, selectedStyleId]);

  const selectedStyle = tocStyles.find((s) => s.id === selectedStyleId);
  const isCreatingInline = tocStyles.length === 0;

  const prevOpenRef = React.useRef(false);
  const prevSelectedStyleIdRef = React.useRef(selectedStyleId);
  const prevManagerOpenRef = React.useRef(false);

  React.useEffect(() => {
    const justOpened = !prevOpenRef.current && open;
    const styleChanged = prevSelectedStyleIdRef.current !== selectedStyleId;
    const justClosedManager = prevManagerOpenRef.current && !managerOpen;
    prevOpenRef.current = open;
    prevSelectedStyleIdRef.current = selectedStyleId;
    prevManagerOpenRef.current = managerOpen;
    if (!open) return;
    if (!justOpened && !styleChanged && !justClosedManager) return;
    const style = tocStylesRef.current.find((s) => s.id === selectedStyleId);
    if (style) {
      setDraft(toTocStyleDraft(style));
    } else if (tocStylesRef.current.length === 0) {
      inlineNewIdRef.current = `toc-${crypto.randomUUID()}`;
      setDraft(defaultTocStyleDraft());
    }
  }, [open, selectedStyleId, managerOpen]);

  const styleItems = React.useMemo(
    () => tocStyles.map((s) => ({ value: s.id, label: s.name })),
    [tocStyles],
  );

  const buildCanonicalStyle = (): TocStyleDefinition | null => {
    const trimmedName = draft.name.trim();
    if (trimmedName.length === 0 || draft.entries.length === 0) return null;
    const id = selectedStyle?.id ?? (inlineNewIdRef.current || `toc-${crypto.randomUUID()}`);
    return canonicalizeTocStyle({ id, ...draft, name: trimmedName });
  };

  const canSaveOrConfirm = isCreatingInline
    ? draft.name.trim().length > 0 && draft.entries.length > 0
    : selectedStyle !== undefined && draft.entries.length > 0;

  const handleSaveStyle = (): void => {
    const canonical = buildCanonicalStyle();
    if (!canonical) return;
    editManager?.upsertTocStyle(canonical);
    if (isCreatingInline) {
      setSelectedStyleId(canonical.id);
    }
  };

  const handleConfirm = async (): Promise<void> => {
    const canonical = buildCanonicalStyle();
    if (!canonical) return;
    const target = resolvePlacedTargetFrameId(pageData, editManager?.focusedTextFrame?.id);
    const book = bookCtx?.book ?? null;
    const adapter = bookCtx?.adapter ?? null;
    const activeDocumentId = bookCtx?.activeDocumentId ?? null;
    if (
      bookOpen &&
      book !== null &&
      adapter !== null &&
      activeDocumentId !== null &&
      canonical.includeBookDocuments === true &&
      editManager !== null &&
      editManager !== undefined &&
      pageData !== undefined
    ) {
      setBusy(true);
      setErrorMessage(null);
      try {
        const { failedIds } = await runBookScopedEdit(
          book,
          { adapter, activeDocumentId, notifyChanged: bookCtx.notifyChanged },
          pageData,
          ({ docsById, onOtherDocumentsChanged }) => {
            editManager.saveTocStyleAndGenerateToc(canonical, target, {
              placement: 'auto',
              bookScope: {
                book,
                docsById,
                documentId: activeDocumentId,
                onOtherDocumentsChanged,
              },
            });
          },
        );
        if (failedIds.length > 0) {
          setErrorMessage(
            `현재 문서는 갱신되었으나 다른 북 문서 ${failedIds.length}건을 저장하지 못했습니다.`,
          );
          return;
        }
        onOpenChange(false);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : '목차 생성 중 오류가 발생했습니다.');
      } finally {
        setBusy(false);
      }
      return;
    }
    // 배치 대상 프레임이 없으면 Place Gun 대기가 되며, 캔버스 클릭 배치를 위해 다이얼로그는 닫는다.
    editManager?.saveTocStyleAndGenerateToc(
      canonical,
      target,
      { placement: target !== undefined ? 'auto' : 'place-gun' },
    );
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[640px]">
          <DialogHeader>
            <DialogTitle>목차</DialogTitle>
          </DialogHeader>

          <div className="space-y-1.5 py-2 text-xs">
            <div className="flex items-center justify-between gap-1">
              <Label htmlFor={`${formId}-style-select`} className="text-xs">목차 스타일</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setManagerOpen(true)}
              >
                스타일 관리…
              </Button>
            </div>
            {styleItems.length === 0 ? (
              <div className="rounded border border-dashed px-2 py-1.5 text-muted-foreground">
                정의된 목차 스타일이 없습니다. 아래에서 새 스타일을 작성하거나 [스타일 관리…]에서 생성하세요.
              </div>
            ) : (
              <Select
                value={selectedStyleId}
                items={styleItems}
                onValueChange={(v) => setSelectedStyleId(v ?? '')}
              >
                <SelectTrigger id={`${formId}-style-select`} aria-label="목차 스타일">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {styleItems.map((it) => (
                    <SelectItem key={it.value} value={it.value}>
                      {it.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {(selectedStyle !== undefined || isCreatingInline) && (
            <TocStyleForm
              value={draft}
              onChange={setDraft}
              pageData={pageData}
              showName={isCreatingInline}
              includeBookDocumentsEnabled={bookOpen}
            />
          )}

          {errorMessage !== null && (
            <div role="alert" className="py-1 text-xs text-destructive">
              {errorMessage}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
              취소
            </Button>
            <Button size="sm" variant="outline" disabled={busy || !canSaveOrConfirm} onClick={handleSaveStyle}>
              스타일 저장
            </Button>
            <Button size="sm" disabled={busy || !canSaveOrConfirm} onClick={() => void handleConfirm()}>
              확인
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TocStyleManagerDialog open={managerOpen} onOpenChange={setManagerOpen} pageData={pageData} />
    </>
  );
};
