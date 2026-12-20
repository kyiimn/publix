import { describe, expect, it } from 'vitest';
import type { BookDocumentStatusInfo } from '../contexts/book-context';
import { resolveBookDocumentStatus } from './book-document-status';

const NOW = new Date('2026-12-20T12:00:00.000Z');

const makeInfo = (
  overrides: Partial<BookDocumentStatusInfo> = {},
): BookDocumentStatusInfo => ({
  isLock: false,
  lockUserName: null,
  lockExpiresAt: null,
  documentUpdatedAt: '2026-12-20T10:00:00.000Z',
  bookEntryUpdatedAt: '2026-12-20T10:00:00.000Z',
  ...overrides,
});

describe('resolveBookDocumentStatus', () => {
  it('returns missing regardless of other flags', () => {
    expect(
      resolveBookDocumentStatus({
        entryId: 'd1',
        activeDocumentId: 'd1',
        loadState: 'missing',
        info: makeInfo({ isLock: true, lockExpiresAt: '2026-12-20T13:00:00.000Z' }),
        now: NOW,
      }),
    ).toBe('missing');
  });

  it('returns in-use for a non-expired lock by another user', () => {
    expect(
      resolveBookDocumentStatus({
        entryId: 'd2',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: makeInfo({
          isLock: true,
          lockUserName: '편집자',
          lockExpiresAt: '2026-12-20T12:01:00.000Z',
        }),
        now: NOW,
      }),
    ).toBe('in-use');
  });

  it('ignores expired locks (zombie lock is not in-use)', () => {
    expect(
      resolveBookDocumentStatus({
        entryId: 'd2',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: makeInfo({
          isLock: true,
          lockExpiresAt: '2026-12-20T11:59:59.000Z',
        }),
        now: NOW,
      }),
    ).toBe('closed');
  });

  it('ignores a lock without expiration timestamp', () => {
    expect(
      resolveBookDocumentStatus({
        entryId: 'd2',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: makeInfo({ isLock: true, lockExpiresAt: null }),
        now: NOW,
      }),
    ).toBe('closed');
  });

  it('returns open for the active document when not locked', () => {
    expect(
      resolveBookDocumentStatus({
        entryId: 'd1',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: makeInfo(),
        now: NOW,
      }),
    ).toBe('open');
  });

  it('returns open for the active document even with an expired lock', () => {
    expect(
      resolveBookDocumentStatus({
        entryId: 'd1',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: makeInfo({ isLock: true, lockExpiresAt: '2026-12-20T11:00:00.000Z' }),
        now: NOW,
      }),
    ).toBe('open');
  });

  it('prefers in-use over open when the active document is locked by another user', () => {
    expect(
      resolveBookDocumentStatus({
        entryId: 'd1',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: makeInfo({ isLock: true, lockExpiresAt: '2026-12-20T13:00:00.000Z' }),
        now: NOW,
      }),
    ).toBe('in-use');
  });

  it('returns modified when the document was updated after the book entry', () => {
    expect(
      resolveBookDocumentStatus({
        entryId: 'd2',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: makeInfo({
          documentUpdatedAt: '2026-12-20T11:00:00.000Z',
          bookEntryUpdatedAt: '2026-12-20T10:00:00.000Z',
        }),
        now: NOW,
      }),
    ).toBe('modified');
  });

  it('returns closed when timestamps are equal, absent, or book entry is newer', () => {
    expect(
      resolveBookDocumentStatus({
        entryId: 'd2',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: makeInfo(),
        now: NOW,
      }),
    ).toBe('closed');
    expect(
      resolveBookDocumentStatus({
        entryId: 'd2',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: makeInfo({
          documentUpdatedAt: '2026-12-20T09:00:00.000Z',
          bookEntryUpdatedAt: '2026-12-20T10:00:00.000Z',
        }),
        now: NOW,
      }),
    ).toBe('closed');
    expect(
      resolveBookDocumentStatus({
        entryId: 'd2',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: makeInfo({ documentUpdatedAt: null, bookEntryUpdatedAt: null }),
        now: NOW,
      }),
    ).toBe('closed');
    expect(
      resolveBookDocumentStatus({
        entryId: 'd2',
        activeDocumentId: 'd1',
        loadState: 'loaded',
        info: undefined,
        now: NOW,
      }),
    ).toBe('closed');
  });

  it('is pure — identical inputs produce identical outputs with injected now', () => {
    const input = {
      entryId: 'd2',
      activeDocumentId: 'd1',
      loadState: 'loaded' as const,
      info: makeInfo({ isLock: true, lockExpiresAt: '2026-12-20T12:30:00.000Z' }),
      now: NOW,
    };
    expect(resolveBookDocumentStatus(input)).toBe('in-use');
    expect(resolveBookDocumentStatus(input)).toBe('in-use');
    expect(
      resolveBookDocumentStatus({
        ...input,
        now: new Date('2026-12-20T12:31:00.000Z'),
      }),
    ).toBe('closed');
  });
});
