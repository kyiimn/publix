import {
  evaluateCrossReference,
  normalizeBookData,
  resolveBookNumbering,
  type BookCrossRefContext,
  type BookCrossRefDocEntry,
  type BookData,
  type DocumentData,
} from 'layout-element/react';
import { isPlainEqual } from '@publix/core';
import {
  calcSpineWidthMm,
  isSaddleStitchPageCountCompliant,
  type BindingTypeValue,
} from '@publix/dto';
import { runPreflight } from './preflight-runner';
import type {
  PreflightIssue,
  PreflightProfileId,
  PreflightReport,
  RunPreflightOptions,
} from './preflight-types';

export type BookPreflightDocumentReport = {
  documentId: string;
  title: string;
  /** 해당 문서의 `runPreflight` 리포트 (누락 문서면 null). */
  report: PreflightReport | null;
  /** 문서별 이슈(기본 프리플라이트 + 북 전용 규칙). */
  issues: PreflightIssue[];
};

export type BookPreflightReport = {
  bookId: string;
  profileId: PreflightProfileId;
  timestamp: number;
  documents: BookPreflightDocumentReport[];
  issues: PreflightIssue[];
  counts: { error: number; warning: number; info: number; passed: boolean };
};

/**
 * 북 프리플라이트의 인쇄·제본 사양 입력.
 *
 * 책등 폭 계산과 중철 4배수 검사에만 사용된다. 발행단위(Edition)에 인쇄 사양이
 * 없는 저장소는 생략한다.
 */
export type BookPreflightPrintSpec = {
  bindingType: BindingTypeValue | null;
  paperThicknessMm: number | null;
  boardThicknessMm: number | null;
};

const BOOK_ISSUE_CATEGORY = 'document-reference' as const;

const makeBookIssue = (params: {
  id: string;
  ruleId: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  message: string;
  details?: Record<string, string | number | boolean>;
}): PreflightIssue => ({
  id: params.id,
  ruleId: params.ruleId,
  category: BOOK_ISSUE_CATEGORY,
  severity: params.severity,
  title: params.title,
  message: params.message,
  pageId: null,
  pageNumber: null,
  frameId: null,
  selectableFrameId: null,
  ...(params.details !== undefined && { details: params.details }),
});

const SEVERITY_RANK: Record<PreflightIssue['severity'], number> = {
  error: 0,
  warning: 1,
  info: 2,
};

/**
 * 북 전체 문서에 기본 프리플라이트를 순차 실행하고 북 전용 규칙을 추가한다.
 *
 * 북 전용 규칙:
 * - `book-missing-document` (error): 문서를 불러올 수 없음
 * - `book-numbering-conflict` (warning): `start-at` 등으로 인해 동일 포맷 페이지 번호 중복
 * - `book-cross-ref-broken-external` (error): 북에 없는 문서 참조 또는 unresolved 상호참조
 * - `book-style-drift-warning` (info): 스타일 소스와 동명 스타일 속성이 불일치하는 문서
 * - `book-spine-width` (info): 권장 책등 폭(mm) — `@publix/dto` `calcSpineWidthMm` 재사용
 * - `book-saddle-stitch-count` (warning): 중철 제본인데 총 페이지 수가 4의 배수가 아님
 *
 * @param book - 북 매니페스트
 * @param loadDocument - 문서 로더 (문서 ID → DocumentData | null)
 * @param options - 기본 `runPreflight` 옵션
 * @param printSpec - 발행단위 인쇄·제본 사양 (생략 시 책등·중철 규칙 미실행)
 * @returns 문서별 리포트와 집계된 북 프리플라이트 리포트
 * @throws 없음 — 문서 로드 오류는 `null`로 간주한다
 */
/**
 * 인쇄 사양과 총 페이지 수로부터 권장 책등 폭(mm)을 계산한다.
 * `@publix/dto`의 `calcSpineWidthMm`을 재사용하는 단일 래퍼.
 */
export const resolveBookSpineWidthMm = (
  printSpec: BookPreflightPrintSpec | null | undefined,
  totalPdfPages: number,
): number | null => {
  if (printSpec === null || printSpec === undefined) return null;
  if (printSpec.paperThicknessMm === null || totalPdfPages <= 0) return null;
  return calcSpineWidthMm({
    totalPdfPages,
    paperThicknessMm: printSpec.paperThicknessMm,
    bindingType: printSpec.bindingType ?? 'PERFECT',
    ...(printSpec.boardThicknessMm !== null && { boardThicknessMm: printSpec.boardThicknessMm }),
  });
};

export const runBookPreflight = async (
  book: BookData,
  loadDocument: (documentId: string) => Promise<DocumentData | null>,
  options?: RunPreflightOptions,
  printSpec?: BookPreflightPrintSpec,
): Promise<BookPreflightReport> => {
  const normalized = normalizeBookData(book);
  const titleById = new Map(normalized.documents.map((entry) => [entry.id, entry.title]));
  const docsById = new Map<string, DocumentData>();
  const missingIds = new Set<string>();
  for (const entry of normalized.documents) {
    let doc: DocumentData | null = null;
    try {
      doc = await loadDocument(entry.id);
    } catch {
      doc = null;
    }
    if (doc === null) missingIds.add(entry.id);
    else docsById.set(entry.id, doc);
  }

  const numbering = resolveBookNumbering(normalized, docsById);
  const bookIssues: PreflightIssue[] = [];

  for (const entry of normalized.documents) {
    if (!missingIds.has(entry.id)) continue;
    bookIssues.push(
      makeBookIssue({
        id: `book-missing:${entry.id}`,
        ruleId: 'book-missing-document',
        severity: 'error',
        title: '문서를 불러올 수 없습니다',
        message: `문서 "${entry.title}"를 불러올 수 없습니다.`,
        details: { documentId: entry.id },
      }),
    );
  }

  const labelOwners = new Map<string, Set<string>>();
  normalized.documents.forEach((entry, idx) => {
    const result = numbering.documents[idx];
    if (result === undefined) return;
    const formatKey = `${entry.numbering?.pageNumberFormat ?? 'decimal'}|${entry.numbering?.pageNumberPrefix ?? ''}`;
    for (const label of result.formattedPageNumbers) {
      const key = `${formatKey}::${label}`;
      let owners = labelOwners.get(key);
      if (owners === undefined) {
        owners = new Set<string>();
        labelOwners.set(key, owners);
      }
      owners.add(entry.id);
    }
  });
  for (const [key, ownerSet] of labelOwners) {
    if (ownerSet.size < 2) continue;
    const owners = [...ownerSet];
    const label = key.split('::').slice(1).join('::');
    const firstOwner = owners[0] ?? '';
    bookIssues.push(
      makeBookIssue({
        id: `book-numbering:${key}`,
        ruleId: 'book-numbering-conflict',
        severity: 'warning',
        title: '페이지 번호 중복',
        message: `동일 서식 페이지 번호 "${label}"가 여러 문서에 중복됩니다.`,
        details: { documentId: firstOwner, label, documentIds: owners.join(',') },
      }),
    );
  }

  const entries = new Map<string, BookCrossRefDocEntry>();
  normalized.documents.forEach((entry, idx) => {
    const doc = docsById.get(entry.id);
    const result = numbering.documents[idx];
    if (doc === undefined || result === undefined) return;
    entries.set(entry.id, {
      documentId: entry.id,
      documentIndex: idx,
      doc,
      formattedPageNumbers: result.formattedPageNumbers,
      effectivePageNumbers: result.effectivePageNumbers,
      effectiveSections: result.effectiveSections,
      formattedChapterNumber: result.formattedChapterNumber,
    });
  });
  for (const [docId, doc] of docsById) {
    const crossReferences = doc.crossReferences ?? [];
    const docTitle = titleById.get(docId) ?? docId;
    for (const xref of crossReferences) {
      if (xref.targetDocumentId === undefined) continue;
      const targetExists = entries.has(xref.targetDocumentId);
      let broken = !targetExists;
      if (targetExists) {
        const context: BookCrossRefContext = { sourceDocumentId: docId, documentsById: entries };
        const ev = evaluateCrossReference(doc, xref, undefined, context);
        broken = ev.status === 'unresolved' || ev.status === 'targetDocMissing';
      }
      if (!broken) continue;
      const targetTitle = titleById.get(xref.targetDocumentId) ?? xref.targetDocumentId;
      bookIssues.push(
        makeBookIssue({
          id: `book-xref:${docId}:${xref.id}`,
          ruleId: 'book-cross-ref-broken-external',
          severity: 'error',
          title: '북 상호참조 대상 없음',
          message: targetExists
            ? `문서 "${docTitle}"의 상호참조 "${xref.id}" 대상을 확인할 수 없습니다.`
            : `상호참조 대상 문서 "${targetTitle}"가 북에 없습니다.`,
          details: { documentId: docId, xrefId: xref.id },
        }),
      );
    }
  }

  const sourceId = normalized.styleSourceDocumentId ?? normalized.documents[0]?.id;
  const sourceDoc = sourceId !== undefined ? docsById.get(sourceId) : undefined;
  if (sourceDoc !== undefined) {
    const sourceStyles = sourceDoc.styles ?? [];
    for (const [docId, doc] of docsById) {
      if (docId === sourceId) continue;
      const targetStyles = doc.styles ?? [];
      const drifted: string[] = [];
      for (const sourceStyle of sourceStyles) {
        const target = targetStyles.find(
          (t) =>
            t.name === sourceStyle.name &&
            (t.type ?? 'paragraph') === (sourceStyle.type ?? 'paragraph'),
        );
        if (target === undefined || !isPlainEqual(target, sourceStyle)) {
          drifted.push(sourceStyle.name);
        }
      }
      if (drifted.length === 0) continue;
      const docTitle = titleById.get(docId) ?? docId;
      bookIssues.push(
        makeBookIssue({
          id: `book-style-drift:${docId}`,
          ruleId: 'book-style-drift-warning',
          severity: 'info',
          title: '스타일 불일치',
          message: `문서 "${docTitle}"의 스타일이 스타일 소스와 다릅니다: ${drifted.join(', ')}`,
          details: { documentId: docId, styles: drifted.join(',') },
        }),
      );
    }
  }

  const totalPdfPages = numbering.totalPdfPages;
  if (printSpec !== undefined && totalPdfPages > 0) {
    const spineWidthMm = resolveBookSpineWidthMm(printSpec, totalPdfPages);
    if (spineWidthMm !== null) {
      bookIssues.push(
        makeBookIssue({
          id: 'book-spine-width',
          ruleId: 'book-spine-width',
          severity: 'info',
          title: '권장 책등 폭',
          message: `권장 책등 폭은 약 ${spineWidthMm.toFixed(2)}mm입니다 (총 ${totalPdfPages}쪽, ${printSpec.bindingType ?? 'PERFECT'}).`,
          details: { totalPdfPages, spineWidthMm: Number(spineWidthMm.toFixed(2)) },
        }),
      );
    }

    if (
      printSpec.bindingType === 'SADDLE_STITCH' &&
      !isSaddleStitchPageCountCompliant(totalPdfPages)
    ) {
      bookIssues.push(
        makeBookIssue({
          id: 'book-saddle-stitch-count',
          ruleId: 'book-saddle-stitch-count',
          severity: 'warning',
          title: '중철 페이지 수 위반',
          message: `중철 제본은 총 페이지 수가 4의 배수여야 합니다 (현재 ${totalPdfPages}쪽).`,
          details: { totalPdfPages, requiredMultiple: 4 },
        }),
      );
    }
  }

  const timestamp = Date.now();
  const documents: BookPreflightDocumentReport[] = [];
  const allIssues: PreflightIssue[] = [];
  const includedIssueIds = new Set<string>();
  let profileId: PreflightProfileId = options?.profileId ?? 'dtp';

  for (const entry of normalized.documents) {
    const doc = docsById.get(entry.id);
    const report = doc !== undefined ? runPreflight(doc, options) : null;
    if (report !== null) profileId = report.profileId;
    const bookDocIssues = bookIssues.filter((issue) => issue.details?.documentId === entry.id);
    const docIssues = [...(report?.issues ?? []), ...bookDocIssues];
    documents.push({ documentId: entry.id, title: entry.title, report, issues: docIssues });
    for (const issue of docIssues) {
      allIssues.push(issue);
      includedIssueIds.add(issue.id);
    }
  }
  for (const issue of bookIssues) {
    if (!includedIssueIds.has(issue.id)) {
      allIssues.push(issue);
      includedIssueIds.add(issue.id);
    }
  }

  const sortedIssues = [...allIssues].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return a.id.localeCompare(b.id);
  });
  const counts = { error: 0, warning: 0, info: 0 };
  for (const issue of sortedIssues) counts[issue.severity] += 1;

  return {
    bookId: normalized.id,
    profileId,
    timestamp,
    documents,
    issues: sortedIssues,
    counts: { ...counts, passed: counts.error === 0 },
  };
};
