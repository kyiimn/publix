import * as React from 'react';
import type {
  BookData,
  BookDocumentEntry,
  DocumentData,
} from 'layout-element/react';
import type { BindingTypeValue } from '@publix/dto';

/**
 * 북 소속 발행단위(Edition)의 인쇄·제본 사양.
 *
 * 책등 폭 계산·중철 4배수 프리플라이트의 입력이다. 호스트가 발행단위 메타에서
 * 주입하며, 로컬 `.pubxbook`처럼 인쇄 사양이 없는 저장소는 `undefined`를 전달한다.
 */
export type BookPrintSpec = {
  /** 제본 방식 (무선 / 중철 / 양장). 미지정 시 null. */
  bindingType: BindingTypeValue | null;
  /** 내지 1장(=2쪽) 두께 mm. 미지정 시 null. */
  paperThicknessMm: number | null;
  /** 양장 표지 보드 두께 mm. 미지정 시 null. */
  boardThicknessMm: number | null;
};

/**
 * 호스트가 주입하는 북 어댑터 계약.
 *
 * `layout-editor`는 백엔드 API를 직접 호출하지 않으며, 북 저장·문서 로딩·
 * 문서 전환·PDF 출력 트리거를 이 어댑터로 역전 주입 받는다.
 */
export type BookHostAdapter = {
  /** 현재 열린 북 데이터 (없으면 null) */
  book: BookData | null;
  /** 현재 편집기에서 열려 있는 문서 ID */
  activeDocumentId: string | null;
  /** 문서 ID로 최신 DocumentData 로드 (열려 있는 문서는 에디터 라이브 상태 우선) */
  loadDocument: (documentId: string) => Promise<DocumentData | null>;
  /** 북 동기화·TOC/색인/상호참조 일괄 갱신 결과 문서 저장 */
  saveDocument: (documentId: string, data: DocumentData) => Promise<void>;
  /** BookData 매니페스트 변경(추가/제거/재정렬/스타일소스/번호옵션) 저장 */
  saveBook: (book: BookData) => Promise<void>;
  /** 북 패널에서 문서 더블클릭 시 해당 문서로 편집기 전환 */
  openDocument: (documentId: string) => Promise<void>;
  /** 새 문서 추가 피커(호스트가 파일/DB 선택 UI 제공) */
  pickDocumentsToAdd?: () => Promise<BookDocumentEntry[] | null>;
  /** 북 통합 PDF 내보내기 트리거 */
  exportBookPdf?: (book: BookData) => Promise<{ jobUid?: string } | void>;
  /** (선택) 비동기 출력 작업 상태 조회 — 완료/실패/진행률 폴링용 */
  getOutputJob?: (jobUid: string) => Promise<{
    status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
    progress?: number;
    errorMessage?: string | null;
  } | undefined>;
  /** 현재 열린 문서의 편집 잠금 TTL 연장(heartbeat) */
  heartbeatDocumentLock?: (documentId: string) => Promise<void>;
  /** (선택) 발행단위 인쇄·제본 사양 — 책등 폭 표시·중철 4배수 프리플라이트 입력 */
  printSpec?: BookPrintSpec | null;
};

export type BookContextValue = {
  adapter: BookHostAdapter;
  book: BookData;
  activeDocumentId: string | null;
  /** 북 매니페스트를 저장하고 컨텍스트의 book을 즉시 갱신한다. */
  saveBook: (book: BookData) => Promise<void>;
  /** 북 매니페스트·문서 내용 변경 통지(자동 번호·페이지 수 재계산 트리거) */
  notifyChanged: () => void;
  /** 수동 번호 갱신 통지(자동 갱신 OFF 북의 스냅샷 재로드) */
  notifyNumberingChanged: () => void;
  /** 공유 문서별 실제 페이지 수 (제공 시 BookPane이 재조회하지 않고 재사용) */
  pageCounts?: ReadonlyMap<string, number>;
  /** 공유 누락 문서 ID 집합 */
  missingDocumentIds?: ReadonlySet<string>;
  /** 현재 활성 문서 라이브 데이터 조회 (선택 — 없으면 어댑터 로드본 사용) */
  getActiveDocumentData?: () => DocumentData | undefined;
  /** 활성 문서 편집기 반영 (선택 — 북 전체 갱신 결과 적용) */
  applyActiveDocument?: (doc: DocumentData) => void;
};

const BookContext = React.createContext<BookContextValue | null>(null);

export type BookProviderProps = {
  adapter?: BookHostAdapter | null;
  /** 북 목록·옵션 변경 시(저장·외부 갱신) 통지 — LayoutEditor 재계산 트리거 */
  onBookChange?: () => void;
  /** 수동 번호 갱신 통지 */
  onNumberingChange?: () => void;
  /** 공유 문서별 페이지 수 맵 (중복 로드 방지) */
  pageCounts?: ReadonlyMap<string, number>;
  /** 공유 누락 문서 ID 집합 */
  missingDocumentIds?: ReadonlySet<string>;
  /** 현재 활성 문서 라이브 데이터 조회(북 전체 갱신 시 서버 저장본 대신 사용) */
  getActiveDocumentData?: () => DocumentData | undefined;
  /** 활성 문서 편집기 반영(북 전체 갱신 결과) */
  applyActiveDocument?: (doc: DocumentData) => void;
  children: React.ReactNode;
};

/**
 * 북 컨텍스트 Provider. `adapter`가 없거나 `adapter.book`이 null이면 컨텍스트는 null이다.
 */
export const BookProvider: React.FC<BookProviderProps> = ({
  adapter,
  onBookChange,
  onNumberingChange,
  pageCounts,
  missingDocumentIds,
  getActiveDocumentData,
  applyActiveDocument,
  children,
}) => {
  const [book, setBook] = React.useState<BookData | null>(adapter?.book ?? null);
  const [activeDocumentId, setActiveDocumentId] = React.useState<string | null>(
    adapter?.activeDocumentId ?? null,
  );
  const lastCommittedBookRef = React.useRef<BookData | null>(adapter?.book ?? null);

  React.useEffect(() => {
    const nextBook = adapter?.book ?? null;
    setBook(nextBook);
    lastCommittedBookRef.current = nextBook;
    setActiveDocumentId(adapter?.activeDocumentId ?? null);
  }, [adapter, adapter?.book, adapter?.activeDocumentId]);

  const notifyChanged = React.useCallback((): void => {
    onBookChange?.();
  }, [onBookChange]);

  const notifyNumberingChanged = React.useCallback((): void => {
    onNumberingChange?.();
  }, [onNumberingChange]);

  const saveBook = React.useCallback(
    async (next: BookData): Promise<void> => {
      const rollbackBook = lastCommittedBookRef.current;
      setBook(next);
      try {
        if (adapter !== null && adapter !== undefined) {
          const prevAdapterBook = adapter.book;
          await adapter.saveBook(next);
          const committed =
            adapter.book !== null && adapter.book !== prevAdapterBook ? adapter.book : next;
          lastCommittedBookRef.current = committed;
          setBook(committed);
          setActiveDocumentId(adapter.activeDocumentId);
        } else {
          lastCommittedBookRef.current = next;
        }
        onBookChange?.();
      } catch (error) {
        if (adapter !== null && adapter !== undefined && adapter.book !== null) {
          lastCommittedBookRef.current = adapter.book;
          setBook(adapter.book);
        } else {
          setBook(rollbackBook);
        }
        throw error;
      }
    },
    [adapter, onBookChange],
  );

  const value = React.useMemo<BookContextValue | null>(() => {
    if (adapter === null || adapter === undefined || book === null) return null;
    return {
      adapter,
      book,
      activeDocumentId,
      saveBook,
      notifyChanged,
      notifyNumberingChanged,
      ...(pageCounts !== undefined && { pageCounts }),
      ...(missingDocumentIds !== undefined && { missingDocumentIds }),
      ...(getActiveDocumentData !== undefined && { getActiveDocumentData }),
      ...(applyActiveDocument !== undefined && { applyActiveDocument }),
    };
  }, [
    adapter,
    book,
    activeDocumentId,
    saveBook,
    notifyChanged,
    notifyNumberingChanged,
    pageCounts,
    missingDocumentIds,
    getActiveDocumentData,
    applyActiveDocument,
  ]);

  return <BookContext.Provider value={value}>{children}</BookContext.Provider>;
};

/**
 * 북 컨텍스트를 조회한다. Provider 미공급 또는 열린 북 없음이면 `null`.
 *
 * @returns 북 컨텍스트 또는 null
 */
export const useBookContext = (): BookContextValue | null => React.useContext(BookContext);
