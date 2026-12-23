import { describe, expect, it } from 'vitest';
import type { WorkspaceBookEntry, WorkspaceBookResponse, WorkspaceTitleNode } from '@publix/dtp-dto';
import {
  filterTitles,
  formatDaysLeft,
  formatPageSummary,
  formatRelativeTime,
  getDaysLeft,
  getDueEditions,
  moveBookDocument,
  summarizePages,
} from './workspace-model';

const NOW = new Date(2026, 11, 23, 23, 30);

const entry = (
  documentUid: string,
  expectedPages: number | null,
  pageCount: number | null,
): WorkspaceBookEntry => ({
  uid: `entry-${documentUid}`,
  documentUid,
  sourceSlotUid: null,
  sortOrder: 0,
  expectedPages,
  pageRange:
    pageCount === null
      ? null
      : { startPageLabel: '1', endPageLabel: String(pageCount), pageCount, chapterLabel: '' },
});

const titleNode = (
  name: string,
  editions: { name: string; dueDate: string | null; status: string }[],
): WorkspaceTitleNode =>
  ({ uid: name, name, editions: editions.map((e) => ({ uid: e.name, ...e })) }) as unknown as WorkspaceTitleNode;

describe('due dates', () => {
  it('compares calendar dates even late in the day', () => {
    expect(getDaysLeft('2026-12-23T00:00:00.000Z', NOW)).toBe(0);
    expect(getDaysLeft('2026-12-28T00:00:00.000Z', NOW)).toBe(5);
    expect(getDaysLeft('2026-12-20T00:00:00.000Z', NOW)).toBe(-3);
    expect([0, 5, -3].map(formatDaysLeft)).toEqual(['D-day', 'D-5', '3일 지남']);
  });

  it('lists open editions due within a week, most urgent first', () => {
    const titles = [
      titleNode('A', [
        { name: 'in-7', dueDate: '2026-12-30T00:00:00.000Z', status: 'DRAFT' },
        { name: 'in-8', dueDate: '2026-12-31T00:00:00.000Z', status: 'DRAFT' },
        { name: 'published', dueDate: '2026-12-24T00:00:00.000Z', status: 'PUBLISHED' },
        { name: 'none', dueDate: null, status: 'DRAFT' },
      ]),
      titleNode('B', [{ name: 'late', dueDate: '2026-12-01T00:00:00.000Z', status: 'IN_REVIEW' }]),
    ];
    expect(getDueEditions(titles, NOW).map(({ edition }) => edition.name)).toEqual(['late', 'in-7']);
  });
});

describe('summarizePages', () => {
  it('counts shared documents once and reports uncomputed ones separately', () => {
    const summary = summarizePages([
      entry('a', 10, 8),
      entry('b', 24, null),
      entry('a', 10, 8),
    ]);
    expect(summary).toEqual({ actual: 8, expected: 34, uncomputed: 1 });
    expect(formatPageSummary(summary)).toBe('8 / 34쪽 · 미계산 1');
  });
});

describe('moveBookDocument', () => {
  const book = { entries: ['a', 'b', 'c'].map((uid) => entry(uid, null, null)) } as WorkspaceBookResponse;

  it('moves in both directions and ignores no-op or out-of-range moves', () => {
    expect(moveBookDocument(book, 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(moveBookDocument(book, 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveBookDocument(book, 'a', 0)).toBeNull();
    expect(moveBookDocument(book, 'a', -1)).toBeNull();
    expect(moveBookDocument(book, 'c', 3)).toBeNull();
    expect(moveBookDocument(book, 'unknown', 1)).toBeNull();
  });
});

describe('filterTitles', () => {
  it('keeps all editions of a matching title but only matching editions otherwise', () => {
    const titles = [
      titleNode('월간 산책', [
        { name: '1월호', dueDate: null, status: 'DRAFT' },
        { name: '2월호', dueDate: null, status: 'DRAFT' },
      ]),
    ];
    expect(filterTitles(titles, '산책')[0]?.editions).toHaveLength(2);
    expect(filterTitles(titles, '2월')[0]?.editions.map((e) => e.name)).toEqual(['2월호']);
    expect(filterTitles(titles, '없음')).toEqual([]);
  });
});

describe('formatRelativeTime', () => {
  it('uses the largest whole unit', () => {
    const ago = (ms: number): string =>
      formatRelativeTime(new Date(NOW.getTime() - ms).toISOString(), NOW);
    expect([30_000, 10 * 60_000, 3 * 3_600_000, 2 * 86_400_000].map(ago)).toEqual([
      '방금',
      '10분 전',
      '3시간 전',
      '2일 전',
    ]);
  });
});
