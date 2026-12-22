import * as React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookMarked,
  BookOpen,
  ChevronDown,
  FileDown,
  GripVertical,
  Hash,
  Info,
  KeyRound,
  Package,
  Plus,
  Printer,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  Button,
  Checkbox,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@publix/ui';
import {
  detectBookSyncDrift,
  processBookDocuments,
  resolveBookNumbering,
  synchronizeBook,
  type BookData,
  type BookDocumentEntry,
  type BookSyncDriftResult,
  type DocumentData,
} from 'layout-element/react';
import { useBookContext, type BookHostAdapter } from '../../contexts';
import { useBookDocumentPageCounts } from '../../hooks/use-book-document-page-counts';
import { buildBookNumberingDocs } from '../../hooks/use-book-runtime-context';
import {
  resolveBookDocumentStatus,
  type BookDocumentStatus,
} from '../../lib/book-document-status';
import {
  addBookDocument,
  moveBookDocument,
  removeBookDocument,
  resolveBookStyleSourceId,
  setBookStyleSource,
} from '../../lib/book-ops';
import { loadBookDocsMap, saveBookChangedDocs } from '../../lib/book-io';
import {
  formatBookSyncDriftItems,
  resolveBookSyncSignature,
  resolveEffectiveBookSyncOptions,
  summarizeBookSyncDrift,
  type BookSyncDriftLine,
} from '../../lib/book-sync-options';
import {
  refreshBookNumbering,
  type RefreshBookNumberingScope,
} from '../../lib/refresh-book-numbering';
import {
  resolveBookSpineWidthMm,
  runBookPreflight,
  type BookPreflightReport,
} from '../../lib/preflight';
import {
  BookDocumentNumberingDialog,
  BookNumberingDialog,
  BookSyncDriftConfirmDialog,
  BookSyncDialog,
} from '../dialog';
import type { PanelSlotProps } from '../panel/panel-registry';

const MAX_VISIBLE_PREFLIGHT_ISSUES = 20;
/** 출력 작업 완료 폴링 주기(ms) — BookPane·호스트 인쇄 헬퍼 공용 단일 소스. */
export const EXPORT_POLL_INTERVAL_MS = 2000;
const BOOK_DOCUMENT_DRAG_MIME = 'application/x-publix-book-document-id';
const BOOK_LIST_GRID_TEMPLATE = '20px 26px 28px minmax(0, 1fr) auto';

const STATUS_LABELS: Readonly<Record<BookDocumentStatus, string>> = {
  open: '열림',
  closed: '닫힘',
  missing: '누락',
  'in-use': '사용 중',
  modified: '수정됨',
};

const statusTooltip = (status: BookDocumentStatus, lockUserName: string | null): string => {
  switch (status) {
    case 'missing':
      return '문서를 불러올 수 없습니다';
    case 'in-use':
      return lockUserName !== null && lockUserName.length > 0
        ? `in use: ${lockUserName}`
        : 'in use';
    case 'open':
      return '현재 열린 문서';
    case 'modified':
      return '북이 닫힌 동안 문서가 수정되었습니다';
    case 'closed':
      return '닫힘';
  }
};

const statusClassName = (status: BookDocumentStatus): string => {
  switch (status) {
    case 'missing':
      return 'rounded bg-destructive/10 px-1 py-0.5 text-[10px] font-medium text-destructive';
    case 'in-use':
      return 'rounded bg-amber-500/15 px-1 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300';
    case 'modified':
      return 'rounded bg-blue-500/15 px-1 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300';
    case 'open':
      return 'rounded bg-primary/10 px-1 py-0.5 text-[10px] font-medium text-primary';
    case 'closed':
      return 'rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground';
  }
};

const renderPreflightSeverityIcon = (severity: 'error' | 'warning' | 'info'): React.ReactElement => {
  if (severity === 'error') {
    return <AlertCircle className="mt-0.5 size-3 shrink-0 text-destructive" />;
  }
  if (severity === 'warning') {
    return <AlertTriangle className="mt-0.5 size-3 shrink-0 text-amber-500" />;
  }
  return <Info className="mt-0.5 size-3 shrink-0 text-sky-500" />;
};

type OutputJobPollingHandlers = {
  onCompleted: (uid: string) => void;
  onFailed: (message: string) => void;
  onCancelled: () => void;
  onProgress: (progress: number | undefined) => void;
  fallbackError: string;
};

/**
 * Poll a queued/running DTP output job until terminal state or unmount.
 */
const useOutputJobPolling = (
  adapter: BookHostAdapter | null,
  jobUid: string | null,
  handlers: OutputJobPollingHandlers,
): void => {
  const handlersRef = React.useRef(handlers);
  handlersRef.current = handlers;
  React.useEffect(() => {
    if (jobUid === null || adapter?.getOutputJob === undefined) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async (): Promise<void> => {
      try {
        const job = await adapter.getOutputJob?.(jobUid);
        if (cancelled) return;
        if (job === undefined) {
          handlersRef.current.onFailed('출력 작업 상태를 조회할 수 없습니다.');
          return;
        }
        if (job.status === 'COMPLETED') {
          handlersRef.current.onCompleted(jobUid);
          return;
        }
        if (job.status === 'FAILED') {
          handlersRef.current.onFailed(job.errorMessage ?? handlersRef.current.fallbackError);
          return;
        }
        if (job.status === 'CANCELLED') {
          handlersRef.current.onCancelled();
          return;
        }
        handlersRef.current.onProgress(job.progress);
      } catch (err) {
        if (!cancelled) {
          handlersRef.current.onFailed(
            err instanceof Error ? err.message : '출력 상태 조회에 실패했습니다.',
          );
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
  }, [jobUid, adapter]);
};

type OutputKind = 'export' | 'print' | 'package';

const OUTPUT_ERROR_MESSAGES: Readonly<Record<OutputKind, string>> = {
  export: 'PDF 내보내기에 실패했습니다.',
  print: '인쇄에 실패했습니다.',
  package: '패키지 내보내기에 실패했습니다.',
};

type PendingOutput = {
  kind: OutputKind;
  documentUids: string[] | undefined;
  lines: readonly BookSyncDriftLine[];
  canSync: boolean;
};

export type BookPaneProps = PanelSlotProps;

/**
 * 사이드바 북 패널 — 문서 목록·스타일 소스·페이지/챕터 배지·순서 변경·추가/제거·액션.
 */
export const BookPane: React.FC<BookPaneProps> = () => {
  const ctx = useBookContext();
  const ctxRef = React.useRef(ctx);
  ctxRef.current = ctx;
  const adapter = ctx?.adapter ?? null;
  const book = ctx?.book ?? null;
  const saveBook = ctx?.saveBook;
  const activeDocumentId = ctx?.activeDocumentId ?? null;
  const liveActiveDocumentData =
    activeDocumentId !== null && ctx?.getActiveDocumentData !== undefined
      ? ctx.getActiveDocumentData()
      : undefined;
  // 지오메트리·본문 등 동기화와 무관한 편집에서는 재계산하지 않도록, 활성 문서의
  // 동기화 관련 필드 서명을 반응 트리거로 사용한다(커밋마다 구조 복제 호출 방지).
  const liveSyncSignature = React.useMemo(
    () =>
      liveActiveDocumentData === undefined
        ? undefined
        : resolveBookSyncSignature(liveActiveDocumentData),
    [liveActiveDocumentData],
  );
  const [numberingOpen, setNumberingOpen] = React.useState(false);
  const [syncOpen, setSyncOpen] = React.useState(false);
  const [docNumberingId, setDocNumberingId] = React.useState<string | null>(null);
  const [preflightReport, setPreflightReport] = React.useState<BookPreflightReport | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [exportJobUid, setExportJobUid] = React.useState<string | null>(null);
  const [packageJobUid, setPackageJobUid] = React.useState<string | null>(null);
  const [packageDownloadUrl, setPackageDownloadUrl] = React.useState<string | null>(null);
  const [selectedDocumentIds, setSelectedDocumentIds] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [draggedDocumentId, setDraggedDocumentId] = React.useState<string | null>(null);
  const [dragOverDocumentId, setDragOverDocumentId] = React.useState<string | null>(null);
  const [syncDrift, setSyncDrift] = React.useState<BookSyncDriftResult | null>(null);
  const [pendingOutput, setPendingOutput] = React.useState<PendingOutput | null>(null);
  const syncDriftSeqRef = React.useRef(0);
  const loadedDocsRef = React.useRef<{
    book: BookData;
    activeDocumentId: string | null;
    docsById: Map<string, DocumentData>;
  } | null>(null);

  const refreshSyncDrift = React.useCallback(async (): Promise<void> => {
    const seq = ++syncDriftSeqRef.current;
    if (book === null || adapter === null) {
      setSyncDrift(null);
      return;
    }
    try {
      // 배지는 활성 문서만 라이브 데이터 기준으로 계산한다(InDesign 원형: 열린 문서는
      // 동기화돼도 저장 전이므로 편집기 상태가 진실). 다이얼로그 동기화가 활성 문서에
      // 라이브로 반영된 뒤 서버본 기준 배지가 되살아나는 문제(F1)를 막는다.
      // 출력 가드(requestOutput)는 여전히 저장본 기준이다(C-7-2).
      const liveCtx = ctxRef.current;
      const { docsById } = await loadBookDocsMap(
        book,
        {
          adapter,
          activeDocumentId: liveCtx?.activeDocumentId ?? null,
          ...(liveCtx?.getActiveDocumentData !== undefined && {
            getActiveDocumentData: liveCtx.getActiveDocumentData,
          }),
        },
        { preferActiveLive: true },
      );
      if (seq !== syncDriftSeqRef.current) return;
      loadedDocsRef.current = {
        book,
        activeDocumentId: liveCtx?.activeDocumentId ?? null,
        docsById,
      };
      setSyncDrift(
        detectBookSyncDrift(book, docsById, resolveEffectiveBookSyncOptions(book.syncOptions)),
      );
    } catch {
      if (seq !== syncDriftSeqRef.current) return;
      setSyncDrift(null);
    }
  }, [book, adapter, activeDocumentId]);

  React.useEffect(() => {
    void refreshSyncDrift();
  }, [refreshSyncDrift]);

  // 활성 문서의 라이브 편집에 배지가 즉시 반응하도록, 마지막 전체 로드 맵에서
  // 활성 문서 엔트리만 현재 라이브 데이터로 교체해 재계산한다(저장본 재로드 없음).
  // 트리거는 동기화 관련 필드 서명(`liveSyncSignature`) — 지오메트리 전용 편집은 무시.
  React.useEffect(() => {
    const loaded = loadedDocsRef.current;
    if (
      loaded === null ||
      loaded.book !== book ||
      loaded.activeDocumentId !== activeDocumentId ||
      activeDocumentId === null ||
      liveActiveDocumentData === undefined
    ) {
      return;
    }
    const docsById = new Map(loaded.docsById);
    docsById.set(activeDocumentId, liveActiveDocumentData);
    setSyncDrift(
      detectBookSyncDrift(book, docsById, resolveEffectiveBookSyncOptions(book.syncOptions)),
    );
  }, [book, activeDocumentId, liveSyncSignature]);

  const toggleDocumentSelection = (documentId: string, selected: boolean): void => {
    setSelectedDocumentIds((prev) => {
      const next = new Set(prev);
      if (selected) next.add(documentId);
      else next.delete(documentId);
      return next;
    });
  };

  useOutputJobPolling(adapter, exportJobUid, {
    onCompleted: () => {
      setStatusMessage('PDF 출력 완료');
      setExportJobUid(null);
    },
    onFailed: (message) => {
      setErrorMessage(message);
      setExportJobUid(null);
    },
    onCancelled: () => {
      setStatusMessage('PDF 출력 작업이 취소되었습니다.');
      setExportJobUid(null);
    },
    onProgress: (progress) => {
      const progressLabel = progress !== undefined ? ` (${progress}%)` : '';
      setStatusMessage(`PDF 출력 진행 중${progressLabel}`);
    },
    fallbackError: 'PDF 출력에 실패했습니다.',
  });

  useOutputJobPolling(adapter, packageJobUid, {
    onCompleted: (uid) => {
      setStatusMessage('패키지 생성 완료');
      setPackageDownloadUrl(adapter?.getOutputDownloadUrl?.(uid) ?? null);
      setPackageJobUid(null);
    },
    onFailed: (message) => {
      setErrorMessage(message);
      setPackageJobUid(null);
    },
    onCancelled: () => {
      setStatusMessage('패키지 작업이 취소되었습니다.');
      setPackageJobUid(null);
    },
    onProgress: () => {
      setStatusMessage('패키지 생성 중');
    },
    fallbackError: '패키지 생성에 실패했습니다.',
  });

  const [localRefreshRevision, setLocalRefreshRevision] = React.useState(0);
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
      <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
        <BookOpen className="size-6 opacity-40" />
        <span>열린 북이 없습니다.</span>
      </div>
    );
  }

  const documentStatus = ctx.documentStatus ?? adapter.documentStatus;
  const firstMissingIndex = book.documents.findIndex(
    (entry) => missingDocumentIds?.has(entry.id) === true,
  );
  const titleById = new Map(book.documents.map((entry) => [entry.id, entry.title]));
  const syncSummary =
    syncDrift !== null ? summarizeBookSyncDrift(syncDrift, titleById) : null;
  const driftLineByDocumentId = new Map(
    (syncSummary?.lines ?? []).map((line) => [line.documentId, line]),
  );
  const styleSourceId = resolveBookStyleSourceId(book);
  const selectedUidsInBookOrder = book.documents
    .filter((entry) => selectedDocumentIds.has(entry.id))
    .map((entry) => entry.id);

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
      () => saveBook(setBookStyleSource(book, documentId)),
      '스타일 소스를 변경하지 못했습니다.',
    );
  };

  const handleMove = async (index: number, delta: -1 | 1): Promise<void> => {
    const target = index + delta;
    if (target < 0 || target >= book.documents.length) return;
    const currentId = book.documents[index]?.id;
    if (currentId === undefined) return;
    await runAction(
      () => saveBook(moveBookDocument(book, currentId, target)),
      '문서 순서를 변경하지 못했습니다.',
    );
  };

  const handleDragStart = (event: React.DragEvent<HTMLElement>, documentId: string): void => {
    if (busy) {
      event.preventDefault();
      return;
    }
    setDraggedDocumentId(documentId);
    setDragOverDocumentId(null);
    setErrorMessage(null);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(BOOK_DOCUMENT_DRAG_MIME, documentId);
      event.dataTransfer.setData('text/plain', documentId);
    }
  };

  const readDraggedDocumentId = (event: React.DragEvent<HTMLElement>): string | null => {
    if (draggedDocumentId !== null) return draggedDocumentId;
    if (!event.dataTransfer) return null;
    const payload = event.dataTransfer.getData(BOOK_DOCUMENT_DRAG_MIME);
    return payload.length > 0 ? payload : null;
  };

  const handleDragOver = (event: React.DragEvent<HTMLElement>, documentId: string): void => {
    if (busy) return;
    const sourceId = readDraggedDocumentId(event);
    if (sourceId === null || sourceId === documentId) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (dragOverDocumentId !== documentId) setDragOverDocumentId(documentId);
  };

  const handleDrop = async (
    event: React.DragEvent<HTMLElement>,
    targetIndex: number,
  ): Promise<void> => {
    event.preventDefault();
    const sourceId = readDraggedDocumentId(event);
    const targetEntry = book.documents[targetIndex];
    setDraggedDocumentId(null);
    setDragOverDocumentId(null);
    if (busy || sourceId === null || targetEntry === undefined || sourceId === targetEntry.id) {
      return;
    }
    await runAction(
      () => saveBook(moveBookDocument(book, sourceId, targetIndex)),
      '문서 순서를 변경하지 못했습니다.',
    );
  };

  const handleDragEnd = (): void => {
    setDraggedDocumentId(null);
    setDragOverDocumentId(null);
  };

  const handleRemove = async (documentId: string): Promise<void> => {
    await runAction(async () => {
      await saveBook(removeBookDocument(book, documentId));
      setSelectedDocumentIds((prev) => {
        if (!prev.has(documentId)) return prev;
        const next = new Set(prev);
        next.delete(documentId);
        return next;
      });
    }, '문서를 제거하지 못했습니다.');
  };

  const handleAdd = async (): Promise<void> => {
    await runAction(async () => {
      const picked: BookDocumentEntry[] | null = (await adapter.pickDocumentsToAdd?.()) ?? null;
      if (picked === null || picked.length === 0) return;
      const existing = new Set(book.documents.map((doc) => doc.id));
      const added = picked.filter((entry) => !existing.has(entry.id));
      if (added.length === 0) return;
      let next = book;
      for (const entry of added) next = addBookDocument(next, entry);
      await saveBook(next);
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
        { persistActiveDocument: true },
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
      await refreshSyncDrift();
    }, '북 전체 갱신에 실패했습니다.');
  };

  const handleRefreshNumbers = async (scope: RefreshBookNumberingScope): Promise<void> => {
    await runAction(async () => {
      const result = await refreshBookNumbering(
        book,
        {
          adapter,
          activeDocumentId,
          ...(ctx.getActiveDocumentData !== undefined && {
            getActiveDocumentData: ctx.getActiveDocumentData,
          }),
          saveBook,
          notifyChanged: ctx.notifyChanged,
          notifyNumberingChanged: ctx.notifyNumberingChanged,
          ...(ctx.getActiveNamedListStates !== undefined && {
            getActiveNamedListStates: ctx.getActiveNamedListStates,
          }),
          ...(ctx.getActiveNoteSeeds !== undefined && {
            getActiveNoteSeeds: ctx.getActiveNoteSeeds,
          }),
        },
        scope,
      );
      if (!hasSharedCounts) setLocalRefreshRevision((r) => r + 1);
      const scopeLabel =
        scope === 'all'
          ? '전체 번호'
          : scope === 'page-section'
            ? '페이지·섹션 번호'
            : '챕터·문단 번호';
      setStatusMessage(
        result.updatedDocumentIds.length > 0
          ? `${scopeLabel} 갱신 (${result.updatedDocumentIds.length}개 문서)`
          : `${scopeLabel} 갱신 완료`,
      );
      if (result.missingDocumentIds.length > 0) {
        setErrorMessage(`누락 문서 ${result.missingDocumentIds.length}건 제외`);
      }
    }, '번호 갱신에 실패했습니다.');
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
      await refreshSyncDrift();
    }, '프리플라이트 실행에 실패했습니다.');
  };

  const performOutput = async (
    kind: OutputKind,
    documentUids?: string[],
  ): Promise<void> => {
    if (kind === 'export') {
      if (adapter.exportBookPdf === undefined) return;
      const result =
        documentUids !== undefined
          ? await adapter.exportBookPdf?.(book, documentUids)
          : await adapter.exportBookPdf?.(book);
      if (result !== undefined && result.jobUid !== undefined) {
        setStatusMessage(`PDF 출력 작업 등록됨 (${result.jobUid})`);
        if (adapter.getOutputJob !== undefined) {
          setExportJobUid(result.jobUid);
        }
      } else {
        setStatusMessage('PDF 출력 작업을 등록했습니다');
      }
      return;
    }
    if (kind === 'print') {
      if (adapter.printBook === undefined) return;
      const targetUids = documentUids ?? selectedUidsInBookOrder;
      if (targetUids.length > 0) {
        await adapter.printBook?.(book, targetUids);
      } else {
        await adapter.printBook?.(book);
      }
      setStatusMessage('인쇄 대화상자를 열었습니다');
      return;
    }
    if (adapter.packageBook === undefined) return;
    setPackageDownloadUrl(null);
    const targetUids = documentUids ?? selectedUidsInBookOrder;
    const result =
      targetUids.length > 0
        ? await adapter.packageBook?.(book, targetUids)
        : await adapter.packageBook?.(book);
    if (result !== undefined && result.jobUid !== undefined) {
      setStatusMessage(`패키지 작업 등록됨 (${result.jobUid})`);
      if (adapter.getOutputJob !== undefined) {
        setPackageJobUid(result.jobUid);
      } else if (adapter.getOutputDownloadUrl !== undefined) {
        setPackageDownloadUrl(adapter.getOutputDownloadUrl(result.jobUid));
      }
    }
  };

  const executeOutput = async (
    kind: OutputKind,
    documentUids?: string[],
  ): Promise<void> => {
    await runAction(() => performOutput(kind, documentUids), OUTPUT_ERROR_MESSAGES[kind]);
  };

  const requestOutput = async (
    kind: OutputKind,
    documentUids?: string[],
  ): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const { docsById } = await loadBookDocsMap(book, ctx, { preferActiveLive: false });
      const drift = detectBookSyncDrift(
        book,
        docsById,
        resolveEffectiveBookSyncOptions(book.syncOptions),
      );
      const allLines = summarizeBookSyncDrift(drift, titleById).lines;
      const lines =
        documentUids === undefined
          ? allLines
          : allLines.filter((line) => documentUids.includes(line.documentId));
      if (lines.length === 0) {
        await performOutput(kind, documentUids);
        return;
      }
      setPendingOutput({
        kind,
        documentUids,
        lines,
        canSync: adapter.canEditDocuments !== false,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : OUTPUT_ERROR_MESSAGES[kind]);
    } finally {
      setBusy(false);
    }
  };

  const visibleIssues = preflightReport?.issues.slice(0, MAX_VISIBLE_PREFLIGHT_ISSUES) ?? [];
  const hiddenIssueCount =
    preflightReport !== null
      ? Math.max(0, preflightReport.issues.length - MAX_VISIBLE_PREFLIGHT_ISSUES)
      : 0;

  const handleProceedPendingOutput = (): void => {
    if (pendingOutput === null) return;
    const { kind, documentUids } = pendingOutput;
    setPendingOutput(null);
    void executeOutput(kind, documentUids);
  };

  const handleSyncAndProceedPendingOutput = (): void => {
    if (pendingOutput === null) return;
    const pending = pendingOutput;
    void runAction(async () => {
      const { docsById, missingIds } = await loadBookDocsMap(book, ctx, {
        preferActiveLive: false,
      });
      if (styleSourceId === null || !docsById.has(styleSourceId)) {
        throw new Error('스타일 소스 문서를 불러올 수 없어 동기화할 수 없습니다.');
      }
      const targetIds = pending.lines.map((line) => line.documentId);
      const missingTargets = targetIds.filter((id) => missingIds.includes(id));
      if (missingTargets.length > 0) {
        const labels = missingTargets.map((id) => titleById.get(id) ?? id).join(', ');
        throw new Error(`동기화 대상 문서를 불러올 수 없습니다: ${labels}`);
      }
      const result = synchronizeBook(
        book,
        docsById,
        resolveEffectiveBookSyncOptions(book.syncOptions),
        targetIds,
      );
      const { failedIds } = await saveBookChangedDocs(
        result.changedDocumentIds,
        result.documents,
        ctx,
        { persistActiveDocument: true },
      );
      if (failedIds.length > 0) {
        const labels = failedIds.map((id) => titleById.get(id) ?? id).join(', ');
        throw new Error(
          `동기화 저장에 실패한 문서가 있습니다: ${labels}`,
        );
      }
      ctx.notifyChanged();
      await refreshSyncDrift();
      setPendingOutput(null);
      await performOutput(pending.kind, pending.documentUids);
    }, '동기화 후 출력에 실패했습니다.');
  };

  const totalPdfPages = numbering?.totalPdfPages ?? 0;
  const hasSelection = selectedUidsInBookOrder.length > 0;
  const hasStatusStrip =
    statusMessage !== null || errorMessage !== null || packageDownloadUrl !== null;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden text-xs select-none">
      {/* 상단 헤더: 북 제목·문서 요약 & 문서 추가 */}
      <div className="flex flex-col gap-2 border-b px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <BookOpen className="size-4 shrink-0 text-primary" />
            <span className="truncate font-medium text-foreground" title={book.name}>
              {book.name}
            </span>
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
              {book.documents.length}문서{totalPdfPages > 0 ? ` · ${totalPdfPages}p` : ''}
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="default"
            className="h-6 shrink-0 gap-1 px-2 text-[11px]"
            disabled={busy}
            onClick={() => void handleAdd()}
          >
            <Plus className="size-3" />
            문서 추가
          </Button>
        </div>

        {/* 요약 정보 바: 책등 폭 · 스타일 동기화 상태 */}
        {(spineWidthMm !== null || (syncSummary !== null && syncSummary.driftedCount > 0)) && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-md border bg-muted/40 px-2.5 py-1.5">
            {spineWidthMm !== null ? (
              <span
                className="text-[11px] tabular-nums text-muted-foreground"
                data-book-spine-width
              >
                권장 책등 폭 {spineWidthMm.toFixed(2)}mm
              </span>
            ) : (
              <span />
            )}
            {syncSummary !== null && syncSummary.driftedCount > 0 && (
              <span
                data-book-sync-drift
                className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                title={syncSummary.lines
                  .map((line) => `${line.documentTitle}: ${formatBookSyncDriftItems(line.items)}`)
                  .join('\n')}
              >
                동기화 필요 {syncSummary.driftedCount}문서
              </span>
            )}
          </div>
        )}
      </div>

      {/* 동기화 · 번호 · 검수 도구 모음 */}
      <div className="flex flex-wrap items-center gap-1 border-b bg-muted/20 px-3 py-1.5">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 gap-1 px-2 text-[11px]"
          disabled={busy}
          onClick={() => setSyncOpen(true)}
        >
          <BookMarked className="size-3" />
          스타일 동기화
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 gap-1 px-2 text-[11px]"
          disabled={busy}
          onClick={() => setNumberingOpen(true)}
        >
          <Hash className="size-3" />
          번호 매기기
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={busy}
            render={(props) => (
              <Button
                {...props}
                type="button"
                size="sm"
                variant="outline"
                className="h-6 gap-1 px-2 text-[11px]"
                disabled={busy}
              >
                번호 갱신
                <ChevronDown className="size-3 opacity-70" />
              </Button>
            )}
          />
          <DropdownMenuContent align="start">
            <DropdownMenuItem onClick={() => void handleRefreshNumbers('all')}>
              전체 번호 갱신
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void handleRefreshNumbers('page-section')}>
              페이지·섹션 번호 갱신
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void handleRefreshNumbers('chapter-paragraph')}>
              챕터·문단 번호 갱신
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 gap-1 px-2 text-[11px]"
          disabled={busy}
          onClick={() => void handleRefreshAll()}
        >
          <RefreshCw className="size-3" />
          북 전체 갱신
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 gap-1 px-2 text-[11px]"
          disabled={busy}
          onClick={() => void handleRunPreflight()}
        >
          <ShieldCheck className="size-3" />
          프리플라이트
        </Button>
        {adapter.saveDocumentAsTemplate !== undefined && styleSourceId !== null && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            disabled={busy}
            title="스타일 소스 문서를 문서 템플릿으로 저장"
            aria-label="스타일 소스 문서를 문서 템플릿으로 저장"
            onClick={() =>
              void runAction(
                () => Promise.resolve(adapter.saveDocumentAsTemplate?.(styleSourceId)),
                '템플릿으로 저장하지 못했습니다.',
              )
            }
          >
            템플릿으로 저장
          </Button>
        )}
      </div>

      {/* 문서 목록 본문 — 프레임 트리 패널과 동일한 플랫 그리드 행 스타일 */}
      <div className="flex min-h-0 flex-1 flex-col p-2">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border bg-background">
          <div
            role="presentation"
            className="grid h-6 shrink-0 items-stretch divide-x divide-border border-b border-b-border bg-muted text-[10px] font-medium text-muted-foreground"
            style={{ gridTemplateColumns: BOOK_LIST_GRID_TEMPLATE }}
          >
            <span aria-hidden />
            <span aria-hidden />
            <span className="flex items-center justify-center">소스</span>
            <span className="flex items-center px-1.5">문서</span>
            <span className="flex items-center justify-end px-2">페이지</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {book.documents.length === 0 ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">등록된 문서가 없습니다.</p>
            ) : (
              <ul>
                {book.documents.map((entry, index) => {
                  const result = numbering?.documents.find((d) => d.documentId === entry.id);
                  const isMissing = missingDocumentIds?.has(entry.id) === true;
                  const status = resolveBookDocumentStatus({
                    entryId: entry.id,
                    activeDocumentId,
                    loadState: isMissing ? 'missing' : 'loaded',
                    info: documentStatus?.get(entry.id),
                  });
                  const statusInfo = documentStatus?.get(entry.id);
                  const labels = result?.formattedPageNumbers ?? [];
                  const firstLabel = labels[0];
                  const lastLabel = labels[labels.length - 1];
                  const cached = entry.cachedPageRange;
                  const isAtOrAfterMissing = firstMissingIndex !== -1 && index >= firstMissingIndex;
                  const pageRange = isAtOrAfterMissing
                    ? '?'
                    : labels.length > 0
                      ? (firstLabel === lastLabel
                        ? String(firstLabel)
                        : `${String(firstLabel)}–${String(lastLabel)}`)
                      : cached !== undefined
                        ? (cached.startPageLabel === cached.endPageLabel
                          ? cached.startPageLabel
                          : `${cached.startPageLabel}–${cached.endPageLabel}`)
                        : '—';
                  const chapterNumber = result?.chapterNumber ?? null;
                  const isSource = styleSourceId === entry.id;
                  const isSelected = selectedDocumentIds.has(entry.id);
                  const isDropTarget = dragOverDocumentId === entry.id;
                  const isDragging = draggedDocumentId === entry.id;
                  return (
                    <li
                      key={entry.id}
                      data-book-document-id={entry.id}
                      data-book-drop-target={isDropTarget ? 'true' : undefined}
                      onDragOver={(event) => handleDragOver(event, entry.id)}
                      onDrop={(event) => void handleDrop(event, index)}
                      className={cn(
                        'group relative grid h-7 cursor-default items-stretch divide-x divide-border border-b border-b-border text-xs outline-none transition-colors',
                        isDropTarget
                          ? 'bg-primary/10 ring-1 ring-inset ring-primary'
                          : isSelected
                            ? 'bg-primary/15 text-foreground'
                            : 'even:bg-muted/40 hover:bg-accent',
                        isDragging && 'opacity-50',
                      )}
                      style={{ gridTemplateColumns: BOOK_LIST_GRID_TEMPLATE }}
                    >
                      <span
                        draggable={!busy}
                        data-book-drag-handle={entry.id}
                        aria-label={`드래그하여 순서 변경 ${entry.title}`}
                        title="드래그하여 순서 변경"
                        onDragStart={(event) => handleDragStart(event, entry.id)}
                        onDragEnd={handleDragEnd}
                        className="flex cursor-grab items-center justify-center text-muted-foreground/50 hover:text-foreground select-none"
                      >
                        <GripVertical className="size-3" />
                      </span>
                      <span className="flex items-center justify-center">
                        <Checkbox
                          aria-label={`문서 선택 ${entry.title}`}
                          checked={isSelected}
                          onCheckedChange={(value) => toggleDocumentSelection(entry.id, value === true)}
                        />
                      </span>
                      <span className="flex items-center justify-center">
                        <Button
                          type="button"
                          size="icon"
                          variant={isSource ? 'default' : 'ghost'}
                          className={cn(
                            'size-5 rounded-xs',
                            !isSource && 'text-muted-foreground/50 hover:text-foreground',
                          )}
                          title={isSource ? '현재 스타일 소스 문서' : '스타일 소스로 지정'}
                          aria-label={`스타일 소스 ${entry.title}`}
                          aria-pressed={isSource}
                          onClick={() => void handleSetStyleSource(entry.id)}
                        >
                          <KeyRound className="size-3" />
                        </Button>
                      </span>
                      <span className="flex min-w-0 items-center gap-1 overflow-hidden px-1.5">
                        <button
                          type="button"
                          className={cn(
                            'min-w-0 flex-1 truncate text-left text-xs outline-none focus-visible:underline',
                            status === 'open' ? 'font-semibold text-foreground' : 'text-foreground/90',
                            status === 'missing' && 'text-destructive',
                          )}
                          title={`${entry.title} (더블클릭하여 열기)`}
                          onDoubleClick={() => void adapter.openDocument(entry.id)}
                        >
                          {entry.title}
                        </button>
                        {syncDrift?.driftedDocumentIds.includes(entry.id) === true && (
                          <span
                            data-book-doc-sync-drift
                            className="shrink-0 rounded-xs bg-amber-500/15 px-1 py-0.5 text-[10px] leading-none font-medium text-amber-700 dark:text-amber-300"
                            title={
                              driftLineByDocumentId.get(entry.id) !== undefined
                                ? formatBookSyncDriftItems(
                                  driftLineByDocumentId.get(entry.id)?.items ?? [],
                                )
                                : '스타일 소스와 동기화되지 않았습니다'
                            }
                          >
                            동기화
                          </span>
                        )}
                        {/* InDesign 원형(§3.5): 닫힘 문서는 배지 없음(무아이콘). */}
                        {status !== 'closed' && (
                          <span
                            data-book-doc-status={status}
                            title={statusTooltip(status, statusInfo?.lockUserName ?? null)}
                            aria-label={STATUS_LABELS[status]}
                            className={cn('shrink-0 rounded-xs leading-none', statusClassName(status))}
                          >
                            {STATUS_LABELS[status]}
                          </span>
                        )}
                        {result?.trailingBlankPages === 1 && (
                          <span
                            className="shrink-0 text-[10px] leading-none text-muted-foreground"
                            title="자동 빈 페이지 삽입"
                            aria-label="빈 페이지"
                          >
                            ∅
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center justify-end gap-1 px-2 tabular-nums">
                        {chapterNumber !== null && (
                          <span
                            className="text-[10px] leading-none text-muted-foreground"
                            data-book-chapter
                          >
                            Ch.{chapterNumber}
                          </span>
                        )}
                        <span
                          className="text-[11px] leading-none font-medium"
                          data-book-page-range
                        >
                          {pageRange}
                        </span>
                      </span>

                      {/* 호버/포커스 시 나타나는 행 작업 오버레이 */}
                      <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center gap-0.5 border-l border-border bg-background/95 px-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-5 rounded-xs"
                          title="위로 이동"
                          aria-label={`위로 이동 ${entry.title}`}
                          disabled={busy || index === 0}
                          onClick={() => void handleMove(index, -1)}
                        >
                          <ArrowUp className="size-3" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-5 rounded-xs"
                          title="아래로 이동"
                          aria-label={`아래로 이동 ${entry.title}`}
                          disabled={busy || index === book.documents.length - 1}
                          onClick={() => void handleMove(index, 1)}
                        >
                          <ArrowDown className="size-3" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-5 rounded-xs"
                          title="문서 번호 매기기"
                          aria-label={`문서 번호 매기기 ${entry.title}`}
                          disabled={busy}
                          onClick={() => setDocNumberingId(entry.id)}
                        >
                          <Hash className="size-3" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-5 rounded-xs text-muted-foreground hover:text-destructive"
                          title="북에서 제거"
                          aria-label={`문서 제거 ${entry.title}`}
                          disabled={busy}
                          onClick={() => void handleRemove(entry.id)}
                        >
                          <Trash2 className="size-3" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* 북 프리플라이트 결과 카드 */}
        {preflightReport !== null && (
          <div
            className="mt-2 shrink-0 overflow-hidden border border-border bg-background"
            data-book-preflight-report
          >
            <div className="flex items-center justify-between border-b border-b-border bg-muted px-2 py-1 text-[10px] font-medium">
              <span className="flex items-center gap-1">
                <ShieldCheck className="size-3 text-primary" />
                프리플라이트 결과
              </span>
              <span className="tabular-nums text-muted-foreground">
                오류 {preflightReport.counts.error} · 경고 {preflightReport.counts.warning} · 정보 {preflightReport.counts.info}
              </span>
            </div>
            {visibleIssues.length > 0 && (
              <ul className="max-h-36 overflow-y-auto divide-y divide-border">
                {visibleIssues.map((issue) => (
                  <li key={issue.id}>
                    <button
                      type="button"
                      className="flex w-full items-start gap-1.5 px-2 py-1 text-left text-[11px] hover:bg-accent"
                      onClick={() => {
                        const docId =
                          typeof issue.details?.documentId === 'string'
                            ? issue.details.documentId
                            : null;
                        if (docId !== null) void adapter.openDocument(docId);
                      }}
                    >
                      {renderPreflightSeverityIcon(issue.severity)}
                      <span className="min-w-0 flex-1">
                        [{issue.severity}] {issue.title}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {hiddenIssueCount > 0 && (
              <div className="border-t border-t-border px-2 py-1 text-[10px] text-muted-foreground">
                외 {hiddenIssueCount}건
              </div>
            )}
          </div>
        )}
      </div>

      {/* 하단 출력 액션 바 & 상태 메시지 */}
      <div className="flex flex-col gap-1.5 border-t bg-muted/20 px-3 py-2">
        {hasStatusStrip && (
          <div className="flex flex-col gap-1 text-[11px]">
            {errorMessage !== null && (
              <div
                role="alert"
                className="rounded border border-destructive/30 bg-destructive/10 px-2 py-1 text-destructive"
              >
                {errorMessage}
              </div>
            )}
            {statusMessage !== null && (
              <div className="text-muted-foreground">{statusMessage}</div>
            )}
            {packageDownloadUrl !== null && (
              <a
                href={packageDownloadUrl}
                download
                className="inline-flex w-fit items-center gap-1 font-medium text-primary underline underline-offset-2"
              >
                <FileDown className="size-3" />
                패키지 다운로드
              </a>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 gap-1 px-2 text-[11px]"
            disabled={busy || adapter.exportBookPdf === undefined}
            onClick={() => void requestOutput('export')}
          >
            <FileDown className="size-3" />
            PDF 내보내기
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 gap-1 px-2 text-[11px]"
            disabled={busy || adapter.exportBookPdf === undefined || !hasSelection}
            onClick={() => void requestOutput('export', selectedUidsInBookOrder)}
          >
            <FileDown className="size-3" />
            선택 문서 PDF 내보내기
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 gap-1 px-2 text-[11px]"
            disabled={busy || adapter.printBook === undefined}
            onClick={() =>
              void requestOutput(
                'print',
                hasSelection ? selectedUidsInBookOrder : undefined,
              )
            }
          >
            <Printer className="size-3" />
            인쇄
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 gap-1 px-2 text-[11px]"
            disabled={busy || adapter.packageBook === undefined}
            onClick={() =>
              void requestOutput(
                'package',
                hasSelection ? selectedUidsInBookOrder : undefined,
              )
            }
          >
            <Package className="size-3" />
            패키지 내보내기
          </Button>
        </div>
      </div>

      <BookNumberingDialog open={numberingOpen} onOpenChange={setNumberingOpen} />
      <BookSyncDialog
        open={syncOpen}
        onOpenChange={(open) => {
          setSyncOpen(open);
          if (!open) void refreshSyncDrift();
        }}
      />
      <BookSyncDriftConfirmDialog
        open={pendingOutput !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingOutput(null);
            // 가드가 저장본 기준으로 계산하는 동안 배지 상태가 오염되지 않도록
            // 닫을 때 라이브 기준 배지를 다시 계산한다(F1).
            void refreshSyncDrift();
          }
        }}
        busy={busy}
        lines={pendingOutput?.lines ?? []}
        canSync={pendingOutput?.canSync ?? false}
        onSyncAndProceed={handleSyncAndProceedPendingOutput}
        onProceed={handleProceedPendingOutput}
      />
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
