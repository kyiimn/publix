import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createLocalFileBookDataSourceAdapter } from './local-file-book-data-source.adapter.js';
import type { BookData, DocumentData } from 'layout-element/engine';

const TEMP_DIRS: string[] = [];
afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'book-adapter-'));
  TEMP_DIRS.push(dir);
  return dir;
};

const writeManifest = (dir: string, payload: unknown): string => {
  const path = join(dir, 'book.pubxbook');
  writeFileSync(path, JSON.stringify(payload), 'utf-8');
  return path;
};

const validDoc: DocumentData = {
  width: 100,
  height: 200,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  pages: [],
};

describe('local-file-book-data-source.adapter — loadBook', () => {
  it('유효한 매니페스트를 로드한다', async () => {
    const dir = tempDir();
    const book: BookData = {
      id: 'book-1',
      name: 'B',
      documents: [{ id: 'd1', title: 'D1', sourceRef: 'docs/d1.json' }],
    };
    const adapter = createLocalFileBookDataSourceAdapter(writeManifest(dir, { schemaVersion: 1, book }));
    const loaded = await adapter.loadBook();
    expect(loaded.id).toBe('book-1');
    expect(loaded.documents.length).toBe(1);
    expect(loaded.documents[0]?.id).toBe('d1');
  });

  it('깨진 JSON은 거부한다', async () => {
    const dir = tempDir();
    const path = join(dir, 'book.pubxbook');
    writeFileSync(path, '{ not json', 'utf-8');
    const adapter = createLocalFileBookDataSourceAdapter(path);
    await expect(adapter.loadBook()).rejects.toThrow();
  });

  it('비객체 매니페스트(null/배열)는 거부한다', async () => {
    const dir = tempDir();
    for (const payload of [null, [1, 2, 3], 'text']) {
      const adapter = createLocalFileBookDataSourceAdapter(writeManifest(dir, payload));
      await expect(adapter.loadBook()).rejects.toThrow(/Invalid \.pubxbook manifest/);
    }
  });

  it('잘못된 schemaVersion·누락 book은 거부한다', async () => {
    const dir = tempDir();
    await expect(
      createLocalFileBookDataSourceAdapter(writeManifest(dir, { schemaVersion: 2, book: {} })).loadBook(),
    ).rejects.toThrow(/Unsupported \.pubxbook manifest/);
    await expect(
      createLocalFileBookDataSourceAdapter(writeManifest(dir, { schemaVersion: 1 })).loadBook(),
    ).rejects.toThrow(/Unsupported \.pubxbook manifest/);
  });
});

describe('local-file-book-data-source.adapter — loadDocument', () => {
  it('유효한 DocumentData를 로드한다', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs', 'd1.json'), JSON.stringify(validDoc), 'utf-8');
    const book: BookData = {
      id: 'book-1',
      name: 'B',
      documents: [{ id: 'd1', title: 'D1', sourceRef: 'docs/d1.json' }],
    };
    const adapter = createLocalFileBookDataSourceAdapter(writeManifest(dir, { schemaVersion: 1, book }));
    const entry = book.documents[0];
    if (!entry) throw new Error('expected document entry');
    const doc = await adapter.loadDocument(entry);
    expect(doc).toEqual(validDoc);
  });

  it('존재하지 않는 문서(ENOENT)는 null을 반환한다', async () => {
    const dir = tempDir();
    const book: BookData = {
      id: 'book-1',
      name: 'B',
      documents: [{ id: 'd1', title: 'D1', sourceRef: 'docs/missing.json' }],
    };
    const adapter = createLocalFileBookDataSourceAdapter(writeManifest(dir, { schemaVersion: 1, book }));
    const entry = book.documents[0];
    if (!entry) throw new Error('expected document entry');
    await expect(adapter.loadDocument(entry)).resolves.toBeNull();
  });

  it('DocumentData가 아닌 내용은 거부한다', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs', 'bad.json'), JSON.stringify({ not: 'a doc' }), 'utf-8');
    const book: BookData = {
      id: 'book-1',
      name: 'B',
      documents: [{ id: 'd1', title: 'D1', sourceRef: 'docs/bad.json' }],
    };
    const adapter = createLocalFileBookDataSourceAdapter(writeManifest(dir, { schemaVersion: 1, book }));
    const entry = book.documents[0];
    if (!entry) throw new Error('expected document entry');
    await expect(adapter.loadDocument(entry)).rejects.toThrow(/not valid DocumentData/);
  });

  it('매니페스트 밖을 가리키는 심볼릭 링크는 거부한다', async () => {
    const dir = tempDir();
    const outside = tempDir();
    const secret = join(outside, 'secret.json');
    writeFileSync(secret, JSON.stringify(validDoc), 'utf-8');
    mkdirSync(join(dir, 'docs'), { recursive: true });
    symlinkSync(secret, join(dir, 'docs', 'evil.json'));
    const book: BookData = {
      id: 'book-1',
      name: 'B',
      documents: [{ id: 'd1', title: 'D1', sourceRef: 'docs/evil.json' }],
    };
    const adapter = createLocalFileBookDataSourceAdapter(writeManifest(dir, { schemaVersion: 1, book }));
    const entry = book.documents[0];
    if (!entry) throw new Error('expected document entry');
    await expect(adapter.loadDocument(entry)).rejects.toThrow(/Unsafe book document/);
  });
});
