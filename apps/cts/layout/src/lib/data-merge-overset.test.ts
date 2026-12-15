import { describe, expect, it, vi } from 'vitest';
import type { DocumentData } from 'layout-element/react';

vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return {
    ...actual,
    fetchApi: vi.fn(async (path: string) => {
      if (path.includes('meta')) return { updatedAt: '2026-12-15T00:00:00Z' };
      return { items: [{ uid: 'f1', name: 'sans-serif' }] };
    }),
    fetchBlob: vi.fn(async () => new ArrayBuffer(0)),
  };
});

import { computeOversetReport } from './layout-loader';

const pageDefaults = {
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
};

describe('computeOversetReport (host integration)', () => {
  it('computes overset report using host font loader and document colors', async (): Promise<void> => {
    const doc: DocumentData = {
      ...pageDefaults,
      colors: { black: { c: 0, m: 0, y: 0, k: 100 } },
      pages: [
        {
          ...pageDefaults,
          id: 'p1',
          children: [
            {
              id: 'f1',
              type: 'frame',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 30,
              height: 5,
              children: {
                id: 'tf-overflow',
                type: 'text-frame',
                content: ['이것은 매우 긴 본문 텍스트로, 프레임 높이를 크게 초과합니다. Line 1\nLine 2\nLine 3\nLine 4\nLine 5'],
                column: [30],
                gap: [],
                paragraphStyle: {},
                textStyle: {},
              },
            },
          ],
        },
      ],
    };

    const report = await computeOversetReport(doc);
    expect(report.total).toBeGreaterThanOrEqual(1);
    expect(report.frames.some((entry) => entry.frameId === 'tf-overflow' && entry.overflowLines > 0)).toBe(true);
  });
});
