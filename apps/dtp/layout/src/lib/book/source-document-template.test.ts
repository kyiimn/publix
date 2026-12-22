import { ApiError } from '@publix/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const { loadSourceDocumentTemplateData } = await import('./source-document-template');

beforeEach(() => {
  mocks.fetchApi.mockReset();
});

describe('loadSourceDocumentTemplateData', () => {
  it('loads document title and stored data in parallel', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/documents/doc-1') return { uid: 'doc-1', title: '1장 원고' };
      if (endpoint === '/documents/doc-1/content') {
        return { data: { width: 210, pages: [] }, version: 2 };
      }
      return undefined;
    });
    await expect(loadSourceDocumentTemplateData('doc-1')).resolves.toEqual({
      title: '1장 원고',
      data: { width: 210, pages: [] },
    });
    expect(mocks.fetchApi).toHaveBeenCalledWith('/documents/doc-1');
    expect(mocks.fetchApi).toHaveBeenCalledWith('/documents/doc-1/content');
  });

  it('returns null when metadata or content is 404 or empty', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/documents/doc-1') return { uid: 'doc-1', title: '1장' };
      if (endpoint === '/documents/doc-1/content') {
        throw new ApiError(404, 'not found', {}, 'NOT_FOUND');
      }
      return undefined;
    });
    await expect(loadSourceDocumentTemplateData('doc-1')).resolves.toBeNull();

    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/documents/doc-2') return undefined;
      if (endpoint === '/documents/doc-2/content') return { data: {}, version: 1 };
      return undefined;
    });
    await expect(loadSourceDocumentTemplateData('doc-2')).resolves.toBeNull();

    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/documents/doc-3') return { uid: 'doc-3', title: '빈 본문' };
      if (endpoint === '/documents/doc-3/content') return undefined;
      return undefined;
    });
    await expect(loadSourceDocumentTemplateData('doc-3')).resolves.toBeNull();
  });

  it('propagates non-404 API errors', async () => {
    mocks.fetchApi.mockRejectedValue(new ApiError(403, 'denied', {}, 'ROLE_DENIED'));
    await expect(loadSourceDocumentTemplateData('doc-1')).rejects.toMatchObject({
      status: 403,
      code: 'ROLE_DENIED',
    });
  });
});
