import { ApiError, fetchApi } from '@publix/core';
import type { DocumentContentResponse, DocumentResponse } from '@publix/dtp-dto';

export type SourceDocumentTemplateData = {
  data: Record<string, unknown>;
  title: string;
};

const fetchOptional = async <T>(endpoint: string): Promise<T | undefined> => {
  try {
    return await fetchApi<T>(endpoint);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return undefined;
    throw error;
  }
};

/** 문서 메타+저장본에서 템플릿 저장용 데이터를 로드한다. 404/빈 응답 시 null. */
export const loadSourceDocumentTemplateData = async (
  documentUid: string,
): Promise<SourceDocumentTemplateData | null> => {
  const encoded = encodeURIComponent(documentUid);
  const [meta, content] = await Promise.all([
    fetchOptional<DocumentResponse>(`/documents/${encoded}`),
    fetchOptional<DocumentContentResponse>(`/documents/${encoded}/content`),
  ]);
  if (meta === undefined || content === undefined) return null;
  const data: unknown = content.data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  return { data: data as Record<string, unknown>, title: meta.title };
};
