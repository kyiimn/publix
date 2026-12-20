import { describe, expect, it } from 'vitest';
import { BookOpSchema } from './book-op.schema.js';

describe('BookOpSchema', () => {
  it('parses each book op variant', () => {
    const samples = [
      {
        op: 'book.addDocument',
        document: { id: 'd1', title: '1장', sourceRef: 'doc-1' },
        index: 0,
      },
      { op: 'book.removeDocument', documentId: 'd1' },
      { op: 'book.reorderDocuments', orderedDocumentIds: ['d2', 'd1'] },
      { op: 'book.setStyleSource', documentId: 'd1' },
      {
        op: 'book.setNumberingOptions',
        numberingOptions: { pageOrder: 'continue-on-next-odd', insertBlankPage: true },
      },
      {
        op: 'book.synchronize',
        options: { paragraphStyles: true, colors: false },
        targetDocumentIds: ['d2'],
      },
      { op: 'book.updateAll' },
    ] as const;

    for (const sample of samples) {
      const parsed = BookOpSchema.parse(sample);
      expect(parsed.op).toBe(sample.op);
    }
  });

  it('round-trips includePrefixInPageNumbers in document numbering overrides', () => {
    const parsed = BookOpSchema.parse({
      op: 'book.addDocument',
      document: {
        id: 'd1',
        title: '1장',
        sourceRef: 'doc-1',
        numbering: { pageNumberPrefix: 'A-', includePrefixInPageNumbers: false },
      },
    });
    expect(parsed).toMatchObject({
      document: { numbering: { pageNumberPrefix: 'A-', includePrefixInPageNumbers: false } },
    });
  });

  it('rejects invalid or incomplete ops', () => {
    expect(() => BookOpSchema.parse({ op: 'book.removeDocument' })).toThrow();
    expect(() =>
      BookOpSchema.parse({ op: 'book.reorderDocuments', orderedDocumentIds: [] }),
    ).toThrow();
    expect(() =>
      BookOpSchema.parse({ op: 'book.setStyleSource', documentId: '' }),
    ).toThrow();
    expect(() =>
      BookOpSchema.parse({ op: 'unknown.op' }),
    ).toThrow();
    expect(() =>
      BookOpSchema.parse({
        op: 'book.setNumberingOptions',
        numberingOptions: { pageOrder: 'invalid-order' },
      }),
    ).toThrow();
  });
});
