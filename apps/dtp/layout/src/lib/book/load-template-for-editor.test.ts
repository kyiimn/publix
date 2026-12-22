import { ApiError } from '@publix/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const { loadTemplateForEditor } = await import('./load-template-for-editor');

const template = {
  uid: 'template-1',
  companyUid: 'company-1',
  titleUid: null,
  name: 'A4 본문',
  description: null,
  sort: 0,
  isUse: true,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

beforeEach(() => {
  mocks.fetchApi.mockReset();
});

describe('loadTemplateForEditor', () => {
  it('loads template metadata and content in parallel', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/document-templates/template-1') return template;
      if (endpoint === '/document-templates/template-1/content') {
        return { data: { width: 210, pages: [] } };
      }
      return undefined;
    });

    await expect(loadTemplateForEditor('template-1')).resolves.toEqual({
      template,
      data: { width: 210, pages: [] },
    });
    expect(mocks.fetchApi).toHaveBeenCalledWith('/document-templates/template-1');
    expect(mocks.fetchApi).toHaveBeenCalledWith('/document-templates/template-1/content');
  });

  it('returns null when metadata or content is missing', async () => {
    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/document-templates/template-1') return template;
      if (endpoint === '/document-templates/template-1/content') {
        throw new ApiError(404, 'not found', {}, 'NOT_FOUND');
      }
      return undefined;
    });
    await expect(loadTemplateForEditor('template-1')).resolves.toBeNull();

    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/document-templates/template-2') return undefined;
      if (endpoint === '/document-templates/template-2/content') {
        return { data: { width: 210 } };
      }
      return undefined;
    });
    await expect(loadTemplateForEditor('template-2')).resolves.toBeNull();
  });

  it('propagates non-404 API errors', async () => {
    mocks.fetchApi.mockRejectedValue(new ApiError(403, 'denied', {}, 'ROLE_DENIED'));
    await expect(loadTemplateForEditor('template-1')).rejects.toMatchObject({
      status: 403,
      code: 'ROLE_DENIED',
    });
  });
});
