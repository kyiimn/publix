import { describe, it, expect } from 'vitest';
import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFDict,
  PDFArray,
  PDFContentStream,
  type PDFPage,
} from 'pdf-lib';
import { buildOpacityGraphicsStateOperator } from './opacity-gs.js';

const makePage = async (): Promise<PDFPage> => {
  const doc = await PDFDocument.create();
  return doc.addPage([200, 200]);
};

type ExtGStateValues = { ca?: number; CA?: number };

const readExtGStates = (page: PDFPage): ExtGStateValues[] => {
  const gs = page.node.normalizedEntries().ExtGState;
  return gs.entries().map(([, value]) => {
    const result: ExtGStateValues = {};
    if (value instanceof PDFDict) {
      const ca = value.get(PDFName.of('ca'));
      const CA = value.get(PDFName.of('CA'));
      if (ca instanceof PDFNumber) result.ca = ca.asNumber();
      if (CA instanceof PDFNumber) result.CA = CA.asNumber();
    }
    return result;
  });
};

const readPageOps = (page: PDFPage): string[] => {
  const contents = page.node.Contents();
  if (!contents) return [];
  const streams: PDFContentStream[] = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      const el = contents.lookup(i);
      if (el instanceof PDFContentStream) streams.push(el);
    }
  } else if (contents instanceof PDFContentStream) {
    streams.push(contents);
  }
  return streams
    .flatMap((s) => s.getContentsString().split('\n'))
    .map((l) => l.trim())
    .filter(Boolean);
};

describe('buildOpacityGraphicsStateOperator', () => {
  it('returns null for undefined, 1, and clamped-to-1 alpha', async () => {
    const page = await makePage();
    expect(buildOpacityGraphicsStateOperator(page, undefined)).toBeNull();
    expect(buildOpacityGraphicsStateOperator(page, 1)).toBeNull();
    expect(buildOpacityGraphicsStateOperator(page, 1.5)).toBeNull();
    expect(buildOpacityGraphicsStateOperator(page, Number.NaN)).toBeNull();
    expect(buildOpacityGraphicsStateOperator(page, Number.POSITIVE_INFINITY)).toBeNull();
    expect(readExtGStates(page)).toEqual([]);
  });

  it('emits a gs operator with /ca and /CA for a fractional alpha', async () => {
    const page = await makePage();
    const op = buildOpacityGraphicsStateOperator(page, 0.5);
    expect(op).not.toBeNull();
    if (op === null) throw new Error('expected opacity operator');
    page.pushOperators(op);
    expect(readPageOps(page).join('\n')).toContain('gs');
    const values = readExtGStates(page);
    expect(values).toEqual([{ ca: 0.5, CA: 0.5 }]);
  });

  it('uses a distinct stroke alpha when provided', async () => {
    const page = await makePage();
    const op = buildOpacityGraphicsStateOperator(page, 0.8, 0.3);
    expect(op).not.toBeNull();
    expect(readExtGStates(page)).toEqual([{ ca: 0.8, CA: 0.3 }]);
  });

  it('omits /ca when fill alpha is 1 but stroke alpha is fractional', async () => {
    const page = await makePage();
    const op = buildOpacityGraphicsStateOperator(page, 1, 0.4);
    expect(op).not.toBeNull();
    expect(readExtGStates(page)).toEqual([{ CA: 0.4 }]);
  });

  it('omits /CA when fill alpha is fractional but stroke alpha is 1', async () => {
    const page = await makePage();
    const op = buildOpacityGraphicsStateOperator(page, 0.4, 1);
    expect(op).not.toBeNull();
    expect(readExtGStates(page)).toEqual([{ ca: 0.4 }]);
  });

  it('clamps negative alpha to 0', async () => {
    const page = await makePage();
    const op = buildOpacityGraphicsStateOperator(page, -0.5);
    expect(op).not.toBeNull();
    expect(readExtGStates(page)).toEqual([{ ca: 0, CA: 0 }]);
  });

  it('creates a stable, reusable graphics-state name resolvable from the page', async () => {
    const page = await makePage();
    const op = buildOpacityGraphicsStateOperator(page, 0.25);
    expect(op).not.toBeNull();
    if (op === null) throw new Error('expected opacity operator');
    page.pushOperators(op);
    const gsLine = readPageOps(page).find((l) => l.endsWith(' gs'));
    expect(gsLine).toBeDefined();
    if (gsLine === undefined) throw new Error('expected gs operator line');
    const name = gsLine.trim().split(' ')[0]?.replace(/^\//, '');
    const gsDict = page.node.normalizedEntries().ExtGState;
    expect(gsDict.has(PDFName.of(name ?? ''))).toBe(true);
  });
});
