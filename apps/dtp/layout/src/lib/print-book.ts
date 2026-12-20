import { getApiOrigin } from '@publix/core';
import {
  EXPORT_POLL_INTERVAL_MS,
  type BookHostAdapter,
} from '@publix/layout-editor';
import type { BookData } from 'layout-element/react';

export type PrintBookResult = {
  jobUid: string;
  bytes: number;
};

export type PrintBookOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

const DEFAULT_PRINT_POLL_TIMEOUT_MS = 10 * 60 * 1000;
const PRINT_IFRAME_LOAD_TIMEOUT_MS = 30 * 1000;

/**
 * Sleep for a number of milliseconds (rejecting immediately if aborted).
 *
 * @param ms - Duration in milliseconds.
 * @param signal - Optional abort signal.
 * @returns Promise resolving after the delay.
 * @throws {Error} When aborted before the delay completes.
 */
const wait = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('인쇄 작업이 취소되었습니다.'));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error('인쇄 작업이 취소되었습니다.'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/**
 * Print a PDF blob through a hidden iframe and clean the iframe up afterwards.
 *
 * @param blobUrl - Object URL pointing to the PDF blob.
 * @returns Promise resolving after print was invoked and the iframe removed.
 * @throws {Error} When the hidden iframe fails to load or times out.
 */
const printBlobUrl = (blobUrl: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    iframe.setAttribute('aria-hidden', 'true');
    let settled = false;
    const finish = (err?: unknown): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(loadTimer);
      iframe.remove();
      if (err !== undefined) {
        reject(err instanceof Error ? err : new Error(String(err)));
      } else {
        resolve();
      }
    };
    const loadTimer = window.setTimeout(() => {
      finish(new Error('인쇄 미리보기 로드 시간이 초과되었습니다.'));
    }, PRINT_IFRAME_LOAD_TIMEOUT_MS);
    iframe.addEventListener(
      'load',
      () => {
        try {
          const targetWindow = iframe.contentWindow;
          if (targetWindow !== null) {
            targetWindow.focus();
            targetWindow.print();
          }
          window.setTimeout(() => finish(), 0);
        } catch (error) {
          finish(error);
        }
      },
      { once: true },
    );
    iframe.addEventListener(
      'error',
      () => {
        finish(new Error('인쇄 미리보기를 불러오지 못했습니다.'));
      },
      { once: true },
    );
    iframe.src = blobUrl;
    document.body.appendChild(iframe);
  });

/**
 * 북(또는 선택 문서 서브셋)을 출력 Job으로 생성한 뒤 완료된 PDF를 브라우저 인쇄
 * 다이얼로그로 전달한다 (웹 등가 인쇄 — 서버→프린터 직접 출력은 범위 외).
 *
 * @param adapter - 북 호스트 어댑터 (exportBookPdf·getOutputJob 지원 필요)
 * @param book - 현재 북 매니페스트
 * @param documentUids - 선택 문서 서브셋 UID (없으면 북 전체)
 * @param options - Optional AbortSignal and polling timeout.
 * @returns 완료된 출력 작업 UID·다운로드 바이트 수
 * @throws {Error} 출력 미지원·작업 실패/취소/시간 초과·다운로드 실패 시
 *
 * @example
 * ```ts
 * await printBook(adapter, book, ['doc-1']);
 * ```
 */
export const printBook = async (
  adapter: BookHostAdapter,
  book: BookData,
  documentUids?: string[],
  options: PrintBookOptions = {},
): Promise<PrintBookResult> => {
  if (adapter.exportBookPdf === undefined) {
    throw new Error('이 저장소는 출력을 지원하지 않습니다.');
  }
  if (adapter.getOutputJob === undefined) {
    throw new Error('이 저장소는 출력 작업 상태 조회를 지원하지 않습니다.');
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_PRINT_POLL_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const created =
    documentUids !== undefined && documentUids.length > 0
      ? await adapter.exportBookPdf(book, documentUids)
      : await adapter.exportBookPdf(book);
  const jobUid = created?.jobUid;
  if (jobUid === undefined) {
    throw new Error('PDF 출력 작업을 등록하지 못했습니다.');
  }

  let job = await adapter.getOutputJob(jobUid);
  while (job !== undefined && (job.status === 'QUEUED' || job.status === 'RUNNING')) {
    if (options.signal?.aborted) {
      throw new Error('인쇄 작업이 취소되었습니다.');
    }
    if (Date.now() >= deadline) {
      throw new Error('PDF 출력 대기 시간이 초과되었습니다.');
    }
    await wait(EXPORT_POLL_INTERVAL_MS, options.signal);
    job = await adapter.getOutputJob(jobUid);
  }
  if (job === undefined) {
    throw new Error('출력 작업 상태를 조회할 수 없습니다.');
  }
  if (job.status === 'FAILED') {
    throw new Error(job.errorMessage ?? 'PDF 출력에 실패했습니다.');
  }
  if (job.status === 'CANCELLED') {
    throw new Error('PDF 출력 작업이 취소되었습니다.');
  }
  if (job.status !== 'COMPLETED') {
    throw new Error(`알 수 없는 출력 상태: ${job.status}`);
  }

  const response = await fetch(
    `${getApiOrigin()}/output-jobs/${encodeURIComponent(jobUid)}/download`,
    {
      credentials: 'include',
      ...(options.signal !== undefined && { signal: options.signal }),
    },
  );
  if (!response.ok) {
    throw new Error('출력 파일을 내려받지 못했습니다.');
  }
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  try {
    await printBlobUrl(blobUrl);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
  return { jobUid, bytes: blob.size };
};
