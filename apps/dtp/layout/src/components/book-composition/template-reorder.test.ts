import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { computeTemplateReorder } from './template-reorder';

afterEach(() => {
  cleanup();
});

describe('computeTemplateReorder', () => {
  it('reorders fully matched documents according to slot order', () => {
    const result = computeTemplateReorder(
      [
        { documentUid: 'd1', sourceSlotUid: 's1', sortOrder: 0 },
        { documentUid: 'd2', sourceSlotUid: 's2', sortOrder: 1 },
        { documentUid: 'd3', sourceSlotUid: 's3', sortOrder: 2 },
      ],
      [
        { uid: 's3', sortOrder: 2 },
        { uid: 's1', sortOrder: 0 },
        { uid: 's2', sortOrder: 1 },
      ],
    );
    expect(result).toEqual({
      orderedDocUids: ['d1', 'd2', 'd3'],
      matchedCount: 3,
      unmatchedCount: 0,
      unchanged: true,
    });
  });

  it('reorders slots regardless of input slot order', () => {
    const result = computeTemplateReorder(
      [
        { documentUid: 'd1', sourceSlotUid: 's1', sortOrder: 0 },
        { documentUid: 'd2', sourceSlotUid: 's2', sortOrder: 1 },
      ],
      [
        { uid: 's1', sortOrder: 0 },
        { uid: 's2', sortOrder: 1 },
      ],
    );
    expect(result.orderedDocUids).toEqual(['d1', 'd2']);
    expect(result.unchanged).toBe(true);

    const reversed = computeTemplateReorder(
      [
        { documentUid: 'd1', sourceSlotUid: 's1', sortOrder: 0 },
        { documentUid: 'd2', sourceSlotUid: 's2', sortOrder: 1 },
      ],
      [
        { uid: 's2', sortOrder: 0 },
        { uid: 's1', sortOrder: 1 },
      ],
    );
    expect(reversed.orderedDocUids).toEqual(['d2', 'd1']);
    expect(reversed.unchanged).toBe(false);
  });

  it('appends unmatched documents after matched ones preserving relative order', () => {
    const result = computeTemplateReorder(
      [
        { documentUid: 'manual-1', sourceSlotUid: null, sortOrder: 0 },
        { documentUid: 'd1', sourceSlotUid: 's1', sortOrder: 1 },
        { documentUid: 'manual-2', sourceSlotUid: 'deleted-slot', sortOrder: 2 },
        { documentUid: 'd2', sourceSlotUid: 's2', sortOrder: 3 },
      ],
      [
        { uid: 's2', sortOrder: 0 },
        { uid: 's1', sortOrder: 1 },
      ],
    );
    expect(result.orderedDocUids).toEqual(['d2', 'd1', 'manual-1', 'manual-2']);
    expect(result.matchedCount).toBe(2);
    expect(result.unmatchedCount).toBe(2);
    expect(result.unchanged).toBe(false);
  });

  it('keeps all unmatched documents when slots are empty', () => {
    const result = computeTemplateReorder(
      [
        { documentUid: 'd2', sourceSlotUid: 's2', sortOrder: 1 },
        { documentUid: 'd1', sourceSlotUid: 's1', sortOrder: 0 },
      ],
      [],
    );
    expect(result.orderedDocUids).toEqual(['d1', 'd2']);
    expect(result.matchedCount).toBe(0);
    expect(result.unmatchedCount).toBe(2);
    expect(result.unchanged).toBe(true);
  });

  it('handles empty documents', () => {
    const result = computeTemplateReorder([], [{ uid: 's1', sortOrder: 0 }]);
    expect(result).toEqual({
      orderedDocUids: [],
      matchedCount: 0,
      unmatchedCount: 0,
      unchanged: true,
    });
  });

  it('preserves existing sortOrder among multiple documents matching one slot', () => {
    const result = computeTemplateReorder(
      [
        { documentUid: 'd1', sourceSlotUid: 's1', sortOrder: 2 },
        { documentUid: 'd2', sourceSlotUid: 's1', sortOrder: 0 },
        { documentUid: 'd3', sourceSlotUid: 's1', sortOrder: 1 },
      ],
      [{ uid: 's1', sortOrder: 0 }],
    );
    expect(result.orderedDocUids).toEqual(['d2', 'd3', 'd1']);
    expect(result.matchedCount).toBe(3);
    expect(result.unchanged).toBe(true);
  });
});
