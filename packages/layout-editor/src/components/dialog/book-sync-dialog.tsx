import * as React from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
} from '@publix/ui';
import {
  synchronizeBook,
  type BookDocumentEntry,
  type BookSyncDocumentReport,
  type BookSyncOptions,
} from 'layout-element/react';
import { useBookContext } from '../../contexts';
import { loadBookDocsMap, saveBookChangedDocs } from '../../lib/book-io';

type SyncOptionKey = keyof BookSyncOptions;

const SYNC_OPTION_ITEMS: readonly { key: SyncOptionKey; label: string; defaultValue: boolean }[] = [
  { key: 'paragraphStyles', label: '문단 스타일', defaultValue: true },
  { key: 'characterStyles', label: '문자 스타일', defaultValue: true },
  { key: 'colors', label: '색상', defaultValue: true },
  { key: 'masters', label: '마스터 페이지', defaultValue: true },
  { key: 'tocStyles', label: '목차 스타일', defaultValue: true },
  { key: 'crossReferenceFormats', label: '상호참조 형식', defaultValue: true },
  { key: 'lists', label: '목록', defaultValue: true },
  { key: 'footnoteOptions', label: '각주 옵션', defaultValue: false },
  { key: 'endnoteOptions', label: '미주 옵션', defaultValue: false },
];

export type BookSyncDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** 스타일 소스 동기화 다이얼로그. */
export const BookSyncDialog: React.FC<BookSyncDialogProps> = ({ open, onOpenChange }) => {
  const ctx = useBookContext();
  const book = ctx?.book ?? null;
  const adapter = ctx?.adapter ?? null;
  const sourceId = book?.styleSourceDocumentId ?? book?.documents[0]?.id ?? null;
  const targets = React.useMemo<readonly BookDocumentEntry[]>(
    () => (book?.documents ?? []).filter((doc) => doc.id !== sourceId),
    [book, sourceId],
  );

  const [options, setOptions] = React.useState<BookSyncOptions>(() => {
    const initial: BookSyncOptions = {};
    for (const item of SYNC_OPTION_ITEMS) {
      initial[item.key] = item.defaultValue;
    }
    return initial;
  });
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [reports, setReports] = React.useState<BookSyncDocumentReport[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const wasOpenRef = React.useRef(false);

  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setSelectedIds(targets.map((doc) => doc.id));
    setReports([]);
    setError(null);
    const defaults: BookSyncOptions = {};
    for (const item of SYNC_OPTION_ITEMS) defaults[item.key] = item.defaultValue;
    setOptions(defaults);
  }, [open, targets]);

  const toggleOption = (key: SyncOptionKey, value: boolean): void => {
    setOptions((prev) => ({ ...prev, [key]: value }));
  };

  const toggleTarget = (id: string, value: boolean): void => {
    setSelectedIds((prev) =>
      value ? [...new Set([...prev, id])] : prev.filter((docId) => docId !== id),
    );
  };

  const handleRun = async (): Promise<void> => {
    if (ctx === null || book === null || adapter === null || sourceId === null || busy) return;
    setError(null);
    setBusy(true);
    try {
      const { docsById, missingIds } = await loadBookDocsMap(book, ctx);
      if (!docsById.has(sourceId)) {
        setError('스타일 소스 문서를 불러올 수 없습니다.');
        return;
      }
      const result = synchronizeBook(book, docsById, options, selectedIds);
      const { failedIds } = await saveBookChangedDocs(result.changedDocumentIds, result.documents, ctx);
      ctx.notifyChanged();
      setReports(result.reports);
      const warnings: string[] = [];
      const skippedTargets = selectedIds.filter((id) => missingIds.includes(id));
      if (skippedTargets.length > 0) {
        warnings.push(`불러오지 못한 대상 문서 ${skippedTargets.length}건을 건너뛰었습니다.`);
      }
      if (failedIds.length > 0) {
        warnings.push(`저장 실패 문서 ${failedIds.length}건이 있습니다.`);
      }
      if (warnings.length > 0) setError(warnings.join(' '));
    } catch (err) {
      setError(err instanceof Error ? err.message : '스타일 동기화에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>스타일 소스 동기화</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2 text-xs">
          {targets.length === 0 ? (
            <div className="text-muted-foreground">동기화할 대상 문서가 없습니다.</div>
          ) : (
            <div className="space-y-1">
              <Label className="text-xs">대상 문서</Label>
              {targets.map((doc) => (
                <div key={doc.id} className="flex items-center gap-2">
                  <Checkbox
                    id={`book-sync-target-${doc.id}`}
                    checked={selectedIds.includes(doc.id)}
                    onCheckedChange={(v) => toggleTarget(doc.id, v === true)}
                  />
                  <Label htmlFor={`book-sync-target-${doc.id}`} className="text-xs font-normal">
                    {doc.title}
                  </Label>
                </div>
              ))}
            </div>
          )}

          <p className="text-[11px] text-muted-foreground">
            InDesign 동기화 옵션 대응: 문단·문자 스타일, 색상, 마스터 페이지, 목차 스타일, 상호참조 형식, 목록.
            각주·미주 옵션은 본 제품 확장입니다. 상호참조 본문은 [북 전체 갱신]으로 재해석됩니다.
          </p>

          <div className="grid grid-cols-2 gap-1">
            {SYNC_OPTION_ITEMS.map((item) => (
              <div key={item.key} className="flex items-center gap-2">
                <Checkbox
                  id={`book-sync-opt-${item.key}`}
                  checked={options[item.key] === true}
                  onCheckedChange={(v) => toggleOption(item.key, v === true)}
                />
                <Label htmlFor={`book-sync-opt-${item.key}`} className="text-xs font-normal">
                  {item.label}
                </Label>
              </div>
            ))}
          </div>

          {error !== null && <div className="text-destructive">{error}</div>}

          {reports.length > 0 && (
            <div className="space-y-1 rounded border border-border/60 p-2" data-book-sync-report>
              <div className="font-medium">동기화 결과</div>
              {reports.map((report) => {
                const title =
                  book?.documents.find((doc) => doc.id === report.documentId)?.title ??
                  report.documentId;
                return (
                  <div key={report.documentId}>
                    {title}: 추가 {report.counts.added} · 갱신 {report.counts.updated} · 유지 {report.counts.unchanged}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            닫기
          </Button>
          <Button size="sm" disabled={selectedIds.length === 0 || busy} onClick={() => void handleRun()}>
            {busy ? '동기화 중…' : '동기화 실행'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
