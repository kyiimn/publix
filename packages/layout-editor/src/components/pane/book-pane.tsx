import * as React from 'react';
import { Button } from '@publix/ui';
import {
  processBookDocuments,
  resolveBookNumbering,
  type BookData,
  type BookDocumentEntry,
} from 'layout-element/react';
import { useBookContext } from '../../contexts';
import { useBookDocumentPageCounts } from '../../hooks/use-book-document-page-counts';
import { buildBookNumberingDocs } from '../../hooks/use-book-runtime-context';
import { loadBookDocsMap, saveBookChangedDocs } from '../../lib/book-io';
import {
  resolveBookSpineWidthMm,
  runBookPreflight,
  type BookPreflightReport,
} from '../../lib/preflight';
import {
  BookDocumentNumberingDialog,
  BookNumberingDialog,
  BookSyncDialog,
} from '../dialog';
import type { PanelSlotProps } from '../panel/panel-registry';

const MAX_VISIBLE_PREFLIGHT_ISSUES = 20;
const EXPORT_POLL_INTERVAL_MS = 2000;

export type BookPaneProps = PanelSlotProps;

/**
 * 사이드바 북 패널 — 문서 목록·스타일 소스·페이지/챕터 배지·순서 변경·추가/제거·액션.
 */
export const BookPane: React.FC<BookPaneProps> = () => {
  const ctx = useBookContext();
  const adapter = ctx?.adapter ?? null;
  const book = ctx?.book ?? null;
  const saveBook = ctx?.saveBook;
  const [numberingOpen, setNumberingOpen] = React.useState(false);
  const [syncOpen, setSyncOpen] = React.useState(false);
  const [docNumberingId, setDocNumberingId] = React.useState<string | null>(null);
  const [preflightReport, setPreflightReport] = React.useState<BookPreflightReport | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [exportJobUid, setExportJobUid] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (exportJobUid === null || adapter?.getOutputJob === undefined) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async (): Promise<void> => {
      try {
        const job = await adapter.getOutputJob?.(exportJobUid);
        if (cancelled || job === undefined) return;
        if (job.status === 'COMPLETED') {
          setStatusMessage('PDF 출력 완료');
          setExportJobUid(null);
          return;
        }
        if (job.status === 'FAILED') {
          setErrorMessage(job.errorMessage ?? 'PDF 출력에 실패했습니다.');
          setExportJobUid(null);
          return;
        }
        if (job.status === 'CANCELLED') {
          setStatusMessage('PDF 출력 작업이 취소되었습니다.');
          setExportJobUid(null);
          return;
        }
        const progressLabel = job.progress !== undefined ? ` (${job.progress}%)` : '';
        setStatusMessage(`PDF 출력 진행 중${progressLabel}`);
      } catch (err) {
        if (!cancelled) {
          setErrorMessage(err instanceof Error ? err.message : '출력 상태 조회에 실패했습니다.');
          setExportJobUid(null);
          return;
        }
      }
      if (!cancelled) {
        timer = setTimeout(() => void poll(), EXPORT_POLL_INTERVAL_MS);
      }
    };
    timer = setTimeout(() => void poll(), EXPORT_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [exportJobUid, adapter]);

  const [localRefreshRevision, setLocalRefreshRevision] = React.useState(0);
  const activeDocumentId = ctx?.activeDocumentId ?? null;
  const hasSharedCounts = ctx?.pageCounts !== undefined;
  const localCounts = useBookDocumentPageCounts(
    hasSharedCounts ? null : book,
    hasSharedCounts ? undefined : adapter?.loadDocument,
    { revision: localRefreshRevision },
  );
  const pageCounts = hasSharedCounts ? ctx.pageCounts : localCounts.pageCounts;
  const missingDocumentIds = hasSharedCounts
    ? ctx.missingDocumentIds
    : localCounts.missingDocumentIds;

  const numbering = React.useMemo(() => {
    if (book === null) return null;
    return resolveBookNumbering(
      book,
      buildBookNumberingDocs(book, activeDocumentId, ctx?.getActiveDocumentData?.(), pageCounts),
    );
  }, [book, activeDocumentId, ctx, pageCounts]);

  const printSpec = adapter?.printSpec ?? null;
  const spineWidthMm = React.useMemo(
    () => resolveBookSpineWidthMm(printSpec, numbering?.totalPdfPages ?? 0),
    [printSpec, numbering],
  );

  if (ctx === null || adapter === null || book === null || saveBook === undefined) {
    return (
      <div className="p-3 text-xs text-muted-foreground">열린 북이 없습니다.</div>
    );
  }

  const runAction = async (action: () => Promise<void>, fallbackMessage: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      await action();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : fallbackMessage);
    } finally {
      setBusy(false);
    }
  };

  const handleSetStyleSource = async (documentId: string): Promise<void> => {
    await runAction(
      () => saveBook({ ...book, styleSourceDocumentId: documentId }),
      '스타일 소스를 변경하지 못했습니다.',
    );
  };

  const handleMove = async (index: number, delta: -1 | 1): Promise<void> => {
    const target = index + delta;
    if (target < 0 || target >= book.documents.length) return;
    const documents = [...book.documents];
    const current = documents[index];
    const swap = documents[target];
    if (current === undefined || swap === undefined) return;
    documents[index] = swap;
    documents[target] = current;
    await runAction(() => saveBook({ ...book, documents }), '문서 순서를 변경하지 못했습니다.');
  };

  const handleRemove = async (documentId: string): Promise<void> => {
    const documents = book.documents.filter((doc) => doc.id !== documentId);
    const next: BookData = { ...book, documents };
    if (book.styleSourceDocumentId === documentId) {
      const firstId = documents[0]?.id;
      if (firstId !== undefined) next.styleSourceDocumentId = firstId;
      else delete next.styleSourceDocumentId;
    }
    await runAction(() => saveBook(next), '문서를 제거하지 못했습니다.');
  };

  const handleAdd = async (): Promise<void> => {
    await runAction(async () => {
      const picked: BookDocumentEntry[] | null = (await adapter.pickDocumentsToAdd?.()) ?? null;
      if (picked === null || picked.length === 0) return;
      const existing = new Set(book.documents.map((doc) => doc.id));
      const added = picked.filter((entry) => !existing.has(entry.id));
      if (added.length === 0) return;
      await saveBook({ ...book, documents: [...book.documents, ...added] });
    }, '문서를 추가하지 못했습니다.');
  };

  const handleRefreshAll = async (): Promise<void> => {
    await runAction(async () => {
      const { docsById, missingIds } = await loadBookDocsMap(book, ctx);
      const result = processBookDocuments({ book, docsById });
      const { failedIds } = await saveBookChangedDocs(
        result.changedDocumentIds,
        result.documents,
        ctx,
      );
      ctx.notifyChanged();
      ctx.notifyNumberingChanged();
      if (!hasSharedCounts) setLocalRefreshRevision((r) => r + 1);
      setStatusMessage(
        result.changedDocumentIds.length > 0
          ? `${result.changedDocumentIds.length}개 문서 갱신`
          : '갱신할 항목이 없습니다',
      );
      const warnings: string[] = [];
      if (missingIds.length > 0) warnings.push(`누락 문서 ${missingIds.length}건 제외`);
      if (failedIds.length > 0) warnings.push(`저장 실패 ${failedIds.length}건`);
      if (warnings.length > 0) setErrorMessage(warnings.join(' · '));
    }, '북 전체 갱신에 실패했습니다.');
  };

  const handleRefreshNumbers = (): void => {
    setErrorMessage(null);
    if (!hasSharedCounts) setLocalRefreshRevision((r) => r + 1);
    ctx.notifyNumberingChanged();
    ctx.notifyChanged();
    setStatusMessage('번호를 갱신했습니다');
  };

  const handleRunPreflight = async (): Promise<void> => {
    await runAction(async () => {
      const report = await runBookPreflight(
        book,
        async (documentId) => {
          if (documentId === activeDocumentId) {
            const live = ctx.getActiveDocumentData?.();
            if (live !== undefined) return live;
          }
          return adapter.loadDocument(documentId);
        },
        undefined,
        printSpec ?? undefined,
      );
      setPreflightReport(report);
    }, '프리플라이트 실행에 실패했습니다.');
  };

  const handleExportPdf = async (): Promise<void> => {
    if (adapter.exportBookPdf === undefined) return;
    await runAction(async () => {
      const result = await adapter.exportBookPdf?.(book);
      if (result !== undefined && result.jobUid !== undefined) {
        setStatusMessage(`PDF 출력 작업 등록됨 (${result.jobUid})`);
        if (adapter.getOutputJob !== undefined) {
          setExportJobUid(result.jobUid);
        }
      } else {
        setStatusMessage('PDF 출력 작업을 등록했습니다');
      }
    }, 'PDF 내보내기에 실패했습니다.');
  };

  const visibleIssues = preflightReport?.issues.slice(0, MAX_VISIBLE_PREFLIGHT_ISSUES) ?? [];
  const hiddenIssueCount =
    preflightReport !== null
      ? Math.max(0, preflightReport.issues.length - MAX_VISIBLE_PREFLIGHT_ISSUES)
      : 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-auto p-2 text-xs">
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleAdd()}>
          문서 추가
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setNumberingOpen(true)}>
          번호 매기기
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setSyncOpen(true)}>
          스타일 동기화
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleRefreshAll()}>
          북 전체 갱신
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={handleRefreshNumbers}>
          번호 갱신
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleRunPreflight()}>
          프리플라이트
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || adapter.exportBookPdf === undefined}
          onClick={() => void handleExportPdf()}
        >
          PDF 내보내기
        </Button>
      </div>

      {statusMessage !== null && <div className="text-[11px] text-muted-foreground">{statusMessage}</div>}
      {errorMessage !== null && <div role="alert" className="text-[11px] text-destructive">{errorMessage}</div>}

      {spineWidthMm !== null && (
        <div className="text-[11px] text-muted-foreground" data-book-spine-width>
          권장 책등 폭 {spineWidthMm.toFixed(2)}mm
        </div>
      )}

      <ul className="flex flex-col gap-1">
        {book.documents.map((entry, index) => {
          const result = numbering?.documents.find((d) => d.documentId === entry.id);
          const isMissing = missingDocumentIds?.has(entry.id) === true;
          const labels = result?.formattedPageNumbers ?? [];
          const firstLabel = labels[0];
          const lastLabel = labels[labels.length - 1];
          const cached = entry.cachedPageRange;
          const pageRange = isMissing
            ? '?'
            : labels.length > 0
              ? (firstLabel === lastLabel ? String(firstLabel) : `${String(firstLabel)}–${String(lastLabel)}`)
              : cached !== undefined
                ? (cached.startPageLabel === cached.endPageLabel
                    ? cached.startPageLabel
                    : `${cached.startPageLabel}–${cached.endPageLabel}`)
                : '—';
          const chapterNumber = result?.chapterNumber ?? null;
          const isSource = book.styleSourceDocumentId === entry.id;
          const isActive = entry.id === activeDocumentId;
          return (
            <li
              key={entry.id}
              data-book-document-id={entry.id}
              className="flex flex-col gap-1 rounded border border-border/60 px-2 py-1"
            >
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant={isSource ? 'default' : 'ghost'}
                  aria-label={`스타일 소스 ${entry.title}`}
                  aria-pressed={isSource}
                  onClick={() => void handleSetStyleSource(entry.id)}
                >
                  소스
                </Button>
                <button
                  type="button"
                  className="flex-1 truncate text-left"
                  title={entry.title}
                  onDoubleClick={() => void adapter.openDocument(entry.id)}
                >
                  {entry.title}
                </button>
                {isMissing && (
                  <span
                    data-book-doc-status="missing"
                    title="문서를 불러올 수 없습니다"
                    aria-label="누락"
                    className="rounded bg-destructive/10 px-1 text-destructive"
                  >
                    누락
                  </span>
                )}
                {!isMissing && isActive && (
                  <span
                    data-book-doc-status="open"
                    title="현재 열린 문서"
                    aria-label="열림"
                    className="rounded bg-muted px-1"
                  >
                    열림
                  </span>
                )}
                <span className="rounded bg-muted px-1" data-book-page-range>
                  {pageRange}
                </span>
                {chapterNumber !== null && (
                  <span className="rounded bg-muted px-1" data-book-chapter>
                    Ch.{chapterNumber}
                  </span>
                )}
                {result?.trailingBlankPages === 1 && (
                  <span title="자동 빈 페이지 삽입" aria-label="빈 페이지">∅</span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`위로 이동 ${entry.title}`}
                  disabled={busy || index === 0}
                  onClick={() => void handleMove(index, -1)}
                >
                  ↑
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`아래로 이동 ${entry.title}`}
                  disabled={busy || index === book.documents.length - 1}
                  onClick={() => void handleMove(index, 1)}
                >
                  ↓
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`문서 번호 매기기 ${entry.title}`}
                  disabled={busy}
                  onClick={() => setDocNumberingId(entry.id)}
                >
                  번호
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`문서 제거 ${entry.title}`}
                  disabled={busy}
                  onClick={() => void handleRemove(entry.id)}
                >
                  제거
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      {preflightReport !== null && (
        <div className="rounded border border-border/60 p-2" data-book-preflight-report>
          <div>
            오류 {preflightReport.counts.error} · 경고 {preflightReport.counts.warning} · 정보 {preflightReport.counts.info}
          </div>
          <ul>
            {visibleIssues.map((issue) => (
              <li key={issue.id}>
                <button
                  type="button"
                  className="text-left underline-offset-2 hover:underline"
                  onClick={() => {
                    const docId = typeof issue.details?.documentId === 'string' ? issue.details.documentId : null;
                    if (docId !== null) void adapter.openDocument(docId);
                  }}
                >
                  [{issue.severity}] {issue.title}
                </button>
              </li>
            ))}
          </ul>
          {hiddenIssueCount > 0 && (
            <div className="mt-1 text-[11px] text-muted-foreground">외 {hiddenIssueCount}건</div>
          )}
        </div>
      )}

      <BookNumberingDialog open={numberingOpen} onOpenChange={setNumberingOpen} />
      <BookSyncDialog open={syncOpen} onOpenChange={setSyncOpen} />
      <BookDocumentNumberingDialog
        open={docNumberingId !== null}
        documentId={docNumberingId ?? ''}
        onOpenChange={(open) => {
          if (!open) setDocNumberingId(null);
        }}
      />
    </div>
  );
};
