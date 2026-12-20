import { describe, expect, it } from 'vitest';
import { synchronizeBookDocument, type BookData, type DocumentData } from 'layout-element/react';
import {
  createInMemoryLocalBookFs,
  createLocalFileBookAdapter,
  resolveSafeRelativePath,
} from './local-file-book-adapter';

const makeDoc = (id: string, styles: DocumentData['styles']): DocumentData => ({
  id,
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  styles,
});

describe('resolveSafeRelativePath', () => {
  it('accepts safe relative paths and rejects escapes', () => {
    expect(resolveSafeRelativePath('chapters/01.pubx')).toBe('chapters/01.pubx');
    expect(() => resolveSafeRelativePath('../secret.json')).toThrow();
    expect(() => resolveSafeRelativePath('/etc/passwd')).toThrow();
    expect(() => resolveSafeRelativePath('C:\\a.pubx')).toThrow();
    expect(() => resolveSafeRelativePath('file:///etc/passwd')).toThrow();
    expect(() => resolveSafeRelativePath('http://evil.com/x')).toThrow();
    expect(() => resolveSafeRelativePath('.')).toThrow();
    expect(() => resolveSafeRelativePath('a\0b.json')).toThrow();
  });
});

describe('createLocalFileBookAdapter', () => {
  it('round-trips book manifest and documents through .pubxbook files', async () => {
    const book: BookData = {
      id: 'b1',
      name: 'Book',
      documents: [
        {
          id: 'd1',
          title: 'D1',
          sourceRef: 'chapters/01.json',
          cachedListSeeds: {
            ol: { counters: [2], levelTypes: ['decimal'], prevLevel: 0 },
          },
          cachedNoteSeeds: { footnote: 3, endnote: 1 },
        },
        { id: 'd2', title: 'D2', sourceRef: 'chapters/02.json' },
      ],
      styleSourceDocumentId: 'd1',
    };
    const sourceDoc = makeDoc('d1', [{ name: '본문', textStyle: { fontSize: 4 }, paragraphStyle: {} }]);
    const targetDoc = makeDoc('d2', [{ name: '본문', textStyle: { fontSize: 3 }, paragraphStyle: {} }]);
    const fs = createInMemoryLocalBookFs({
      'my-book/my-book.pubxbook': JSON.stringify({ schemaVersion: 1, book }),
      'my-book/chapters/01.json': JSON.stringify(sourceDoc),
      'my-book/chapters/02.json': JSON.stringify(targetDoc),
    });

    const adapter = await createLocalFileBookAdapter(fs, { manifestPath: 'my-book/my-book.pubxbook' });
    expect(adapter.book?.id).toBe('b1');
    expect(adapter.book?.documents).toHaveLength(2);
    expect(adapter.documentStatus).toBeUndefined();

    const loadedSource = await adapter.loadDocument('d1');
    expect(loadedSource?.id).toBe('d1');
    const loadedTarget = await adapter.loadDocument('d2');
    expect(loadedTarget?.styles?.[0]?.textStyle?.fontSize).toBe(3);

    const synced = synchronizeBookDocument(loadedSource!, loadedTarget!, {});
    await adapter.saveDocument('d2', synced.document);
    await adapter.saveBook({ ...book, styleSourceDocumentId: 'd2' });

    const roundTripped = await createLocalFileBookAdapter(fs, { manifestPath: 'my-book/my-book.pubxbook' });
    expect(roundTripped.book?.styleSourceDocumentId).toBe('d2');
    expect(roundTripped.book?.documents[0]?.cachedListSeeds).toEqual({
      ol: { counters: [2], levelTypes: ['decimal'], prevLevel: 0 },
    });
    expect(roundTripped.book?.documents[0]?.cachedNoteSeeds).toEqual({ footnote: 3, endnote: 1 });
    const reread = await roundTripped.loadDocument('d2');
    expect(reread?.styles?.[0]?.textStyle?.fontSize).toBe(4);
    const manifest = JSON.parse(fs.files.get('my-book/my-book.pubxbook') ?? '{}') as { schemaVersion: number };
    expect(manifest.schemaVersion).toBe(1);
  });
});
