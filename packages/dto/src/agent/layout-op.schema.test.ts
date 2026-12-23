import { describe, expect, it } from 'vitest';
import {
  LayoutOpSchema,
  layoutOpTargetIds,
  FrameBorderRadiusSchema,
  FrameSetPropsOpSchema,
  FrameCreateOpSchema,
  FrameAlignOpSchema,
  FrameDistributeOpSchema,
  PageAddOpSchema,
  TocSetStyleOpSchema,
} from './layout-op.schema.js';

describe('@publix/dto agent contract', () => {
  it('parses a frame.delete op and resolves its target id', () => {
    const op = LayoutOpSchema.parse({ op: 'frame.delete', id: 'f1' });
    expect(layoutOpTargetIds(op)).toEqual(['f1']);
  });
});

describe('long-doc compensation ops', () => {
  it('parses each op and resolves no target ids (no frame targeted)', () => {
    const samples = [
      { op: 'anchor.remove', anchorId: 'a1' },
      { op: 'xref.remove', xrefId: 'x1' },
      { op: 'footnote.remove', footnoteId: 'f1' },
      { op: 'endnote.remove', endnoteId: 'e1' },
      { op: 'footnote.setContent', footnoteId: 'f1', content: '본문' },
      { op: 'endnote.setContent', endnoteId: 'e1', content: '본문' },
      { op: 'index.removeMarker', markerId: 'm1' },
      { op: 'toc.deleteStyle', tocStyleId: 't1' },
      { op: 'xref.deleteFormat', formatId: 'fmt1' },
    ] as const;
    for (const sample of samples) {
      const op = LayoutOpSchema.parse(sample);
      expect(layoutOpTargetIds(op)).toEqual([]);
    }
  });

  it('rejects removal ops with missing ids', () => {
    expect(() => LayoutOpSchema.parse({ op: 'anchor.remove' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'xref.remove' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'footnote.remove' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'endnote.remove' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'footnote.setContent', content: 'x' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'endnote.setContent', content: 'x' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'index.removeMarker' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'toc.deleteStyle' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'xref.deleteFormat' })).toThrow();
  });

  it('rejects empty ids (z.string().min(1) convention shared by all ops)', () => {
    expect(() => LayoutOpSchema.parse({ op: 'anchor.remove', anchorId: '' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'xref.remove', xrefId: '' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'footnote.remove', footnoteId: '' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'endnote.remove', endnoteId: '' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'footnote.setContent', footnoteId: '', content: 'x' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'endnote.setContent', endnoteId: '', content: 'x' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'index.removeMarker', markerId: '' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'toc.deleteStyle', tocStyleId: '' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'xref.deleteFormat', formatId: '' })).toThrow();
  });
});

describe('FrameBorderRadiusSchema', () => {
  it('accepts a scalar nonnegative number', () => {
    expect(FrameBorderRadiusSchema.parse(5)).toBe(5);
    expect(FrameBorderRadiusSchema.parse(0)).toBe(0);
  });

  it('accepts a partial and a full corner object', () => {
    expect(FrameBorderRadiusSchema.parse({ tl: 5 })).toEqual({ tl: 5 });
    expect(FrameBorderRadiusSchema.parse({ tl: 5, tr: 5, br: 5, bl: 5 })).toEqual({
      tl: 5, tr: 5, br: 5, bl: 5,
    });
  });

  it('rejects negative numbers, non-numbers, and unknown keys', () => {
    expect(() => FrameBorderRadiusSchema.parse(-1)).toThrow();
    expect(() => FrameBorderRadiusSchema.parse('5')).toThrow();
    expect(() => FrameBorderRadiusSchema.parse({ tl: 5, unknown: 1 })).toThrow();
  });
});

describe('borderRadius on frame ops', () => {
  it('parses frame.setProps with a scalar borderRadius', () => {
    const op = FrameSetPropsOpSchema.parse({ op: 'frame.setProps', id: 'f1', borderRadius: 5 });
    expect(op.borderRadius).toBe(5);
  });

  it('parses frame.create with an object borderRadius', () => {
    const op = FrameCreateOpSchema.parse({
      op: 'frame.create',
      parentId: 'p1',
      rect: { left: 0, top: 0, width: 10, height: 10 },
      borderRadius: { tl: 3, br: 3 },
    });
    expect(op.borderRadius).toEqual({ tl: 3, br: 3 });
  });
});

describe('shape on frame ops', () => {
  it('parses frame.setProps with shape ellipse', () => {
    const op = FrameSetPropsOpSchema.parse({ op: 'frame.setProps', id: 'f1', shape: 'ellipse' });
    expect(op.shape).toBe('ellipse');
  });

  it('parses frame.create with shape', () => {
    const op = FrameCreateOpSchema.parse({
      op: 'frame.create',
      parentId: 'p1',
      rect: { left: 0, top: 0, width: 10, height: 10 },
      shape: 'ellipse',
    });
    expect(op.shape).toBe('ellipse');
  });

  it('rejects unknown shape values', () => {
    expect(() => FrameSetPropsOpSchema.parse({ op: 'frame.setProps', id: 'f1', shape: 'hexagon' })).toThrow();
  });
});

describe('frame.align / frame.distribute ops', () => {
  it('parses frame.align and resolves target ids (frameIds + keyObjectId)', () => {
    const op = LayoutOpSchema.parse({
      op: 'frame.align',
      frameIds: ['f1', 'f2'],
      kind: 'left',
      reference: 'key-object',
      keyObjectId: 'f1',
    });
    expect(layoutOpTargetIds(op)).toEqual(['f1', 'f2', 'f1']);
  });

  it('parses frame.distribute with fixed spacing', () => {
    const op = FrameDistributeOpSchema.parse({
      op: 'frame.distribute',
      frameIds: ['f1', 'f2', 'f3'],
      kind: 'space-x',
      spacingMm: 5,
    });
    expect(op.spacingMm).toBe(5);
    expect(layoutOpTargetIds(op)).toEqual(['f1', 'f2', 'f3']);
  });

  it('parses frame.align with staticPolicy convert-absolute', () => {
    const op = FrameAlignOpSchema.parse({
      op: 'frame.align',
      frameIds: ['f1', 'f2'],
      kind: 'center-x',
      staticPolicy: 'convert-absolute',
    });
    expect(op.staticPolicy).toBe('convert-absolute');
  });

  it('rejects frame.distribute with fewer than 2 frameIds', () => {
    expect(() => LayoutOpSchema.parse({ op: 'frame.distribute', frameIds: ['f1'], kind: 'space-x' })).toThrow();
  });

  it('rejects invalid align kind', () => {
    expect(() => LayoutOpSchema.parse({ op: 'frame.align', frameIds: ['f1'], kind: 'bogus' })).toThrow();
  });
});

describe('footnote.setOptions hangingIndent', () => {
  it('accepts hangingIndent and keeps it optional', () => {
    const withFlag = LayoutOpSchema.parse({ op: 'footnote.setOptions', hangingIndent: true });
    expect(withFlag.op).toBe('footnote.setOptions');
    expect('hangingIndent' in withFlag && withFlag.hangingIndent).toBe(true);
    const withoutFlag = LayoutOpSchema.parse({ op: 'footnote.setOptions', restartEvery: 'page' });
    expect('hangingIndent' in withoutFlag).toBe(false);
  });

  it('accepts maxAreaPercent within 1..100 and rejects out-of-range values', () => {
    const valid = LayoutOpSchema.parse({ op: 'footnote.setOptions', maxAreaPercent: 35 });
    expect('maxAreaPercent' in valid && valid.maxAreaPercent).toBe(35);
    expect(() => LayoutOpSchema.parse({ op: 'footnote.setOptions', maxAreaPercent: 0 })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'footnote.setOptions', maxAreaPercent: 101 })).toThrow();
  });
});

describe('toc.setStyle InDesign parity fields', () => {
  it('parses new entryStyle / numberedParagraphs / runIn / includeBookDocuments fields', () => {
    const op = TocSetStyleOpSchema.parse({
      op: 'toc.setStyle',
      id: 'toc-1',
      name: '목차',
      title: '목차',
      entries: [
        {
          sourceStyleName: 'H1',
          level: 1,
          entryStyle: { type: 'sameAsSource' },
        },
        { sourceStyleName: 'H2', level: 2, entryStyle: { type: 'named', styleName: 'TocEntry' } },
      ],
      numberedParagraphs: 'includeNumbersOnly',
      runIn: true,
      includeBookDocuments: false,
    });
    const entry0 = op.entries[0];
    expect(entry0?.entryStyle).toEqual({ type: 'sameAsSource' });
    expect(op.numberedParagraphs).toBe('includeNumbersOnly');
    expect(op.runIn).toBe(true);
  });

  it('allows entryStyle omitted (paragraph style unspecified)', () => {
    const op = TocSetStyleOpSchema.parse({
      op: 'toc.setStyle',
      id: 'toc-1',
      name: '목차',
      title: '목차',
      entries: [{ sourceStyleName: 'H1', level: 1 }],
    });
    expect(op.entries[0]?.entryStyle).toBeUndefined();
  });

  it('rejects entry levels outside 1..9', () => {
    const base = { op: 'toc.setStyle', id: 'toc-1', name: '목차', title: '목차' };
    expect(() =>
      LayoutOpSchema.parse({ ...base, entries: [{ sourceStyleName: 'H1', level: 0 }] }),
    ).toThrow();
    expect(() =>
      LayoutOpSchema.parse({ ...base, entries: [{ sourceStyleName: 'H1', level: 10 }] }),
    ).toThrow();
  });

  it('rejects empty named entryStyle.styleName and invalid numberedParagraphs', () => {
    const base = { op: 'toc.setStyle', id: 'toc-1', name: '목차', title: '목차' };
    expect(() =>
      LayoutOpSchema.parse({
        ...base,
        entries: [{ sourceStyleName: 'H1', level: 1, entryStyle: { type: 'named', styleName: '' } }],
      }),
    ).toThrow();
    expect(() =>
      LayoutOpSchema.parse({
        ...base,
        entries: [{ sourceStyleName: 'H1', level: 1 }],
        numberedParagraphs: 'invalidOption',
      }),
    ).toThrow();
  });
});

describe('page.add', () => {
  it('parses a minimal page.add op with all options omitted', () => {
    const op = LayoutOpSchema.parse({ op: 'page.add' });
    expect(op).toEqual({ op: 'page.add' });
    expect(layoutOpTargetIds(op)).toEqual([]);
  });

  it('resolves anchorPageId as the target id when provided', () => {
    const op = LayoutOpSchema.parse({ op: 'page.add', anchorPageId: 'p1' });
    expect(layoutOpTargetIds(op)).toEqual(['p1']);
  });

  it('accepts count boundaries and rejects out-of-range counts', () => {
    expect(PageAddOpSchema.parse({ op: 'page.add', count: 1 }).count).toBe(1);
    expect(PageAddOpSchema.parse({ op: 'page.add', count: 100 }).count).toBe(100);
    expect(() => LayoutOpSchema.parse({ op: 'page.add', count: 0 })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'page.add', count: 101 })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'page.add', count: 1.5 })).toThrow();
  });

  it('rejects invalid position literals and empty ids', () => {
    expect(() => LayoutOpSchema.parse({ op: 'page.add', position: 'middle' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'page.add', anchorPageId: '' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'page.add', masterId: '' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'page.add', styleName: '' })).toThrow();
    expect(() => LayoutOpSchema.parse({ op: 'page.add', pageNumber: 0 })).toThrow();
  });

  it('accepts the full option set', () => {
    const op = LayoutOpSchema.parse({
      op: 'page.add',
      count: 3,
      position: 'before-active',
      anchorPageId: 'p2',
      pageNumber: 5,
      masterId: 'm-1',
      sectionName: '제2장',
      styleName: 'body',
    });
    expect(op).toMatchObject({
      op: 'page.add',
      count: 3,
      position: 'before-active',
      anchorPageId: 'p2',
      pageNumber: 5,
      masterId: 'm-1',
      sectionName: '제2장',
      styleName: 'body',
    });
  });
});
