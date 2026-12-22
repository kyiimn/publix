import type {
  DocumentTemplateContentResponse,
  DocumentTemplateResponse,
} from '@publix/dtp-dto';
import { fetchOptional } from './fetch-optional';

export type TemplateEditorSource = {
  template: DocumentTemplateResponse;
  data: Record<string, unknown>;
};

/**
 * Loads a document template's metadata and content in parallel for the template editor.
 *
 * Returns `null` when either response is missing (404 / empty); other API errors propagate.
 *
 * @param templateUid - Document template UID.
 * @returns The template metadata and content data, or `null` when not found.
 * @throws {ApiError} On non-404 API failures (e.g. 403 `ROLE_DENIED`).
 *
 * @example
 * ```ts
 * const source = await loadTemplateForEditor('template-1');
 * ```
 */
export const loadTemplateForEditor = async (
  templateUid: string,
): Promise<TemplateEditorSource | null> => {
  const encoded = encodeURIComponent(templateUid);
  const [template, content] = await Promise.all([
    fetchOptional<DocumentTemplateResponse>(`/document-templates/${encoded}`),
    fetchOptional<DocumentTemplateContentResponse>(`/document-templates/${encoded}/content`),
  ]);
  if (template === undefined || content === undefined) return null;
  return { template, data: content.data };
};
