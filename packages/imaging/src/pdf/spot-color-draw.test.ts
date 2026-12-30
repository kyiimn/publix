import { describe, it, expect } from 'vitest';
import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFDict,
  PDFArray,
  PDFContentStream,
  PDFRef,
  PDFBool,
  type PDFPage,
} from 'pdf-lib';
import { createPdfColorSpaceRegistry } from './spot-color-space.js';
import type { ResolvedPdfColor } from './spot-color-space.js';
import { emitFillColorOps, emitStrokeColorOps } from './pdf-units.js';
import { drawBackground } from './draw-background.js';
import { drawBorder } from './draw-border.js';
import { drawLine } from './draw-line.js';
import { drawTableBorderEdges } from './draw-table-border.js';
import { drawDiagonals } from './draw-diagonal.js';
import { drawTextDecorations } from './draw-text-decoration.js';
import { drawColumnRules } from './draw-column-rules.js';
import type { CMYKColor } from './draw-border.js';

const BLACK: CMYKColor = { c: 0, m: 0, y: 0, k: 255 };

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const SPOT: ResolvedPdfColor = {
  kind: 'separation',
  spotName: 'SpotGold',
  tint: 50,
  alternate: { model: 'cmyk', cmyk: { c: 0, m: 20, y: 90, k: 5 } },
  overprint: true,
  overprintMode: 1,
};

const REGISTRATION: ResolvedPdfColor = { kind: 'registration', tint: 100 };

const DEVICEN: ResolvedPdfColor = {
  kind: 'devicen',
  colorants: [
    { name: 'SpotA', type: 'spot', tint: 30, alternate: { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } },
    { name: 'SpotB', type: 'spot', tint: 70, alternate: { model: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 255 } } },
  ],
  overprint: true,
  overprintMode: 1,
};

const NONE: ResolvedPdfColor = { kind: 'none' };

/* ------------------------------------------------------------------ */
/* Inspection helpers                                                  */
/* ------------------------------------------------------------------ */

const makePage = async (): Promise<PDFPage> => {
  const doc = await PDFDocument.create();
  return doc.addPage([200, 200]);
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

const opNames = (page: PDFPage): string[] =>
  readPageOps(page).map((op) => op.split(' ').pop() ?? '');

const countOps = (page: PDFPage, name: string): number =>
  opNames(page).filter((n) => n === name).length;

const expectBalancedGraphicsState = (page: PDFPage): void => {
  expect(countOps(page, 'q')).toBeGreaterThan(0);
  expect(countOps(page, 'q')).toBe(countOps(page, 'Q'));
};

type ColorSpaceInfo = {
  key: string;
  kind: string;
  name?: string;
  names?: string[];
  array: PDFArray;
};

const readColorSpaces = (page: PDFPage): ColorSpaceInfo[] => {
  const resources = page.node.Resources();
  if (!resources) return [];
  const cs = resources.lookupMaybe(PDFName.of('ColorSpace'), PDFDict);
  if (!cs) return [];
  const out: ColorSpaceInfo[] = [];
  for (const [key, value] of cs.entries()) {
    if (!(value instanceof PDFRef)) continue;
    const array = page.doc.context.lookup(value, PDFArray);
    const kind = array.lookup(0, PDFName).decodeText();
    const info: ColorSpaceInfo = { key: key.decodeText(), kind, array };
    if (kind === 'Separation') {
      info.name = Buffer.from(array.lookup(1, PDFName).asBytes()).toString('utf8');
    } else if (kind === 'DeviceN') {
      info.names = array
        .lookup(1, PDFArray)
        .asArray()
        .map((n) => Buffer.from((n as PDFName).asBytes()).toString('utf8'));
    }
    out.push(info);
  }
  return out;
};

const findSeparation = (page: PDFPage, name: string): ColorSpaceInfo | undefined =>
  readColorSpaces(page).find((c) => c.kind === 'Separation' && c.name === name);

const findDeviceN = (page: PDFPage): ColorSpaceInfo | undefined =>
  readColorSpaces(page).find((c) => c.kind === 'DeviceN');

type ExtGStateValues = { ca?: number; CA?: number; op?: boolean; OP?: boolean; OPM?: number };

const readExtGStates = (page: PDFPage): ExtGStateValues[] => {
  const gs = page.node.normalizedEntries().ExtGState;
  return gs.entries().map(([, value]) => {
    const result: ExtGStateValues = {};
    if (value instanceof PDFDict) {
      const ca = value.get(PDFName.of('ca'));
      const CA = value.get(PDFName.of('CA'));
      const op = value.get(PDFName.of('op'));
      const OP = value.get(PDFName.of('OP'));
      const OPM = value.get(PDFName.of('OPM'));
      if (ca instanceof PDFNumber) result.ca = ca.asNumber();
      if (CA instanceof PDFNumber) result.CA = CA.asNumber();
      if (op instanceof PDFBool) result.op = op.asBoolean();
      if (OP instanceof PDFBool) result.OP = OP.asBoolean();
      if (OPM instanceof PDFNumber) result.OPM = OPM.asNumber();
    }
    return result;
  });
};

/* ------------------------------------------------------------------ */
/* emitFillColorOps / emitStrokeColorOps                               */
/* ------------------------------------------------------------------ */

describe('emitFillColorOps / emitStrokeColorOps', () => {
  it('emits paper as 0 0 0 0 k / K', async () => {
    const page = await makePage();
    const fill = emitFillColorOps(page, { kind: 'paper' });
    expect(fill).not.toBeNull();
    page.pushOperators(...(fill ?? []));
    expect(readPageOps(page).join('\n')).toContain('0 0 0 0 k');

    const page2 = await makePage();
    const stroke = emitStrokeColorOps(page2, { kind: 'paper' });
    expect(stroke).not.toBeNull();
    page2.pushOperators(...(stroke ?? []));
    expect(readPageOps(page2).join('\n')).toContain('0 0 0 0 K');
  });

  it('emits cmyk as legacy k / K', async () => {
    const page = await makePage();
    const fill = emitFillColorOps(page, { kind: 'cmyk', cmyk: BLACK });
    expect(fill).not.toBeNull();
    page.pushOperators(...(fill ?? []));
    expect(readPageOps(page).join('\n')).toContain('0 0 0 1 k');

    const page2 = await makePage();
    const stroke = emitStrokeColorOps(page2, { kind: 'cmyk', cmyk: BLACK });
    expect(stroke).not.toBeNull();
    page2.pushOperators(...(stroke ?? []));
    expect(readPageOps(page2).join('\n')).toContain('0 0 0 1 K');
  });

  it('returns null for none', async () => {
    const page = await makePage();
    expect(emitFillColorOps(page, { kind: 'none' })).toBeNull();
    expect(emitStrokeColorOps(page, { kind: 'none' })).toBeNull();
  });

  it('throws for spot kinds without a registry', async () => {
    const page = await makePage();
    expect(() => emitFillColorOps(page, REGISTRATION)).toThrow('registry');
    expect(() =>
      emitFillColorOps(page, {
        kind: 'separation',
        spotName: 'SpotGold',
        tint: 50,
        alternate: { model: 'cmyk', cmyk: { c: 0, m: 20, y: 90, k: 5 } },
      }),
    ).toThrow('registry');
    expect(() => emitStrokeColorOps(page, DEVICEN)).toThrow('registry');
  });

  it('registration emits cs + 1 scn and registers /Separation /All', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    const ops = emitFillColorOps(page, REGISTRATION, registry);
    expect(ops).not.toBeNull();
    page.pushOperators(...(ops ?? []));
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' cs');
    expect(text).toContain('1 scn');
    const sep = findSeparation(page, 'All');
    expect(sep).toBeDefined();
    const c1 = sep?.array.lookup(3, PDFDict).lookup(PDFName.of('C1'), PDFArray);
    expect(c1?.asArray().map((v) => (v as PDFNumber).asNumber())).toEqual([1, 1, 1, 1]);
  });

  it('registration stroke emits CS + 1 SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    const ops = emitStrokeColorOps(page, REGISTRATION, registry);
    expect(ops).not.toBeNull();
    page.pushOperators(...(ops ?? []));
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' CS');
    expect(text).toContain('1 SCN');
  });

  it('separation emits cs + tint/100 scn with encoded name', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    const ops = emitFillColorOps(page, SPOT, registry);
    expect(ops).not.toBeNull();
    page.pushOperators(...(ops ?? []));
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' cs');
    expect(text).toContain('0.5 scn');
    const sep = findSeparation(page, 'SpotGold');
    expect(sep).toBeDefined();
    expect(sep?.array.lookup(2, PDFName).decodeText()).toBe('DeviceCMYK');
  });

  it('devicen emits cs + N tints scn and registers /DeviceN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    const ops = emitFillColorOps(page, DEVICEN, registry);
    expect(ops).not.toBeNull();
    page.pushOperators(...(ops ?? []));
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' cs');
    expect(text).toContain('0.3 0.7 scn');
    const dev = findDeviceN(page);
    expect(dev).toBeDefined();
    expect(dev?.names).toEqual(['SpotA', 'SpotB']);
  });

  it('clamps tint: finite→[0,100], non-finite→0', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    const ops = emitFillColorOps(
      page,
      { kind: 'registration', tint: 250 },
      registry,
    );
    page.pushOperators(...(ops ?? []));
    expect(readPageOps(page).join('\n')).toContain('1 scn');

    const page2 = await makePage();
    const registry2 = createPdfColorSpaceRegistry(page2);
    const ops2 = emitFillColorOps(
      page2,
      { kind: 'registration', tint: Number.NaN },
      registry2,
    );
    page2.pushOperators(...(ops2 ?? []));
    expect(readPageOps(page2).join('\n')).toContain('0 scn');
  });

  it('devicen throws on empty colorants', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    expect(() =>
      emitFillColorOps(page, { kind: 'devicen', colorants: [] }, registry),
    ).toThrow('at least one colourant');
  });
});

/* ------------------------------------------------------------------ */
/* drawBackground (fill-only)                                          */
/* ------------------------------------------------------------------ */

describe('drawBackground — spot/overprint/opacity', () => {
  it('spot + overprint + OPM 1 emits cs/scn + gs + balanced q/Q + /Separation', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawBackground(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      resolvedColor: SPOT,
      colorRegistry: registry,
    });
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' cs');
    expect(text).toContain('0.5 scn');
    expect(text).toContain('gs');
    expectBalancedGraphicsState(page);
    expect(findSeparation(page, 'SpotGold')).toBeDefined();
    expect(readExtGStates(page)).toContainEqual({ op: true, OPM: 1 });
  });

  it('registration emits /Separation /All + 1 scn', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawBackground(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      resolvedColor: REGISTRATION,
      colorRegistry: registry,
    });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('1 scn');
    expect(findSeparation(page, 'All')).toBeDefined();
  });

  it('devicen emits /DeviceN + N tints scn', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawBackground(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      resolvedColor: DEVICEN,
      colorRegistry: registry,
    });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0.3 0.7 scn');
    expect(findDeviceN(page)?.names).toEqual(['SpotA', 'SpotB']);
  });

  it('none emits no draw operators', async () => {
    const page = await makePage();
    drawBackground(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      resolvedColor: NONE,
    });
    expect(readPageOps(page)).toEqual([]);
  });

  it('opacity < 1 on plain cmyk uses shared ExtGState ca', async () => {
    const page = await makePage();
    drawBackground(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      opacity: 0.5,
    });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('gs');
    expect(text).toContain('0 0 0 1 k');
    expect(readExtGStates(page)).toContainEqual({ ca: 0.5 });
  });

  it('legacy plain cmyk opaque emits old colour and no gs', async () => {
    const page = await makePage();
    drawBackground(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
    });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0 0 0 1 k');
    expect(text).not.toContain('gs');
    expect(text).not.toContain('scn');
    expect(text).not.toContain('cs');
  });
});

/* ------------------------------------------------------------------ */
/* drawBorder (stroke / ring fill)                                     */
/* ------------------------------------------------------------------ */

describe('drawBorder — spot/overprint/opacity', () => {
  const base = {
    color: BLACK,
    rect: { x: 10, y: 10, width: 50, height: 30 },
    style: 'solid' as const,
    width: { top: 1, bottom: 1, left: 1, right: 1 },
  };

  it('spot + overprint + OPM 1 emits CS/SCN + gs + balanced q/Q + /Separation', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawBorder(page, { ...base, resolvedColor: SPOT, colorRegistry: registry });
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' CS');
    expect(text).toContain('0.5 SCN');
    expect(text).toContain('gs');
    expectBalancedGraphicsState(page);
    expect(findSeparation(page, 'SpotGold')).toBeDefined();
  });

  it('registration emits /Separation /All + 1 SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawBorder(page, { ...base, resolvedColor: REGISTRATION, colorRegistry: registry });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('1 SCN');
    expect(findSeparation(page, 'All')).toBeDefined();
  });

  it('devicen emits /DeviceN + N tints SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawBorder(page, { ...base, resolvedColor: DEVICEN, colorRegistry: registry });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0.3 0.7 SCN');
    expect(findDeviceN(page)?.names).toEqual(['SpotA', 'SpotB']);
  });

  it('none emits no draw operators', async () => {
    const page = await makePage();
    drawBorder(page, { ...base, resolvedColor: NONE });
    expect(readPageOps(page)).toEqual([]);
  });

  it('opacity < 1 on plain cmyk uses shared ExtGState ca/CA', async () => {
    const page = await makePage();
    drawBorder(page, { ...base, opacity: 0.5 });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('gs');
    expect(text).toContain('0 0 0 1 K');
    expect(readExtGStates(page)).toContainEqual({ ca: 0.5, CA: 0.5 });
  });

  it('legacy plain cmyk opaque emits old colour and no gs', async () => {
    const page = await makePage();
    drawBorder(page, { ...base });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0 0 0 1 K');
    expect(text).not.toContain('gs');
    expect(text).not.toContain('SCN');
    expect(text).not.toContain('CS');
  });

  it('rounded spot border fills the ring with cs/scn even-odd', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawBorder(page, {
      ...base,
      width: { top: 1, bottom: 2, left: 3, right: 4 },
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
      resolvedColor: SPOT,
      colorRegistry: registry,
    });
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' cs');
    expect(text).toContain('0.5 scn');
    expect(text).toContain('f*');
    expectBalancedGraphicsState(page);
  });
});

/* ------------------------------------------------------------------ */
/* drawLine (stroke + arrow fills)                                     */
/* ------------------------------------------------------------------ */

describe('drawLine — spot/overprint/opacity', () => {
  const base = {
    color: BLACK,
    rect: { x: 10, y: 20, width: 50, height: 1 },
    strokeWidth: 1,
    strokeStyle: 'solid' as const,
    lineCap: 'round' as const,
    startArrow: 'none' as const,
    endArrow: 'none' as const,
    arrowScale: 1,
  };

  it('spot + overprint + OPM 1 emits CS/SCN + gs + balanced q/Q + /Separation', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawLine(page, { ...base, resolvedColor: SPOT, colorRegistry: registry });
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' CS');
    expect(text).toContain('0.5 SCN');
    expect(text).toContain('gs');
    expectBalancedGraphicsState(page);
    expect(findSeparation(page, 'SpotGold')).toBeDefined();
  });

  it('registration emits /Separation /All + 1 SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawLine(page, { ...base, resolvedColor: REGISTRATION, colorRegistry: registry });
    expect(readPageOps(page).join('\n')).toContain('1 SCN');
  });

  it('devicen emits /DeviceN + N tints SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawLine(page, { ...base, resolvedColor: DEVICEN, colorRegistry: registry });
    expect(readPageOps(page).join('\n')).toContain('0.3 0.7 SCN');
  });

  it('none emits no draw operators', async () => {
    const page = await makePage();
    drawLine(page, { ...base, resolvedColor: NONE });
    expect(readPageOps(page)).toEqual([]);
  });

  it('opacity < 1 on plain cmyk uses shared ExtGState ca/CA', async () => {
    const page = await makePage();
    drawLine(page, { ...base, opacity: 0.5 });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('gs');
    expect(text).toContain('0 0 0 1 K');
    expect(readExtGStates(page)).toContainEqual({ ca: 0.5, CA: 0.5 });
  });

  it('legacy plain cmyk opaque emits old colour and no gs', async () => {
    const page = await makePage();
    drawLine(page, { ...base });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0 0 0 1 K');
    expect(text).not.toContain('gs');
    expect(text).not.toContain('SCN');
  });
});

/* ------------------------------------------------------------------ */
/* drawTableBorderEdges (stroke)                                       */
/* ------------------------------------------------------------------ */

describe('drawTableBorderEdges — spot/overprint/opacity', () => {
  const edge = (resolvedColor?: ResolvedPdfColor) => ({
    direction: 'horizontal' as const,
    x: 10,
    y: 20,
    length: 30,
    width: 1,
    color: BLACK,
    style: 'solid' as const,
    lineIndex: 1,
    ...(resolvedColor !== undefined && { resolvedColor }),
  });

  it('spot + overprint + OPM 1 emits CS/SCN + gs + balanced q/Q + /Separation', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawTableBorderEdges(page, {
      rowCount: 3,
      colCount: 3,
      edges: [edge(SPOT)],
      colorRegistry: registry,
    });
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' CS');
    expect(text).toContain('0.5 SCN');
    expect(text).toContain('gs');
    expectBalancedGraphicsState(page);
    expect(findSeparation(page, 'SpotGold')).toBeDefined();
  });

  it('registration emits /Separation /All + 1 SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawTableBorderEdges(page, {
      rowCount: 3,
      colCount: 3,
      edges: [edge(REGISTRATION)],
      colorRegistry: registry,
    });
    expect(readPageOps(page).join('\n')).toContain('1 SCN');
  });

  it('devicen emits /DeviceN + N tints SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawTableBorderEdges(page, {
      rowCount: 3,
      colCount: 3,
      edges: [edge(DEVICEN)],
      colorRegistry: registry,
    });
    expect(readPageOps(page).join('\n')).toContain('0.3 0.7 SCN');
  });

  it('none edge is skipped', async () => {
    const page = await makePage();
    drawTableBorderEdges(page, { rowCount: 3, colCount: 3, edges: [edge(NONE)] });
    expect(readPageOps(page)).toEqual([]);
  });

  it('opacity < 1 on plain cmyk uses shared ExtGState ca/CA', async () => {
    const page = await makePage();
    drawTableBorderEdges(page, { rowCount: 3, colCount: 3, edges: [edge()], opacity: 0.5 });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('gs');
    expect(text).toContain('0 0 0 1 K');
    expect(readExtGStates(page)).toContainEqual({ ca: 0.5, CA: 0.5 });
  });

  it('legacy plain cmyk opaque emits old colour and no gs', async () => {
    const page = await makePage();
    drawTableBorderEdges(page, { rowCount: 3, colCount: 3, edges: [edge()] });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0 0 0 1 K');
    expect(text).not.toContain('gs');
    expect(text).not.toContain('SCN');
  });
});

/* ------------------------------------------------------------------ */
/* drawDiagonals (stroke)                                              */
/* ------------------------------------------------------------------ */

describe('drawDiagonals — spot/overprint/opacity', () => {
  const diag = (resolvedColor?: ResolvedPdfColor) => ({
    direction: 'tl-br' as const,
    x1: 10,
    y1: 20,
    x2: 90,
    y2: 80,
    width: 1,
    color: BLACK,
    ...(resolvedColor !== undefined && { resolvedColor }),
  });

  it('spot + overprint + OPM 1 emits CS/SCN + gs + balanced q/Q + /Separation', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawDiagonals(page, { diagonals: [diag(SPOT)], colorRegistry: registry });
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' CS');
    expect(text).toContain('0.5 SCN');
    expect(text).toContain('gs');
    expectBalancedGraphicsState(page);
    expect(findSeparation(page, 'SpotGold')).toBeDefined();
  });

  it('registration emits /Separation /All + 1 SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawDiagonals(page, { diagonals: [diag(REGISTRATION)], colorRegistry: registry });
    expect(readPageOps(page).join('\n')).toContain('1 SCN');
  });

  it('devicen emits /DeviceN + N tints SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawDiagonals(page, { diagonals: [diag(DEVICEN)], colorRegistry: registry });
    expect(readPageOps(page).join('\n')).toContain('0.3 0.7 SCN');
  });

  it('none diagonal is skipped', async () => {
    const page = await makePage();
    drawDiagonals(page, { diagonals: [diag(NONE)] });
    expect(readPageOps(page)).toEqual([]);
  });

  it('opacity < 1 on plain cmyk uses shared ExtGState ca/CA', async () => {
    const page = await makePage();
    drawDiagonals(page, { diagonals: [diag()], opacity: 0.5 });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('gs');
    expect(text).toContain('0 0 0 1 K');
    expect(readExtGStates(page)).toContainEqual({ ca: 0.5, CA: 0.5 });
  });

  it('legacy plain cmyk opaque emits old colour and no gs', async () => {
    const page = await makePage();
    drawDiagonals(page, { diagonals: [diag()] });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0 0 0 1 K');
    expect(text).not.toContain('gs');
    expect(text).not.toContain('SCN');
  });
});

/* ------------------------------------------------------------------ */
/* drawTextDecorations (fill)                                          */
/* ------------------------------------------------------------------ */

describe('drawTextDecorations — spot/overprint/opacity', () => {
  const deco = (resolvedColor?: ResolvedPdfColor) => ({
    kind: 'underline' as const,
    x: 10,
    y: 20,
    width: 30,
    height: 0.2,
    color: BLACK,
    ...(resolvedColor !== undefined && { resolvedColor }),
  });

  it('spot + overprint + OPM 1 emits cs/scn + gs + balanced q/Q + /Separation', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawTextDecorations(page, { decorations: [deco(SPOT)], colorRegistry: registry });
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' cs');
    expect(text).toContain('0.5 scn');
    expect(text).toContain('gs');
    expectBalancedGraphicsState(page);
    expect(findSeparation(page, 'SpotGold')).toBeDefined();
  });

  it('registration emits /Separation /All + 1 scn', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawTextDecorations(page, { decorations: [deco(REGISTRATION)], colorRegistry: registry });
    expect(readPageOps(page).join('\n')).toContain('1 scn');
  });

  it('devicen emits /DeviceN + N tints scn', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawTextDecorations(page, { decorations: [deco(DEVICEN)], colorRegistry: registry });
    expect(readPageOps(page).join('\n')).toContain('0.3 0.7 scn');
  });

  it('none decoration is skipped', async () => {
    const page = await makePage();
    drawTextDecorations(page, { decorations: [deco(NONE)] });
    expect(readPageOps(page)).toEqual([]);
  });

  it('opacity < 1 on plain cmyk uses fill-only ExtGState /ca (P37-T16)', async () => {
    const page = await makePage();
    drawTextDecorations(page, { decorations: [deco()], opacity: 0.5 });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('gs');
    expect(text).toContain('0 0 0 1 k');
    expect(readExtGStates(page)).toEqual([{ ca: 0.5 }]);
  });

  it('legacy plain cmyk opaque emits old colour and no gs', async () => {
    const page = await makePage();
    drawTextDecorations(page, { decorations: [deco()] });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0 0 0 1 k');
    expect(text).not.toContain('gs');
    expect(text).not.toContain('scn');
  });
});

/* ------------------------------------------------------------------ */
/* drawColumnRules (stroke)                                            */
/* ------------------------------------------------------------------ */

describe('drawColumnRules — spot/overprint/opacity', () => {
  const rule = (resolvedColor?: ResolvedPdfColor) => ({
    x: 10,
    y1: 20,
    y2: 60,
    width: 1,
    color: BLACK,
    style: 'solid' as const,
    ...(resolvedColor !== undefined && { resolvedColor }),
  });

  it('spot + overprint + OPM 1 emits CS/SCN + gs + balanced q/Q + /Separation', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawColumnRules(page, { rules: [rule(SPOT)], colorRegistry: registry });
    const text = readPageOps(page).join('\n');
    expect(text).toContain(' CS');
    expect(text).toContain('0.5 SCN');
    expect(text).toContain('gs');
    expectBalancedGraphicsState(page);
    expect(findSeparation(page, 'SpotGold')).toBeDefined();
  });

  it('registration emits /Separation /All + 1 SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawColumnRules(page, { rules: [rule(REGISTRATION)], colorRegistry: registry });
    expect(readPageOps(page).join('\n')).toContain('1 SCN');
  });

  it('devicen emits /DeviceN + N tints SCN', async () => {
    const page = await makePage();
    const registry = createPdfColorSpaceRegistry(page);
    drawColumnRules(page, { rules: [rule(DEVICEN)], colorRegistry: registry });
    expect(readPageOps(page).join('\n')).toContain('0.3 0.7 SCN');
  });

  it('none rule is skipped', async () => {
    const page = await makePage();
    drawColumnRules(page, { rules: [rule(NONE)] });
    expect(readPageOps(page)).toEqual([]);
  });

  it('opacity < 1 on plain cmyk uses shared ExtGState ca/CA', async () => {
    const page = await makePage();
    drawColumnRules(page, { rules: [rule()], opacity: 0.5 });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('gs');
    expect(text).toContain('0 0 0 1 K');
    expect(readExtGStates(page)).toContainEqual({ ca: 0.5, CA: 0.5 });
  });

  it('legacy plain cmyk opaque emits old colour and no gs', async () => {
    const page = await makePage();
    drawColumnRules(page, { rules: [rule()] });
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0 0 0 1 K');
    expect(text).not.toContain('gs');
    expect(text).not.toContain('SCN');
  });
});

describe('cmyk with overprint=false emits explicit knockout ExtGState (WU-10-12)', () => {
  const CMYK_NO_OVERPRINT: ResolvedPdfColor = {
    kind: 'cmyk',
    cmyk: BLACK,
    overprint: false,
    overprintMode: 1,
  };

  it('emits explicit /op false or /OP false ExtGState while preserving colour/path ops across six draw helpers', async () => {
    const pairs: Array<{ name: string; legacy: () => Promise<PDFPage>; withSpec: () => Promise<PDFPage> }> = [
      {
        name: 'background',
        legacy: async () => {
          const page = await makePage();
          drawBackground(page, { color: BLACK, rect: { x: 10, y: 10, width: 50, height: 30 } });
          return page;
        },
        withSpec: async () => {
          const page = await makePage();
          drawBackground(page, {
            color: BLACK,
            rect: { x: 10, y: 10, width: 50, height: 30 },
            resolvedColor: CMYK_NO_OVERPRINT,
          });
          return page;
        },
      },
      {
        name: 'border',
        legacy: async () => {
          const page = await makePage();
          drawBorder(page, {
            color: BLACK,
            rect: { x: 10, y: 10, width: 50, height: 30 },
            style: 'solid',
            width: { top: 1, bottom: 1, left: 1, right: 1 },
          });
          return page;
        },
        withSpec: async () => {
          const page = await makePage();
          drawBorder(page, {
            color: BLACK,
            rect: { x: 10, y: 10, width: 50, height: 30 },
            style: 'solid',
            width: { top: 1, bottom: 1, left: 1, right: 1 },
            resolvedColor: CMYK_NO_OVERPRINT,
          });
          return page;
        },
      },
      {
        name: 'column-rules',
        legacy: async () => {
          const page = await makePage();
          drawColumnRules(page, {
            rules: [{ x: 10, y1: 20, y2: 60, width: 1, color: BLACK, style: 'solid' }],
          });
          return page;
        },
        withSpec: async () => {
          const page = await makePage();
          drawColumnRules(page, {
            rules: [{ x: 10, y1: 20, y2: 60, width: 1, color: BLACK, style: 'solid', resolvedColor: CMYK_NO_OVERPRINT }],
          });
          return page;
        },
      },
      {
        name: 'diagonal',
        legacy: async () => {
          const page = await makePage();
          drawDiagonals(page, {
            diagonals: [{ direction: 'tl-br', x1: 10, y1: 20, x2: 90, y2: 80, width: 1, color: BLACK }],
          });
          return page;
        },
        withSpec: async () => {
          const page = await makePage();
          drawDiagonals(page, {
            diagonals: [{ direction: 'tl-br', x1: 10, y1: 20, x2: 90, y2: 80, width: 1, color: BLACK, resolvedColor: CMYK_NO_OVERPRINT }],
          });
          return page;
        },
      },
      {
        name: 'table-border',
        legacy: async () => {
          const page = await makePage();
          drawTableBorderEdges(page, {
            rowCount: 3,
            colCount: 3,
            edges: [{ direction: 'horizontal', x: 10, y: 20, length: 30, width: 1, color: BLACK, style: 'solid', lineIndex: 1 }],
          });
          return page;
        },
        withSpec: async () => {
          const page = await makePage();
          drawTableBorderEdges(page, {
            rowCount: 3,
            colCount: 3,
            edges: [{ direction: 'horizontal', x: 10, y: 20, length: 30, width: 1, color: BLACK, style: 'solid', lineIndex: 1, resolvedColor: CMYK_NO_OVERPRINT }],
          });
          return page;
        },
      },
      {
        name: 'text-decoration',
        legacy: async () => {
          const page = await makePage();
          drawTextDecorations(page, {
            decorations: [{ kind: 'underline', x: 10, y: 20, width: 30, height: 0.2, color: BLACK }],
          });
          return page;
        },
        withSpec: async () => {
          const page = await makePage();
          drawTextDecorations(page, {
            decorations: [{ kind: 'underline', x: 10, y: 20, width: 30, height: 0.2, color: BLACK, resolvedColor: CMYK_NO_OVERPRINT }],
          });
          return page;
        },
      },
    ];

    for (const pair of pairs) {
      const legacyPage = await pair.legacy();
      const specPage = await pair.withSpec();
      const extGStates = readExtGStates(specPage);
      expect(extGStates.length, pair.name).toBeGreaterThan(0);
      expect(extGStates.every((state) => state.op === false || state.OP === false), pair.name).toBe(true);
      const specOps = readPageOps(specPage);
      expect(specOps.some((line) => line.endsWith(' gs')), pair.name).toBe(true);
      const legacyColorOp = readPageOps(legacyPage).find((line) => line.endsWith(' k') || line.endsWith(' K'));
      expect(legacyColorOp, pair.name).toBeDefined();
      expect(specOps, pair.name).toContain(legacyColorOp);
    }
  });

  it('rejects opacity < 1 under pdfx1a directly and via PdfColorSpaceRegistry.profile across all 7 draw helpers (P38-T11)', async () => {
    const spot: ResolvedPdfColor = {
      kind: 'separation',
      spotName: 'PANTONE 185 C',
      tint: 1,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
    };
    const cases: Array<{
      name: string;
      run: (
        page: PDFPage,
        opts: {
          profile?: 'pdfx1a' | 'pdfx4';
          registry?: ReturnType<typeof createPdfColorSpaceRegistry>;
          opacity: number;
        },
      ) => void;
    }> = [
      {
        name: 'background',
        run: (page, opts) =>
          drawBackground(page, {
            color: BLACK,
            rect: { x: 10, y: 20, width: 30, height: 15 },
            opacity: opts.opacity,
            resolvedColor: spot,
            ...(opts.registry !== undefined && { colorRegistry: opts.registry }),
            ...(opts.profile !== undefined && { profile: opts.profile }),
          }),
      },
      {
        name: 'border',
        run: (page, opts) =>
          drawBorder(page, {
            color: BLACK,
            style: 'solid',
            width: { top: 1, right: 1, bottom: 1, left: 1 },
            rect: { x: 10, y: 20, width: 30, height: 15 },
            opacity: opts.opacity,
            resolvedColor: spot,
            ...(opts.registry !== undefined && { colorRegistry: opts.registry }),
            ...(opts.profile !== undefined && { profile: opts.profile }),
          }),
      },
      {
        name: 'column-rules',
        run: (page, opts) =>
          drawColumnRules(page, {
            rules: [{ x: 10, y1: 20, y2: 40, width: 0.5, color: BLACK, style: 'solid', resolvedColor: spot }],
            opacity: opts.opacity,
            ...(opts.registry !== undefined && { colorRegistry: opts.registry }),
            ...(opts.profile !== undefined && { profile: opts.profile }),
          }),
      },
      {
        name: 'diagonals',
        run: (page, opts) =>
          drawDiagonals(page, {
            diagonals: [{ direction: 'tl-br', x1: 0, y1: 0, x2: 10, y2: 10, width: 0.5, color: BLACK, resolvedColor: spot }],
            opacity: opts.opacity,
            ...(opts.registry !== undefined && { colorRegistry: opts.registry }),
            ...(opts.profile !== undefined && { profile: opts.profile }),
          }),
      },
      {
        name: 'line',
        run: (page, opts) =>
          drawLine(page, {
            rect: { x: 10, y: 20, width: 30, height: 0 },
            color: BLACK,
            strokeWidth: 1,
            strokeStyle: 'solid',
            lineCap: 'butt',
            startArrow: 'none',
            endArrow: 'none',
            arrowScale: 1,
            opacity: opts.opacity,
            resolvedColor: spot,
            ...(opts.registry !== undefined && { colorRegistry: opts.registry }),
            ...(opts.profile !== undefined && { profile: opts.profile }),
          }),
      },
      {
        name: 'table-border',
        run: (page, opts) =>
          drawTableBorderEdges(page, {
            rowCount: 3,
            colCount: 3,
            edges: [{ direction: 'horizontal', x: 10, y: 20, length: 30, width: 1, color: BLACK, style: 'solid', lineIndex: 1, resolvedColor: spot }],
            opacity: opts.opacity,
            ...(opts.registry !== undefined && { colorRegistry: opts.registry }),
            ...(opts.profile !== undefined && { profile: opts.profile }),
          }),
      },
      {
        name: 'text-decoration',
        run: (page, opts) =>
          drawTextDecorations(page, {
            decorations: [{ kind: 'underline', x: 10, y: 20, width: 30, height: 0.2, color: BLACK, resolvedColor: spot }],
            opacity: opts.opacity,
            ...(opts.registry !== undefined && { colorRegistry: opts.registry }),
            ...(opts.profile !== undefined && { profile: opts.profile }),
          }),
      },
    ];

    for (const c of cases) {
      const p1 = await makePage();
      const reg4 = createPdfColorSpaceRegistry(p1, { profile: 'pdfx4' });
      expect(() => c.run(p1, { registry: reg4, profile: 'pdfx1a', opacity: 0.5 }), `${c.name} direct`).toThrow(RangeError);
      const p2 = await makePage();
      const reg1a = createPdfColorSpaceRegistry(p2, { profile: 'pdfx1a' });
      expect(() => c.run(p2, { registry: reg1a, opacity: 0.5 }), `${c.name} registry`).toThrow(RangeError);
      const p3 = await makePage();
      const reg1aOk = createPdfColorSpaceRegistry(p3, { profile: 'pdfx1a' });
      expect(() => c.run(p3, { registry: reg1aOk, opacity: 1 }), `${c.name} opaque`).not.toThrow();
      const p4 = await makePage();
      const reg4Ok = createPdfColorSpaceRegistry(p4, { profile: 'pdfx4' });
      expect(() => c.run(p4, { registry: reg4Ok, opacity: 0.5 }), `${c.name} pdfx4`).not.toThrow();
      const p5 = await makePage();
      const reg1aInf = createPdfColorSpaceRegistry(p5, { profile: 'pdfx1a' });
      expect(() => c.run(p5, { registry: reg1aInf, opacity: Number.POSITIVE_INFINITY }), `${c.name} Infinity`).toThrow(RangeError);
    }
  });

  it('drawLine skips non-finite and sub-epsilon rotation operators (P41 / PDF-A1)', async () => {
    for (const rot of [Number.NaN, Number.POSITIVE_INFINITY, 1e-12]) {
      const page = await makePage();
      drawLine(page, {
        rect: { x: 10, y: 20, width: 30, height: 0 },
        color: BLACK,
        strokeWidth: 1,
        strokeStyle: 'solid',
        lineCap: 'butt',
        startArrow: 'none',
        endArrow: 'none',
        arrowScale: 1,
        rotation: rot,
      });
      const text = readPageOps(page).join('\n');
      expect(text).not.toContain('NaN');
      expect(text).not.toContain('Infinity');
    }
  });
});
