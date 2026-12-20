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
import {
  DEFAULT_CROSS_REF_FORMATS,
  collectCrossReferenceParagraphTargets,
  type CrossReferenceDestinationType,
  type DocumentData,
  type DocumentEngine,
} from 'layout-element/react';
import { useBookContext, useEditManagerContext } from '../../contexts';
import { CrossRefFormatDialog } from './cross-ref-format-dialog';

export type CrossRefInsertDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

const DEST_TYPE_ITEMS: readonly { value: CrossReferenceDestinationType; label: string }[] = [
  { value: 'paragraph', label: '문단' },
  { value: 'textAnchor', label: '텍스트 앵커' },
];

export const CrossRefInsertDialog: React.FC<CrossRefInsertDialogProps> = ({
  open,
  onOpenChange,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const bookCtx = useBookContext();
  const book = bookCtx?.book ?? null;
  const adapter = bookCtx?.adapter ?? null;
  const activeDocumentId = bookCtx?.activeDocumentId ?? null;
  const [destType, setDestType] = React.useState<CrossReferenceDestinationType>('paragraph');
  const [targetDocumentId, setTargetDocumentId] = React.useState('');
  const [externalDoc, setExternalDoc] = React.useState<DocumentData | null>(null);
  const [loadingExternal, setLoadingExternal] = React.useState(false);
  const [externalError, setExternalError] = React.useState<string | null>(null);
  const [selectedParaKey, setSelectedParaKey] = React.useState('');
  const [selectedAnchorId, setSelectedAnchorId] = React.useState('');
  const [formatId, setFormatId] = React.useState(DEFAULT_CROSS_REF_FORMATS[0]?.id ?? '');
  const [charStyleName, setCharStyleName] = React.useState('__none__');
  const [formatDialogOpen, setFormatDialogOpen] = React.useState(false);

  const liveDocEngine = (
    editManager?.pageEl?.closest('x-layout-document') as { engine?: DocumentEngine } | null | undefined
  )?.engine;

  React.useEffect(() => {
    if (targetDocumentId === '' || adapter === null) {
      setExternalDoc(null);
      setLoadingExternal(false);
      setExternalError(null);
      return;
    }
    let cancelled = false;
    // Clear stale doc synchronously so paragraphs/anchors from the previous target cannot be inserted.
    setExternalDoc(null);
    setSelectedParaKey('');
    setSelectedAnchorId('');
    setLoadingExternal(true);
    setExternalError(null);
    void adapter
      .loadDocument(targetDocumentId)
      .then((doc) => {
        if (cancelled) return;
        setExternalDoc(doc);
        if (doc === null) {
          setExternalError('대상 문서를 불러올 수 없습니다.');
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setExternalDoc(null);
        const detail = error instanceof Error ? `: ${error.message}` : '';
        setExternalError(`대상 문서 로드 중 오류가 발생했습니다${detail}`);
      })
      .finally(() => {
        if (!cancelled) setLoadingExternal(false);
      });
    return () => {
      cancelled = true;
    };
  }, [targetDocumentId, adapter]);

  const isExternalTarget = targetDocumentId !== '';
  const targetDoc = isExternalTarget ? externalDoc : pageData;

  const targetDocItems = React.useMemo(
    () => [
      { value: '', label: '현재 문서' },
      ...(book?.documents ?? [])
        .filter((doc) => doc.id !== activeDocumentId)
        .map((doc) => ({ value: doc.id, label: doc.title })),
    ],
    [book, activeDocumentId],
  );

  const paraTargets = React.useMemo(
    () =>
      targetDoc
        ? collectCrossReferenceParagraphTargets(targetDoc, isExternalTarget ? undefined : liveDocEngine)
        : [],
    [targetDoc, isExternalTarget, liveDocEngine],
  );
  const anchors = targetDoc?.textAnchors ?? [];
  const formats = pageData?.crossReferenceFormats ?? DEFAULT_CROSS_REF_FORMATS;
  const charStyles = React.useMemo(
    () => (pageData?.styles ?? []).filter((s) => s.type === 'character').map((s) => s.name),
    [pageData?.styles],
  );

  React.useEffect(() => {
    if (!open) return;
    setSelectedParaKey((prev) =>
      paraTargets.some((t) => t.key === prev) ? prev : (paraTargets[0]?.key ?? ''),
    );
    setSelectedAnchorId((prev) =>
      anchors.some((a) => a.id === prev) ? prev : (anchors[0]?.id ?? ''),
    );
    setFormatId((prev) =>
      formats.some((f) => f.id === prev) ? prev : (formats[0]?.id ?? DEFAULT_CROSS_REF_FORMATS[0]?.id ?? ''),
    );
    setCharStyleName((prev) =>
      prev === '__none__' || charStyles.includes(prev) ? prev : '__none__',
    );
  }, [open, paraTargets, anchors, formats, charStyles]);

  React.useEffect(() => {
    if (!open) {
      setTargetDocumentId('');
      setExternalDoc(null);
    }
  }, [open]);

  const paraItems = React.useMemo(
    () => paraTargets.map((t) => ({ value: t.key, label: t.label })),
    [paraTargets],
  );
  const anchorItems = React.useMemo(
    () => anchors.map((a) => ({ value: a.id, label: a.name })),
    [anchors],
  );
  const formatItems = React.useMemo(
    () => formats.map((f) => ({ value: f.id, label: f.name })),
    [formats],
  );
  const charStyleItems = React.useMemo(
    () => [
      { value: '__none__', label: '없음 (본문 상속)' },
      ...charStyles.map((n) => ({ value: n, label: n })),
    ],
    [charStyles],
  );

  const canInsert =
    !loadingExternal &&
    Boolean(editManager?.focusedTextFrame) &&
    !editManager?.focusedNote &&
    (destType === 'textAnchor' ? selectedAnchorId.length > 0 : paraTargets.some((t) => t.key === selectedParaKey));

  const handleInsert = (): void => {
    if (!editManager || !canInsert) return;
    const externalTarget = targetDocumentId !== '' ? { targetDocumentId } : {};
    if (destType === 'textAnchor') {
      if (!selectedAnchorId) return;
      editManager.insertCrossReference({
        destinationType: 'textAnchor',
        targetAnchorId: selectedAnchorId,
        formatId,
        ...externalTarget,
        ...(charStyleName !== '__none__' && { characterStyleName: charStyleName }),
      });
    } else {
      const target = paraTargets.find((t) => t.key === selectedParaKey);
      if (!target) return;
      editManager.insertCrossReference({
        destinationType: 'paragraph',
        ...(target.storyId !== undefined && { targetStoryId: target.storyId }),
        ...(target.frameId !== undefined && { targetFrameId: target.frameId }),
        targetParagraphIndex: target.paragraphIndex,
        formatId,
        ...externalTarget,
        ...(charStyleName !== '__none__' && { characterStyleName: charStyleName }),
      });
    }
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>상호 참조 삽입</DialogTitle>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <Label className="text-xs">링크 대상 유형</Label>
              <Select
                value={destType}
                items={DEST_TYPE_ITEMS}
                onValueChange={(v) => setDestType(v as CrossReferenceDestinationType)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DEST_TYPE_ITEMS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {book !== null && (
              <div className="space-y-1">
                <Label className="text-xs">대상 문서</Label>
                <Select
                  value={targetDocumentId}
                  items={targetDocItems}
                  onValueChange={(v) => setTargetDocumentId(v ?? '')}
                >
                  <SelectTrigger aria-label="대상 문서">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {targetDocItems.map((it) => (
                      <SelectItem key={it.value} value={it.value}>
                        {it.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {destType === 'paragraph' ? (
              <div className="space-y-1">
                <Label className="text-xs">대상 문단</Label>
                {paraItems.length === 0 ? (
                  <div className="rounded border border-dashed px-2 py-2 text-muted-foreground">
                    참조할 수 있는 본문 문단이 없습니다.
                  </div>
                ) : (
                  <Select
                    value={selectedParaKey}
                    items={paraItems}
                    onValueChange={(v) => setSelectedParaKey(v ?? '')}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {paraItems.map((it) => (
                        <SelectItem key={it.value} value={it.value}>
                          {it.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            ) : (
              <div className="space-y-1">
                <Label className="text-xs">대상 텍스트 앵커</Label>
                {anchorItems.length === 0 ? (
                  <div className="rounded border border-dashed px-2 py-2 text-muted-foreground">
                    등록된 텍스트 앵커가 없습니다. 먼저 앵커를 삽입하세요.
                  </div>
                ) : (
                  <Select
                    value={selectedAnchorId}
                    items={anchorItems}
                    onValueChange={(v) => setSelectedAnchorId(v ?? '')}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {anchorItems.map((it) => (
                        <SelectItem key={it.value} value={it.value}>
                          {it.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-xs">상호 참조 형식</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-[11px]"
                  onClick={() => setFormatDialogOpen(true)}
                >
                  형식 관리…
                </Button>
              </div>
              <Select
                value={formatId}
                items={formatItems}
                onValueChange={(v) => setFormatId(v ?? DEFAULT_CROSS_REF_FORMATS[0]?.id ?? '')}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {formatItems.map((it) => (
                    <SelectItem key={it.value} value={it.value}>
                      {it.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">문자 스타일 (선택)</Label>
              <Select
                value={charStyleName}
                items={charStyleItems}
                onValueChange={(v) => setCharStyleName(v ?? '__none__')}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {charStyleItems.map((it) => (
                    <SelectItem key={it.value} value={it.value}>
                      {it.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter>
            {externalError !== null && (
              <span className="mr-auto text-xs text-destructive">{externalError}</span>
            )}
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              취소
            </Button>
            <Button size="sm" disabled={!canInsert} onClick={handleInsert}>
              {loadingExternal ? '불러오는 중…' : '삽입'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CrossRefFormatDialog
        open={formatDialogOpen}
        onOpenChange={setFormatDialogOpen}
        pageData={pageData}
      />
    </>
  );
};
