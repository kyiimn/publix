import { ApiError, fetchApi } from '@publix/core';

/**
 * API 엔드포인트를 조회하고 404를 `undefined`로 매핑한다.
 *
 * 템플릿·문서의 메타/콘텐츠처럼 "없으면 조용히 없음"으로 처리하는 저장본 로딩
 * (`loadSourceDocumentTemplateData`·`loadTemplateForEditor`)이 공유하는 단일 소스다.
 * 404 이외의 실패(403 `ROLE_DENIED` 등)는 그대로 전파한다.
 *
 * @param endpoint - 조회할 API 경로.
 * @returns 응답 데이터, 또는 404일 때 `undefined`.
 * @throws {ApiError} 404가 아닌 API 실패.
 *
 * @example
 * ```ts
 * const meta = await fetchOptional<DocumentResponse>(`/documents/${encoded}`);
 * ```
 */
export const fetchOptional = async <T>(endpoint: string): Promise<T | undefined> => {
  try {
    return await fetchApi<T>(endpoint);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return undefined;
    throw error;
  }
};
