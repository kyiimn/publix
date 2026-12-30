import { describe, it, expect } from 'vitest';
import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFDict,
  PDFArray,
  PDFStream,
  PDFRef,
  type PDFPage,
} from 'pdf-lib';
import {
  encodePdfSpotName,
  buildDeviceNTintTransformPs,
  createPdfColorSpaceFactory,
  createPdfColorSpaceRegistry,
  type PdfSeparationDefinition,
} from './spot-color-space.js';

/* ------------------------------------------------------------------ */
/* Local decoder mirroring `decodePdfNameBytes` in `@publix/pdf-renderer`. */
/* ------------------------------------------------------------------ */

const hexVal = (ch: string): number => {
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 65 + 10;
  if (code >= 97 && code <= 102) return code - 97 + 10;
  return -1;
};

const decodeNameBytes = (raw: string): Buffer => {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charCodeAt(i);
    if (ch === 0x23 && i + 2 < raw.length) {
      const hi = hexVal(raw[i + 1] ?? '');
      const lo = hexVal(raw[i + 2] ?? '');
      if (hi >= 0 && lo >= 0) {
        bytes.push((hi << 4) | lo);
        i += 2;
        continue;
      }
    }
    bytes.push(ch & 0xff);
  }
  return Buffer.from(bytes);
};

/* ------------------------------------------------------------------ */
/* PostScript stack machine (numeric literals, index, mul, sub, roll, pop). */
/* ------------------------------------------------------------------ */

const runPsStackMachine = (program: string, initial: number[]): number[] => {
  const trimmed = program.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    throw new Error('Type 4 PS stream must be enclosed in { ... }');
  }
  const body = trimmed.slice(1, -1);
  const stack = [...initial];
  const pop = (): number => {
    const value = stack.pop();
    if (value === undefined) throw new Error('stack underflow');
    return value;
  };
  const tokens = body.split(/\s+/).filter((token) => token.length > 0);
  for (const token of tokens) {
    if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(token)) {
      stack.push(Number(token));
    } else if (token === 'index') {
      const n = pop();
      if (!Number.isInteger(n) || n < 0) throw new Error('bad index operand');
      const idx = stack.length - 1 - n;
      if (idx < 0) throw new Error('index out of range');
      stack.push(stack[idx] ?? 0);
    } else if (token === 'mul') {
      const b = pop();
      const a = pop();
      stack.push(a * b);
    } else if (token === 'sub') {
      const b = pop();
      const a = pop();
      stack.push(a - b);
    } else if (token === 'roll') {
      const j = pop();
      const n = pop();
      if (!Number.isInteger(n) || n <= 0 || n > stack.length) throw new Error('bad roll n');
      const slice = stack.splice(stack.length - n, n);
      const k = ((j % n) + n) % n;
      const rotated = k === 0 ? slice : slice.slice(n - k).concat(slice.slice(0, n - k));
      stack.push(...rotated);
    } else if (token === 'pop') {
      pop();
    } else {
      throw new Error(`unknown PS token: ${token}`);
    }
  }
  return stack;
};

/** Subtractive reference: 1 - Πᵢ (1 - tᵢ·wᵢₖ). */
const expectedChannel = (tints: number[], weights: number[][], k: number): number => {
  let prod = 1;
  for (let i = 0; i < tints.length; i += 1) {
    prod *= 1 - (tints[i] ?? 0) * (weights[i]?.[k] ?? 0);
  }
  return 1 - prod;
};

const weightsFor = (n: number): Array<[number, number, number, number]> => {
  const result: Array<[number, number, number, number]> = [];
  for (let i = 0; i < n; i += 1) {
    result.push([
      ((i * 37 + 13) % 256) / 255,
      ((i * 53 + 7) % 256) / 255,
      ((i * 71 + 29) % 256) / 255,
      ((i * 97 + 3) % 256) / 255,
    ]);
  }
  return result;
};

const tintCases = (n: number): number[][] => {
  const cases: number[][] = [
    new Array<number>(n).fill(0),
    new Array<number>(n).fill(1),
    new Array<number>(n).fill(0.5),
  ];
  const firstOne = new Array<number>(n).fill(0);
  firstOne[0] = 1;
  cases.push(firstOne);
  if (n >= 2) {
    const secondOne = new Array<number>(n).fill(0);
    secondOne[1] = 1;
    cases.push(secondOne);
  }
  cases.push(Array.from({ length: n }, (_, i) => (i % 3) * 0.25));
  return cases;
};

const CMYK_185: PdfSeparationDefinition = {
  spotName: 'PANTONE 185 C',
  alternate: { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } },
};

const LAB_DEF: PdfSeparationDefinition = {
  spotName: 'LabSpot',
  alternate: {
    model: 'lab',
    lab: { l: 50, a: 20, b: -30 },
    fallbackCmyk: { c: 10, m: 20, y: 30, k: 40 },
  },
};

describe('encodePdfSpotName', () => {
  it('encodes delimiters and non-printable bytes as uppercase #XX', () => {
    expect(encodePdfSpotName('PANTONE 185 C')).toBe('PANTONE#20185#20C');
    expect(encodePdfSpotName('a(b)#c')).toBe('a#28b#29#23c');
    expect(encodePdfSpotName('a/b')).toBe('a#2Fb');
    expect(encodePdfSpotName('50%')).toBe('50#25');
    expect(encodePdfSpotName('plainName')).toBe('plainName');
  });

  it('round-trips UTF-8 bytes and text with the PDF name decoder', () => {
    const names = [
      'PANTONE 185 C',
      '금색',
      'a b',
      '(paren)',
      'hash#tag',
      'slash/path',
      '50% tint',
      'A/B(C)#D',
      'Éclair',
      '日本語スポット',
    ];
    for (const name of names) {
      const encoded = encodePdfSpotName(name);
      expect(decodeNameBytes(encoded).equals(Buffer.from(name, 'utf8'))).toBe(true);
      expect(decodeNameBytes(encoded).toString('utf8')).toBe(name);
      // pdf-lib byte-level round-trip (what gets serialized and re-parsed).
      expect(Buffer.from(PDFName.of(encoded).asBytes()).equals(Buffer.from(name, 'utf8'))).toBe(true);
    }
  });
});

describe('buildDeviceNTintTransformPs', () => {
  it('throws on empty weights', () => {
    expect(() => buildDeviceNTintTransformPs([])).toThrow('at least one');
  });

  it('throws on non-finite weights', () => {
    expect(() => buildDeviceNTintTransformPs([[Number.NaN, 0, 0, 0]])).toThrow('finite');
    expect(() => buildDeviceNTintTransformPs([[0.5, Number.POSITIVE_INFINITY, 0, 0]])).toThrow('finite');
  });

  it('computes the subtractive formula for 2..6 channels', () => {
    for (let n = 2; n <= 6; n += 1) {
      const weights = weightsFor(n);
      const program = buildDeviceNTintTransformPs(weights);
      for (const tints of tintCases(n)) {
        const out = runPsStackMachine(program, tints);
        expect(out.length).toBe(4);
        for (let k = 0; k < 4; k += 1) {
          expect(out[k] ?? 0).toBeCloseTo(expectedChannel(tints, weights, k), 6);
        }
      }
    }
  });

  it('handles the single-channel (N=1) case', () => {
    const weights: Array<[number, number, number, number]> = [[0.5, 0.25, 0, 1]];
    const program = buildDeviceNTintTransformPs(weights);
    expect(program.startsWith('{\n')).toBe(true);
    expect(program.endsWith('\n}\n')).toBe(true);
    const out = runPsStackMachine(program, [0.3]);
    expect(out).toHaveLength(4);
    for (let k = 0; k < 4; k += 1) {
      expect(out[k] ?? 0).toBeCloseTo(expectedChannel([0.3], weights, k), 6);
    }
  });

  it('bounds fractional precision to <= 8 decimal digits for Ghostscript/RIP Type 4 compatibility', () => {
    const program = buildDeviceNTintTransformPs([
      [0, 20 / 255, 90 / 255, 5 / 255],
      [1, 0, 0, 0],
    ]);
    const numericTokens = program
      .slice(1, -1)
      .split(/\s+/)
      .filter((t) => /^-?(?:\d+\.?\d*|\.\d+)$/.test(t));
    expect(numericTokens.length).toBeGreaterThan(0);
    for (const token of numericTokens) {
      expect(token).not.toMatch(/[eE]/);
      const frac = token.includes('.') ? token.split('.')[1] ?? '' : '';
      expect(frac.length, `token "${token}" exceeds 8 fractional digits`).toBeLessThanOrEqual(8);
      expect(token.length, `token "${token}" too long for PDF Type 4 parser`).toBeLessThanOrEqual(11);
    }
  });

  it('normalizes -0 and sub-1e-8 weights to literal 0 without scientific notation', () => {
    const program = buildDeviceNTintTransformPs([[-0, 0, 1e-12, 1]]);
    expect(program).not.toContain('-0');
    const numericTokens = program
      .slice(1, -1)
      .split(/\s+/)
      .filter((t) => /^-?(?:\d+\.?\d*|\.\d+)$/.test(t));
    expect(numericTokens.length).toBeGreaterThan(0);
    expect(numericTokens.every((token) => !/[eE]/.test(token))).toBe(true);
    const out = runPsStackMachine(program, [1]);
    expect(out).toEqual([0, 0, 0, 1]);
  });
});

describe('createPdfColorSpaceFactory', () => {
  it('builds a CMYK Separation array with a normalized C1', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const ref = factory.getSeparationRef(CMYK_185);
    const array = doc.context.lookup(ref, PDFArray);
    expect(array.size()).toBe(4);
    expect(array.lookup(0, PDFName).decodeText()).toBe('Separation');
    expect(Buffer.from(array.lookup(1, PDFName).asBytes()).equals(Buffer.from('PANTONE 185 C', 'utf8'))).toBe(true);
    expect(array.lookup(2, PDFName).decodeText()).toBe('DeviceCMYK');

    const tint = array.lookup(3, PDFDict);
    expect(tint.get(PDFName.of('FunctionType'))).toBeInstanceOf(PDFNumber);
    const c1 = tint.lookup(PDFName.of('C1'), PDFArray);
    expect(c1.size()).toBe(4);
    expect(c1.lookup(0, PDFNumber).asNumber()).toBeCloseTo(0);
    expect(c1.lookup(1, PDFNumber).asNumber()).toBeCloseTo(91 / 255);
    expect(c1.lookup(2, PDFNumber).asNumber()).toBeCloseTo(76 / 255);
    expect(c1.lookup(3, PDFNumber).asNumber()).toBeCloseTo(0);
  });

  it('builds a Lab Separation array with the Lab alternate space', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const ref = factory.getSeparationRef(LAB_DEF);
    const array = doc.context.lookup(ref, PDFArray);
    expect(array.lookup(2, PDFArray).lookup(0, PDFName).decodeText()).toBe('Lab');

    const labParams = array.lookup(2, PDFArray).lookup(1, PDFDict);
    const wp = labParams.lookup(PDFName.of('WhitePoint'), PDFArray);
    expect(wp.asArray().map((v) => (v as PDFNumber).asNumber())).toEqual([0.96422, 1, 0.82521]);

    const tint = array.lookup(3, PDFDict);
    const c0 = tint.lookup(PDFName.of('C0'), PDFArray);
    const c1 = tint.lookup(PDFName.of('C1'), PDFArray);
    expect(c0.asArray().map((v) => (v as PDFNumber).asNumber())).toEqual([100, 0, 0]);
    expect(c1.asArray().map((v) => (v as PDFNumber).asNumber())).toEqual([50, 20, -30]);
  });

  it('shares refs for identical separations and throws on conflicts', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const a = factory.getSeparationRef(CMYK_185);
    const b = factory.getSeparationRef(CMYK_185);
    expect(a).toBe(b);

    expect(() =>
      factory.getSeparationRef({
        spotName: 'PANTONE 185 C',
        alternate: { model: 'cmyk', cmyk: { c: 1, m: 2, y: 3, k: 4 } },
      }),
    ).toThrow('Conflicting');

    // First explicit solidity=0.5 alongside undefined is allowed (not a conflict, P20-T12)
    factory.getSeparationRef({
      spotName: 'PANTONE 185 C',
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } },
      solidity: 0.5,
    });
    // Conflicting explicit solidity=0.9 throws
    expect(() =>
      factory.getSeparationRef({
        spotName: 'PANTONE 185 C',
        alternate: { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } },
        solidity: 0.9,
      }),
    ).toThrow('Conflicting');
  });

  it('builds a DeviceN array with NChannel attributes, Colorants refs, and Process', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;

    const sepRef = factory.getSeparationRef({ spotName: 'SpotA', alternate });

    const array = factory.getDeviceNArray({
      colorants: [
        { name: 'Cyan', type: 'process' },
        { name: 'SpotA', type: 'spot', alternate },
      ],
    });
    expect(array.size()).toBe(5);
    expect(array.lookup(0, PDFName).decodeText()).toBe('DeviceN');
    const names = array.lookup(1, PDFArray);
    expect(names.size()).toBe(2);
    expect(names.lookup(0, PDFName).decodeText()).toBe('Cyan');
    expect(Buffer.from(names.lookup(1, PDFName).asBytes()).equals(Buffer.from('SpotA', 'utf8'))).toBe(true);
    expect(array.lookup(2, PDFName).decodeText()).toBe('DeviceCMYK');

    const tintStream = array.lookup(3, PDFStream);
    expect(tintStream.dict.get(PDFName.of('FunctionType'))).toBeInstanceOf(PDFNumber);
    expect((tintStream.dict.get(PDFName.of('FunctionType')) as PDFNumber).asNumber()).toBe(4);
    expect(tintStream.dict.get(PDFName.of('Domain'))).toBeInstanceOf(PDFArray);
    expect((tintStream.dict.get(PDFName.of('Domain')) as PDFArray).size()).toBe(4);
    expect((tintStream.dict.get(PDFName.of('Range')) as PDFArray).size()).toBe(8);

    const attributes = array.lookup(4, PDFDict);
    expect(attributes.lookup(PDFName.of('Subtype'), PDFName).decodeText()).toBe('NChannel');

    const colorants = attributes.lookup(PDFName.of('Colorants'), PDFDict);
    const colorantRef = colorants.get(PDFName.of(encodePdfSpotName('SpotA')));
    expect(colorantRef).toBeInstanceOf(PDFRef);
    expect(colorantRef).toBe(sepRef);

    const process = attributes.lookup(PDFName.of('Process'), PDFDict);
    expect(process.lookup(PDFName.of('ColorSpace'), PDFName).decodeText()).toBe('DeviceCMYK');
    const components = process.lookup(PDFName.of('Components'), PDFArray);
    expect(components.size()).toBe(4);
    expect([0, 1, 2, 3].map((i) => components.lookup(i, PDFName).decodeText())).toEqual([
      'Cyan',
      'Magenta',
      'Yellow',
      'Black',
    ]);
  });

  it('emits canonical 4-component CMYK list in /Process /Components (Black + spot subset, ISO 32000-1 Table 72)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 255 } } as const;
    const array = factory.getDeviceNArray({
      colorants: [
        { name: 'Black', type: 'process' },
        { name: 'SpotA', type: 'spot', alternate },
      ],
    });
    const attributes = array.lookup(4, PDFDict);
    expect(attributes.lookup(PDFName.of('Subtype'), PDFName).decodeText()).toBe('NChannel');
    const process = attributes.lookup(PDFName.of('Process'), PDFDict);
    const components = process.lookup(PDFName.of('Components'), PDFArray);
    expect(components.size()).toBe(4);
    expect([0, 1, 2, 3].map((i) => components.lookup(i, PDFName).decodeText())).toEqual([
      'Cyan',
      'Magenta',
      'Yellow',
      'Black',
    ]);
    const colorants = attributes.lookup(PDFName.of('Colorants'), PDFDict);
    expect([...colorants.keys()].map((key) => key.decodeText())).toEqual(['SpotA']);
  });

  it('omits /Colorants for a process-only DeviceN color space', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const array = factory.getDeviceNArray({
      colorants: [
        { name: 'Cyan', type: 'process' },
        { name: 'Black', type: 'process' },
      ],
    });
    const attributes = array.lookup(4, PDFDict);
    expect(attributes.has(PDFName.of('Process'))).toBe(true);
    expect(attributes.has(PDFName.of('Colorants'))).toBe(false);
  });

  it('uses /Subtype /DeviceN and no /Process for spot-only DeviceN', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alternate = { model: 'cmyk', cmyk: { c: 10, m: 20, y: 30, k: 40 } } as const;
    const array = factory.getDeviceNArray({
      colorants: [{ name: 'SpotGold', type: 'spot', alternate }],
    });
    const attributes = array.lookup(4, PDFDict);
    expect(attributes.lookup(PDFName.of('Subtype'), PDFName).decodeText()).toBe('DeviceN');
    expect(attributes.has(PDFName.of('Process'))).toBe(false);
    expect(attributes.has(PDFName.of('MixingHints'))).toBe(false);
  });

  it('uses /Subtype /NChannel with MixingHints and no /Process for spot-only DeviceN', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alternate = { model: 'cmyk', cmyk: { c: 10, m: 20, y: 30, k: 40 } } as const;
    const array = factory.getDeviceNArray({
      colorants: [
        { name: 'SpotGold', type: 'spot', alternate },
        { name: 'SpotSilver', type: 'spot', alternate },
      ],
      printingOrder: ['SpotGold', 'SpotSilver'],
      solidities: { SpotGold: 0.5, SpotSilver: 0.7 },
    });
    const attributes = array.lookup(4, PDFDict);
    expect(attributes.lookup(PDFName.of('Subtype'), PDFName).decodeText()).toBe('NChannel');
    expect(attributes.has(PDFName.of('Process'))).toBe(false);
    const mixingHints = attributes.lookup(PDFName.of('MixingHints'), PDFDict);
    expect(mixingHints.lookup(PDFName.of('Solidities'), PDFDict).lookup(PDFName.of('SpotGold'), PDFNumber).asNumber()).toBe(0.5);

    const orderOnly = factory.getDeviceNArray({
      colorants: [
        { name: 'SpotGold', type: 'spot', alternate },
        { name: 'SpotSilver', type: 'spot', alternate },
      ],
      printingOrder: ['SpotGold', 'SpotSilver'],
    });
    const orderAttrs = orderOnly.lookup(4, PDFDict);
    expect(orderAttrs.lookup(PDFName.of('Subtype'), PDFName).decodeText()).toBe('NChannel');
    expect(orderAttrs.has(PDFName.of('Process'))).toBe(false);
    expect(orderAttrs.has(PDFName.of('MixingHints'))).toBe(true);
  });

  it('emits MixingHints without DotGain and applies definition-over-factory precedence', async () => {
    const doc = await PDFDocument.create();
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;
    const factory = createPdfColorSpaceFactory(doc, {
      printingOrder: ['SpotA'],
      solidities: { SpotA: 0.5 },
    });
    const array = factory.getDeviceNArray({
      colorants: [{ name: 'SpotA', type: 'spot', alternate }],
      printingOrder: ['SpotA', 'Other'],
      solidities: { SpotA: 1 },
    });
    const attributes = array.lookup(4, PDFDict);
    const mixingHints = attributes.lookup(PDFName.of('MixingHints'), PDFDict);
    expect(mixingHints.has(PDFName.of('DotGain'))).toBe(false);
    expect(mixingHints.has(PDFName.of('PrintingOrder'))).toBe(true);
    expect(mixingHints.has(PDFName.of('Solidities'))).toBe(true);
    const order = mixingHints.lookup(PDFName.of('PrintingOrder'), PDFArray);
    expect(order.lookup(0, PDFName).decodeText()).toBe('SpotA');
    expect(order.lookup(1, PDFName).decodeText()).toBe('Other');
    const solidities = mixingHints.lookup(PDFName.of('Solidities'), PDFDict);
    expect(solidities.lookup(PDFName.of('SpotA'), PDFNumber).asNumber()).toBe(1);
  });

  it('throws when a Lab spot colourant lacks resolved cmyk weights', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    expect(() =>
      factory.getDeviceNArray({
        colorants: [
          { name: 'LabOnly', type: 'spot', alternate: { model: 'lab', lab: { l: 50, a: 0, b: 0 }, fallbackCmyk: { c: 0, m: 0, y: 0, k: 0 } } },
        ],
      }),
    ).toThrow('resolved cmyk');
  });

  it('throws Table 73 error when Solidities lacks PrintingOrder (ISO 32000-1)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;
    expect(() => factory.getDeviceNArray({
      colorants: [{ name: 'SpotA', type: 'spot', alternate }],
      solidities: { SpotA: 0.5 },
    })).toThrow(/Solidities.*PrintingOrder/);
  });

  it('throws RangeError for out-of-range or non-finite solidities', async () => {
    const doc = await PDFDocument.create();
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;
    const colorants = [{ name: 'SpotA', type: 'spot' as const, alternate }];
    for (const invalid of [-0.1, 1.2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const factory = createPdfColorSpaceFactory(doc);
      expect(() => factory.getDeviceNArray({
        colorants,
        solidities: { SpotA: invalid },
      })).toThrow(RangeError);
    }
  });
});

describe('createPdfColorSpaceRegistry', () => {
  it('registers separations and reuses the same resource key', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page);
    const k1 = registry.registerSeparation(CMYK_185);
    const k2 = registry.registerSeparation(CMYK_185);
    expect(k1).toBe(k2);
    expect(k1.decodeText().startsWith('CS')).toBe(true);

    const csDict = page.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    expect(csDict).toBeDefined();
    expect(csDict?.has(k1)).toBe(true);
  });

  it('registers registration colour as /Separation /All with C1 [1 1 1 1]', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page);
    const key = registry.registerRegistration();
    const csDict = page.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    const ref = csDict?.get(key);
    expect(ref).toBeInstanceOf(PDFRef);
    const array = doc.context.lookup(ref as PDFRef, PDFArray);
    expect(Buffer.from(array.lookup(1, PDFName).asBytes()).equals(Buffer.from('All', 'utf8'))).toBe(true);
    const c1 = array.lookup(3, PDFDict).lookup(PDFName.of('C1'), PDFArray);
    expect(c1.asArray().map((v) => (v as PDFNumber).asNumber())).toEqual([1, 1, 1, 1]);
  });

  it('keeps DeviceN colorant refs identical to the standalone separation ref', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page);
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;

    const sepKey = registry.registerSeparation({ spotName: 'SpotA', alternate });
    const csDict = page.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    const sepRef = csDict?.get(sepKey);

    const devKey = registry.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', alternate }],
    });
    const devRef = csDict?.get(devKey);
    const devArray = doc.context.lookup(devRef as PDFRef, PDFArray);
    const colorantRef = devArray
      .lookup(4, PDFDict)
      .lookup(PDFName.of('Colorants'), PDFDict)
      .get(PDFName.of(encodePdfSpotName('SpotA')));

    expect(colorantRef).toBe(sepRef);
  });

  it('does not mutate inherited parent resources', async () => {
    const doc = await PDFDocument.create();
    const pageA = doc.addPage([200, 200]);
    const pageB = doc.addPage([200, 200]);
    // Force pageB to inherit pageA's resources by removing its own key.
    pageB.node.delete(PDFName.Resources);
    pageB.node.setParent(pageA.ref);

    const registry = createPdfColorSpaceRegistry(pageB);
    registry.registerSeparation(CMYK_185);

    // pageA must not gain the ColourSpace sub-dictionary.
    const resourcesA = pageA.node.Resources();
    expect(resourcesA?.has(PDFName.of('ColorSpace'))).toBe(false);
    // pageB now owns a local Resources with the ColourSpace entry.
    const resourcesB = pageB.node.Resources();
    expect(resourcesB?.has(PDFName.of('ColorSpace'))).toBe(true);
  });

  it('shares Separation PDFRefs across pages when given a shared factory and detects cross-page conflicts', async () => {
    const doc = await PDFDocument.create();
    const pageA = doc.addPage([200, 200]);
    const pageB = doc.addPage([200, 200]);
    const factory = createPdfColorSpaceFactory(doc);
    const regA = createPdfColorSpaceRegistry(pageA, { factory });
    const regB = createPdfColorSpaceRegistry(pageB, { factory });
    const keyA = regA.registerSeparation(CMYK_185);
    const keyB = regB.registerSeparation(CMYK_185);
    const csA = pageA.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    const csB = pageB.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    const refA = csA?.get(keyA);
    const refB = csB?.get(keyB);
    expect(refA).toBeInstanceOf(PDFRef);
    expect(refA).toBe(refB);
    expect(() => regB.registerSeparation({
      spotName: 'PANTONE 185 C',
      alternate: { model: 'cmyk', cmyk: { c: 1, m: 2, y: 3, k: 4 } },
    })).toThrow('Conflicting');
  });

  it('normalizes solidities key order in the DeviceN registry cache signature', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page);
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;
    const keyA = registry.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', alternate }],
      printingOrder: ['SpotA'],
      solidities: { SpotA: 0.5, SpotB: 0.7 },
    });
    const keyB = registry.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', alternate }],
      printingOrder: ['SpotA'],
      solidities: { SpotB: 0.7, SpotA: 0.5 },
    });
    expect(keyA).toBe(keyB);
  });

  it('normalizes CMYK and alternate property order in the DeviceN registry cache signature', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page);
    const keyA = registry.registerDeviceN({
      colorants: [{
        name: 'SpotA',
        type: 'spot',
        alternate: { model: 'cmyk', cmyk: { c: 0, m: 100, y: 0, k: 0 } },
        cmyk: { c: 0, m: 100, y: 0, k: 0 },
      }],
    });
    const keyB = registry.registerDeviceN({
      colorants: [{
        name: 'SpotA',
        type: 'spot',
        alternate: { model: 'cmyk', cmyk: { k: 0, y: 0, m: 100, c: 0 } },
        cmyk: { k: 0, y: 0, m: 100, c: 0 },
      }],
    });
    expect(keyA).toBe(keyB);
  });

  it('ignores top-level MixingHints in PDF/X-1a DeviceN registry cache signatures', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page, { profile: 'pdfx1a' });
    const colorants = [{
      name: 'SpotA',
      type: 'spot' as const,
      alternate: { model: 'cmyk' as const, cmyk: { c: 0, m: 100, y: 0, k: 0 } },
    }];
    const keyA = registry.registerDeviceN({
      colorants,
      printingOrder: ['SpotA'],
      solidities: { SpotA: 0.5 },
    });
    const keyB = registry.registerDeviceN({
      colorants,
      printingOrder: ['Cyan'],
      solidities: { SpotA: 0.9 },
    });
    expect(keyA).toBe(keyB);
  });
});

describe('createPdfColorSpaceFactory — PDF/X-1a profile', () => {
  it('emits only /Colorants for PDF/X-1a DeviceN and retains PDF 1.6 keys for PDF/X-4', async () => {
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;
    const colorants = [
      { name: 'Cyan', type: 'process' as const },
      { name: 'SpotA', type: 'spot' as const, alternate },
    ];
    const docX1a = await PDFDocument.create();
    const x1a = createPdfColorSpaceFactory(docX1a, {
      profile: 'pdfx1a',
      printingOrder: ['Cyan', 'SpotA'],
      solidities: { SpotA: 0.5 },
    });
    const x1aAttrs = x1a.getDeviceNArray({ colorants }).lookup(4, PDFDict);
    expect(x1aAttrs.has(PDFName.of('Colorants'))).toBe(true);
    expect(x1aAttrs.has(PDFName.of('Subtype'))).toBe(false);
    expect(x1aAttrs.has(PDFName.of('Process'))).toBe(false);
    expect(x1aAttrs.has(PDFName.of('MixingHints'))).toBe(false);

    const docX4 = await PDFDocument.create();
    const x4 = createPdfColorSpaceFactory(docX4, {
      printingOrder: ['Cyan', 'SpotA'],
      solidities: { SpotA: 0.5 },
    });
    const x4Attrs = x4.getDeviceNArray({ colorants }).lookup(4, PDFDict);
    expect(x4Attrs.lookup(PDFName.of('Subtype'), PDFName).decodeText()).toBe('NChannel');
    expect(x4Attrs.has(PDFName.of('Process'))).toBe(true);
    expect(x4Attrs.has(PDFName.of('MixingHints'))).toBe(true);
  });

  it('omits empty fifth Attributes element for PDF/X-1a process-only DeviceN', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc, { profile: 'pdfx1a' });
    const array = factory.getDeviceNArray({
      colorants: [{ name: 'Cyan', type: 'process' }, { name: 'Black', type: 'process' }],
    });
    expect(array.size()).toBe(4);
    expect(array.lookup(0, PDFName).decodeText()).toBe('DeviceN');
  });

  it('rejects a Lab Separation alternate in PDF/X-1a mode', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc, { profile: 'pdfx1a' });
    expect(() => factory.getSeparationRef(LAB_DEF)).toThrow(/PDF\/X-1a Separation alternate space cannot be Lab/);
  });

  it('rejects a registry profile that conflicts with a shared factory profile', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const factory = createPdfColorSpaceFactory(doc, { profile: 'pdfx4' });
    expect(() => createPdfColorSpaceRegistry(page, { factory, profile: 'pdfx1a' })).toThrow(
      'PdfColorSpaceRegistry profile "pdfx1a" does not match shared factory profile "pdfx4"',
    );
  });

  it('accepts a matching shared PDF/X-1a factory profile and emits only Colorants', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const factory = createPdfColorSpaceFactory(doc, {
      profile: 'pdfx1a',
      printingOrder: ['Cyan', 'SpotA'],
      solidities: { SpotA: 0.5 },
    });
    const registry = createPdfColorSpaceRegistry(page, { factory, profile: 'pdfx1a' });
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;
    const key = registry.registerDeviceN({
      colorants: [
        { name: 'Cyan', type: 'process' },
        { name: 'SpotA', type: 'spot', alternate },
      ],
    });
    const csDict = page.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    const ref = csDict?.get(key);
    expect(ref).toBeInstanceOf(PDFRef);
    const array = doc.context.lookup(ref as PDFRef, PDFArray);
    const attrs = array.lookup(4, PDFDict);
    expect(attrs.has(PDFName.of('Colorants'))).toBe(true);
    expect(attrs.has(PDFName.of('Subtype'))).toBe(false);
    expect(attrs.has(PDFName.of('Process'))).toBe(false);
    expect(attrs.has(PDFName.of('MixingHints'))).toBe(false);
  });
});

describe('WU-XP3-05/06 — registry override precedence, frozen defaults, and PDF/X-1a Lab alternate', () => {
  it('applies registry overrides over shared factory defaults and lets definition values override both', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const factory = createPdfColorSpaceFactory(doc, {
      printingOrder: ['Cyan', 'SpotA'],
      solidities: { SpotA: 0.5 },
    });
    const registry = createPdfColorSpaceRegistry(page, {
      factory,
      printingOrder: ['SpotA', 'Cyan'],
      solidities: { SpotA: 0.9 },
    });
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;
    const colorants = [
      { name: 'Cyan', type: 'process' as const },
      { name: 'SpotA', type: 'spot' as const, alternate },
    ];
    const csDict = () =>
      page.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    const attrsFor = (key: PDFName): PDFDict => {
      const array = doc.context.lookup(csDict()?.get(key) as PDFRef, PDFArray);
      return array.lookup(4, PDFDict);
    };

    const keyA = registry.registerDeviceN({ colorants });
    const hintsA = attrsFor(keyA).lookup(PDFName.of('MixingHints'), PDFDict);
    const orderA = hintsA.lookup(PDFName.of('PrintingOrder'), PDFArray);
    expect([0, 1].map((index) => orderA.lookup(index, PDFName).decodeText())).toEqual([
      'SpotA',
      'Cyan',
    ]);
    expect(
      hintsA.lookup(PDFName.of('Solidities'), PDFDict).lookup(PDFName.of('SpotA'), PDFNumber).asNumber(),
    ).toBe(0.9);

    // ISO 15930-7 §6.4.3.4: conflicting /PrintingOrder or /Solidities within one doc is rejected
    expect(() =>
      registry.registerDeviceN({
        colorants,
        printingOrder: ['Cyan', 'SpotA'],
        solidities: { SpotA: 0.1 },
      }),
    ).toThrow(/Conflicting \/PrintingOrder/);

    // On a fresh document, definition-level overrides beat registry/factory defaults
    const docB = await PDFDocument.create();
    const pageB = docB.addPage([100, 100]);
    const factoryB = createPdfColorSpaceFactory(docB, {
      printingOrder: ['SpotA', 'Cyan'],
      solidities: { SpotA: 0.9 },
    });
    const registryB = createPdfColorSpaceRegistry(pageB, { factory: factoryB });
    const keyB = registryB.registerDeviceN({
      colorants,
      printingOrder: ['Cyan', 'SpotA'],
      solidities: { SpotA: 0.1 },
    });
    const csDictB = pageB.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    const arrayB = docB.context.lookup(csDictB?.get(keyB) as PDFRef, PDFArray);
    const hintsB = arrayB.lookup(4, PDFDict).lookup(PDFName.of('MixingHints'), PDFDict);
    const orderB = hintsB.lookup(PDFName.of('PrintingOrder'), PDFArray);
    expect([0, 1].map((index) => orderB.lookup(index, PDFName).decodeText())).toEqual([
      'Cyan',
      'SpotA',
    ]);
    expect(
      hintsB.lookup(PDFName.of('Solidities'), PDFDict).lookup(PDFName.of('SpotA'), PDFNumber).asNumber(),
    ).toBe(0.1);
  });

  it('freezes factory defaultOptions and its nested collections', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc, {
      printingOrder: ['SpotA'],
      solidities: { SpotA: 0.5 },
      profile: 'pdfx4',
    });
    expect(Object.isFrozen(factory.defaultOptions)).toBe(true);
    expect(Object.isFrozen(factory.defaultOptions.printingOrder)).toBe(true);
    expect(Object.isFrozen(factory.defaultOptions.solidities)).toBe(true);
  });

  it('allows a Lab colorant with resolved cmyk to emit a DeviceCMYK Separation in PDF/X-1a DeviceN', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc, { profile: 'pdfx1a' });
    const array = factory.getDeviceNArray({
      colorants: [
        {
          name: 'SpotA',
          type: 'spot',
          alternate: { model: 'lab', lab: { l: 50, a: 20, b: 10 } },
          cmyk: { c: 0, m: 120, y: 80, k: 0 },
        },
      ],
    });
    const colorants = array.lookup(4, PDFDict).lookup(PDFName.of('Colorants'), PDFDict);
    const sepRef = colorants.get(PDFName.of(encodePdfSpotName('SpotA')));
    expect(sepRef).toBeInstanceOf(PDFRef);
    const sepArray = doc.context.lookup(sepRef as PDFRef, PDFArray);
    expect(sepArray.lookup(2, PDFName).decodeText()).toBe('DeviceCMYK');
  });
});

describe('WU-XP5-06 — PDF/X-1a signature/metadata gating and solidities normalization', () => {
  it('reuses the same PDF/X-1a resource key across solidity and inkType differences', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page, { profile: 'pdfx1a' });
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;
    const keyA = registry.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', alternate, solidity: 0.8 }],
    });
    const keyB = registry.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', alternate, solidity: 0.5 }],
    });
    const keyC = registry.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', alternate, inkType: 'transparent' }],
    });
    expect(keyA).toBe(keyB);
    expect(keyA).toBe(keyC);
  });

  it('treats empty and undefined solidities identically in pdfx4 cache signatures', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page);
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;
    const colorants = [{ name: 'SpotA', type: 'spot' as const, alternate }];
    const keyA = registry.registerDeviceN({ colorants, solidities: {} });
    const keyB = registry.registerDeviceN({ colorants, solidities: undefined });
    expect(keyA).toBe(keyB);
  });

  it('reuses the same PDF/X-1a resource key across Lab and CMYK alternate models with identical CMYK', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page, { profile: 'pdfx1a' });
    const keyA = registry.registerDeviceN({
      colorants: [{
        name: 'SpotA',
        type: 'spot',
        alternate: { model: 'lab', lab: { l: 50, a: 20, b: 10 } },
        cmyk: { c: 0, m: 120, y: 80, k: 0 },
      }],
    });
    const keyB = registry.registerDeviceN({
      colorants: [{
        name: 'SpotA',
        type: 'spot',
        alternate: { model: 'cmyk', cmyk: { c: 0, m: 120, y: 80, k: 0 } },
        cmyk: { c: 0, m: 120, y: 80, k: 0 },
      }],
    });
    expect(keyA).toBe(keyB);
  });

  it('keeps conflicting solidity detection in pdfx4', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page);
    const alternate = { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } as const;
    registry.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', alternate, solidity: 0.8 }],
    });
    expect(() => registry.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', alternate, solidity: 0.5 }],
    })).toThrow('Conflicting');
  });
});


it.each(['All', 'None'])('rejects the reserved DeviceN colourant %s', async (name) => {
  const doc = await PDFDocument.create();
  const factory = createPdfColorSpaceFactory(doc);
  expect(() => factory.getDeviceNArray({
    colorants: [{ name, type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 255 } } }],
  })).toThrow(/reserved/);
});

describe('Patch 15 WU-P15-11: spotName empty/whitespace/padding fail-closed', () => {
  it.each(['', '   ', ' PANTONE 185 C ', ' All '])('rejects invalid Separation spotName %j', async (spotName) => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    expect(() => factory.getSeparationRef({
      spotName,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
    })).toThrow();
  });

  it.each(['', '   ', ' PANTONE 185 C ', ' All ', ' None '])('rejects invalid DeviceN colorant name %j', async (name) => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    expect(() => factory.getDeviceNArray({
      colorants: [{ name, type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } } }],
    })).toThrow();
  });

  it('rejects non-finite and out-of-range alternate CMYK/Lab values (WU-P15.2-05)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    for (const cmyk of [
      { c: Number.NaN, m: 0, y: 0, k: 0 },
      { c: 0, m: Number.POSITIVE_INFINITY, y: 0, k: 0 },
      { c: -50, m: 0, y: 0, k: 0 },
      { c: 0, m: 300, y: 0, k: 0 },
    ]) {
      expect(() => factory.getSeparationRef({ spotName: 'SpotA', alternate: { model: 'cmyk', cmyk } })).toThrow();
      expect(() => factory.getDeviceNArray({
        colorants: [{ name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk } }],
      })).toThrow();
    }
    for (const lab of [
      { l: 150, a: 0, b: 0 },
      { l: 50, a: 200, b: 0 },
      { l: Number.NaN, a: 0, b: 0 },
    ]) {
      expect(() => factory.getSeparationRef({ spotName: 'SpotLab', alternate: { model: 'lab', lab } })).toThrow();
    }
  });

  it('enforces ISO 32000-1 §7.3.5 / Annex C.2 127-byte internal PDF Name limit (WU-P15.2-06, F-01, F-02)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alt = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    expect(() => factory.getSeparationRef({ spotName: 'A'.repeat(127), alternate: alt })).not.toThrow();
    expect(() => factory.getSeparationRef({ spotName: '별색1', alternate: alt })).not.toThrow();
    expect(() => factory.getSeparationRef({ spotName: '별'.repeat(15), alternate: alt })).not.toThrow();
    expect(() => factory.getSeparationRef({ spotName: '별'.repeat(42), alternate: alt })).not.toThrow();
    expect(() => factory.getSeparationRef({ spotName: 'A'.repeat(128), alternate: alt })).toThrow(/127-byte/);
    expect(() => factory.getSeparationRef({ spotName: '별'.repeat(43), alternate: alt })).toThrow(/127-byte/);
    expect(() => factory.getSeparationRef({ spotName: 'Spot\uD800Red', alternate: alt })).toThrow(/lone UTF-16 surrogates/);
  });

  it('rejects invalid solidity and inkType in getSeparationRef and getDeviceNArray (WU-P15.3-05 / F2-L2)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alt = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    for (const solidity of [Number.NaN, -1, 2.5]) {
      expect(() => factory.getSeparationRef({ spotName: 'SpotS', alternate: alt, solidity })).toThrow(RangeError);
      expect(() => factory.getDeviceNArray({
        colorants: [{ name: 'SpotS', type: 'spot', alternate: alt, solidity }],
      })).toThrow(RangeError);
    }
    expect(() => factory.getSeparationRef({
      spotName: 'SpotI',
      alternate: alt,
      inkType: 'invalid' as 'normal',
    })).toThrow(/inkType/);
  });

  it('emits canonical 4-component /Process /Components and validates /PrintingOrder & /Solidities (WU-P16-10, WU-P16-11)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alt = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    const arr = factory.getDeviceNArray({
      colorants: [
        { name: 'Black', type: 'process' },
        { name: 'Cyan', type: 'process' },
        { name: 'SpotGold', type: 'spot', alternate: alt },
      ],
      printingOrder: ['Cyan', 'Black', 'SpotGold'],
    });
    const attrs = arr.get(4) as import('pdf-lib').PDFDict;
    const proc = attrs.get(PDFName.of('Process')) as import('pdf-lib').PDFDict;
    const comps = proc.get(PDFName.of('Components')) as import('pdf-lib').PDFArray;
    expect(comps.asArray().map((c) => c.toString())).toEqual(['/Cyan', '/Magenta', '/Yellow', '/Black']);

    expect(() => factory.getDeviceNArray({
      colorants: [
        { name: 'SpotA', type: 'spot', alternate: alt },
        { name: 'SpotB', type: 'spot', alternate: alt },
      ],
      printingOrder: ['SpotA'],
    })).toThrow(/must include every colorant/);

    expect(() => factory.getDeviceNArray({
      colorants: [
        { name: 'SpotA', type: 'spot', alternate: alt },
        { name: 'SpotB', type: 'spot', alternate: alt },
      ],
      printingOrder: ['SpotA', 'SpotA', 'SpotB'],
    })).toThrow(/duplicate/);

    const doc2 = await PDFDocument.create();
    const factory2 = createPdfColorSpaceFactory(doc2);
    factory2.getDeviceNArray({
      colorants: [
        { name: 'SpotA', type: 'spot', alternate: alt },
        { name: 'SpotB', type: 'spot', alternate: alt },
      ],
      printingOrder: ['SpotA', 'SpotB'],
      solidities: { SpotA: 0.2 },
    });
    expect(() => factory2.getDeviceNArray({
      colorants: [
        { name: 'SpotA', type: 'spot', alternate: alt },
        { name: 'SpotB', type: 'spot', alternate: alt },
      ],
      printingOrder: ['SpotB', 'SpotA'],
    })).toThrow(/Conflicting \/PrintingOrder/);
    expect(() => factory2.getDeviceNArray({
      colorants: [
        { name: 'SpotA', type: 'spot', alternate: alt },
        { name: 'SpotB', type: 'spot', alternate: alt },
      ],
      printingOrder: ['SpotA', 'SpotB'],
      solidities: { SpotA: 0.8 },
    })).toThrow(/Conflicting \/Solidities/);
  });

  it('ignores fallbackCmyk in pdfx4 separationSignature and validates tint transform weights [0, 1] (WU-P16-12)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc, { profile: 'pdfx4' });
    const ref1 = factory.getSeparationRef({
      spotName: 'LabSpot',
      alternate: { model: 'lab', lab: { l: 50, a: 20, b: 30 }, fallbackCmyk: { c: 0, m: 255, y: 255, k: 0 } },
    });
    const ref2 = factory.getSeparationRef({
      spotName: 'LabSpot',
      alternate: { model: 'lab', lab: { l: 50, a: 20, b: 30 }, fallbackCmyk: { c: 10, m: 200, y: 180, k: 5 } },
    });
    expect(ref1).toBe(ref2);
    expect(() => buildDeviceNTintTransformPs([[-0.5, 0, 0, 0]])).toThrow(RangeError);
    expect(() => buildDeviceNTintTransformPs([[2, 0, 0, 0]])).toThrow(RangeError);
  });

  it('does not pollute factory MixingHints state when getDeviceNArray throws (P16-R1)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alt = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    const colorants = [
      { name: 'SpotA', type: 'spot' as const, alternate: alt },
      { name: 'SpotB', type: 'spot' as const, alternate: alt },
    ];

    // 1) Solidities without PrintingOrder fails — must not record SpotA: 0.2
    expect(() =>
      factory.getDeviceNArray({ colorants, solidities: { SpotA: 0.2 } }),
    ).toThrow(/requires \/PrintingOrder/);

    // 2) Second solidity out of range fails — must not record printingOrder or SpotA: 0.2
    expect(() =>
      factory.getDeviceNArray({
        colorants,
        printingOrder: ['SpotA', 'SpotB'],
        solidities: { SpotA: 0.2, SpotB: 2.5 },
      }),
    ).toThrow(RangeError);

    // 3) Subsequent valid call with reversed order and different solidity must succeed cleanly
    expect(() =>
      factory.getDeviceNArray({
        colorants,
        printingOrder: ['SpotB', 'SpotA'],
        solidities: { SpotA: 0.8, SpotB: 0.4 },
      }),
    ).not.toThrow();
  });

  it('detects 3-node transitive /PrintingOrder cycles, null bytes, reserved PrintingOrder/Solidities, and avoids orphan refs (WU-P17-05~07)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alt = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    const mk = (name: string) => ({ name, type: 'spot' as const, alternate: alt });

    // 3-node cycle: A < B, B < C, then C < A must throw
    factory.getDeviceNArray({ colorants: [mk('SpotA'), mk('SpotB')], printingOrder: ['SpotA', 'SpotB'] });
    factory.getDeviceNArray({ colorants: [mk('SpotB'), mk('SpotC')], printingOrder: ['SpotB', 'SpotC'] });
    expect(() =>
      factory.getDeviceNArray({ colorants: [mk('SpotC'), mk('SpotA')], printingOrder: ['SpotC', 'SpotA'] }),
    ).toThrow(/Conflicting \/PrintingOrder/);

    // Null byte rejected (W2-H3)
    expect(() => factory.getSeparationRef({ spotName: 'Spot\0Name', alternate: alt })).toThrow(/null byte/);

    // Reserved All/None rejected in PrintingOrder & Solidities (W2-L4, W2-L6)
    expect(() =>
      factory.getDeviceNArray({ colorants: [mk('SpotA')], printingOrder: ['SpotA', 'All'] }),
    ).toThrow(/reserved/);
    expect(() =>
      factory.getDeviceNArray({
        colorants: [mk('SpotA')],
        printingOrder: ['SpotA'],
        solidities: { None: 0.5 },
      }),
    ).toThrow(/DeviceN Solidities.*reserved/);

    // Failed MixingHints must not register SpotX in factory separations (W2-M3)
    const doc2 = await PDFDocument.create();
    const factory2 = createPdfColorSpaceFactory(doc2);
    expect(() =>
      factory2.getDeviceNArray({
        colorants: [{ name: 'SpotX', type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 0, m: 100, y: 0, k: 0 } } }],
        printingOrder: ['SpotX'],
        solidities: { SpotX: 2 },
      }),
    ).toThrow(RangeError);
    expect(() =>
      factory2.getSeparationRef({
        spotName: 'SpotX',
        alternate: { model: 'cmyk', cmyk: { c: 0, m: 50, y: 0, k: 0 } },
      }),
    ).not.toThrow();
  });

  it('detects multi-call transitive /PrintingOrder cycles across non-adjacent pairs', async () => {
    const alt = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    const mk = (name: string) => ({ name, type: 'spot' as const, alternate: alt });

    // Case 1: ['SpotC', 'SpotA'] then ['SpotA', 'SpotB', 'SpotC'] forms SpotA -> SpotB -> SpotC -> SpotA
    const doc1 = await PDFDocument.create();
    const factory1 = createPdfColorSpaceFactory(doc1);
    factory1.getDeviceNArray({
      colorants: [mk('SpotC'), mk('SpotA')],
      printingOrder: ['SpotC', 'SpotA'],
    });
    expect(() =>
      factory1.getDeviceNArray({
        colorants: [mk('SpotA'), mk('SpotB'), mk('SpotC')],
        printingOrder: ['SpotA', 'SpotB', 'SpotC'],
      }),
    ).toThrow(/Conflicting \/PrintingOrder/);

    // Case 2: ['B', 'C'] then ['D', 'A'] then ['A', 'B', 'C', 'D'] forms A -> B -> C -> D -> A
    const doc2 = await PDFDocument.create();
    const factory2 = createPdfColorSpaceFactory(doc2);
    factory2.getDeviceNArray({
      colorants: [mk('B'), mk('C')],
      printingOrder: ['B', 'C'],
    });
    factory2.getDeviceNArray({
      colorants: [mk('D'), mk('A')],
      printingOrder: ['D', 'A'],
    });
    expect(() =>
      factory2.getDeviceNArray({
        colorants: [mk('A'), mk('B'), mk('C'), mk('D')],
        printingOrder: ['A', 'B', 'C', 'D'],
      }),
    ).toThrow(/Conflicting \/PrintingOrder/);
  });

  it('pre-validates spot /Separation conflicts, blocks process names in spot branch, and rejects null byte in encodePdfSpotName (WU-P18-06, WU-P18-07)', async () => {
    // WU-P18-07: encodePdfSpotName rejects null byte directly
    expect(() => encodePdfSpotName('foo\0bar')).toThrow(/null byte/);

    // WU-P18-07: DeviceN spot colorant cannot use reserved process colorant name
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const alt1 = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    const alt2 = { model: 'cmyk' as const, cmyk: { c: 50, m: 100, y: 0, k: 0 } };
    expect(() =>
      factory.getDeviceNArray({
        colorants: [{ name: 'Cyan', type: 'spot', alternate: alt1 }],
      }),
    ).toThrow(/reserved process colorant/);

    // WU-P18-06: SpotB conflict in [SpotA, SpotB] must not leave SpotA registered
    factory.getSeparationRef({ spotName: 'SpotB', alternate: alt1 });
    expect(() =>
      factory.getDeviceNArray({
        colorants: [
          { name: 'SpotA', type: 'spot', alternate: alt1 },
          { name: 'SpotB', type: 'spot', alternate: alt2 },
        ],
      }),
    ).toThrow(/Conflicting \/Separation/);
    expect(() =>
      factory.getSeparationRef({ spotName: 'SpotA', alternate: alt2 }),
    ).not.toThrow();
  });

  it('rejects conflicting alternate.cmyk vs cmyk, merges colorant.solidity with solidities, and separates solidity from separationSignature (P20-T11, P20-T12, P20-T13)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    const altA = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    const altB = { model: 'cmyk' as const, cmyk: { c: 255, m: 0, y: 0, k: 0 } };

    // P20-T11: conflicting alternate.cmyk vs colorant.cmyk
    expect(() =>
      factory.getDeviceNArray({
        colorants: [{ name: 'MismatchSpot', type: 'spot', alternate: altA, cmyk: altB.cmyk }],
      }),
    ).toThrow(RangeError);

    // P20-T12: colorant.solidity vs solidities conflict
    expect(() =>
      factory.getDeviceNArray({
        colorants: [{ name: 'SolSpot', type: 'spot', alternate: altA, solidity: 0.8 }],
        printingOrder: ['SolSpot'],
        solidities: { SolSpot: 0.2 },
      }),
    ).toThrow(RangeError);

    // P20-T12: registerSeparation with solidity=0.5 + DeviceN with same alternate & solidity=0.5 succeeds
    const page = doc.addPage([100, 100]);
    const registry = createPdfColorSpaceRegistry(page, { factory });
    registry.registerSeparation({ spotName: 'SharedSpot', alternate: altA, solidity: 0.5 });
    expect(() =>
      registry.registerDeviceN({
        colorants: [{ name: 'SharedSpot', type: 'spot', alternate: altA }],
        printingOrder: ['SharedSpot'],
        solidities: { SharedSpot: 0.5 },
      }),
    ).not.toThrow();

    // P20-T12: conflicting solidity across registerSeparation and registerDeviceN throws
    expect(() =>
      registry.registerDeviceN({
        colorants: [{ name: 'SharedSpot', type: 'spot', alternate: altA }],
        printingOrder: ['SharedSpot'],
        solidities: { SharedSpot: 0.9 },
      }),
    ).toThrow(/Conflicting/);

    // P20-T12: printingOrder + colorant.solidity (without solidities map) emits /Solidities
    const csKey = registry.registerDeviceN({
      colorants: [{ name: 'MergedSol', type: 'spot', alternate: altA, solidity: 0.6 }],
      printingOrder: ['MergedSol'],
    });
    const csDict = page.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    const devNArr = doc.context.lookup(csDict?.get(csKey) as PDFRef, PDFArray);
    const hints = devNArr.lookup(4, PDFDict).lookup(PDFName.of('MixingHints'), PDFDict);
    expect(hints.lookup(PDFName.of('Solidities'), PDFDict).lookup(PDFName.of('MergedSol'), PDFNumber).asNumber()).toBe(0.6);

    // P20-T13: undefined/NaN solidity must NOT hit cached solidities: { SpotA: 0 }
    const doc2 = await PDFDocument.create();
    const page2 = doc2.addPage([100, 100]);
    const reg2 = createPdfColorSpaceRegistry(page2);
    reg2.registerDeviceN({
      colorants: [{ name: 'SpotCache', type: 'spot', alternate: altA }],
      printingOrder: ['SpotCache'],
      solidities: { SpotCache: 0 },
    });
    expect(() =>
      reg2.registerDeviceN({
        colorants: [{ name: 'SpotCache', type: 'spot', alternate: altA }],
        printingOrder: ['SpotCache'],
        solidities: { SpotCache: undefined as unknown as number },
      }),
    ).toThrow(RangeError);
    expect(() =>
      reg2.registerDeviceN({
        colorants: [{ name: 'SpotCache', type: 'spot', alternate: altA }],
        printingOrder: ['SpotCache'],
        solidities: { SpotCache: Number.NaN },
      }),
    ).toThrow(RangeError);
  });

  it('prevents non-finite colorant.solidity cache bypass (P21-T07) and rejects explicit undefined in solidities map (P21-T08)', async () => {
    const altA = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 0, k: 0 } };
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const reg = createPdfColorSpaceRegistry(page);

    // P21-T07: non-finite c.solidity must NOT hit cached c.solidity === undefined entry
    reg.registerDeviceN({
      colorants: [{ name: 'SpotS', type: 'spot', alternate: altA }],
    });
    expect(() =>
      reg.registerDeviceN({
        colorants: [{ name: 'SpotS', type: 'spot', alternate: altA, solidity: Number.NaN }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      reg.registerDeviceN({
        colorants: [{ name: 'SpotS', type: 'spot', alternate: altA, solidity: Number.POSITIVE_INFINITY }],
      }),
    ).toThrow(RangeError);

    // P21-T08: explicit solidities[name] = undefined must throw RangeError, not be overwritten by colorant.solidity
    const doc2 = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc2);
    expect(() =>
      factory.getDeviceNArray({
        colorants: [{ name: 'SpotU', type: 'spot', alternate: altA, solidity: 0.6 }],
        printingOrder: ['SpotU'],
        solidities: { SpotU: undefined as unknown as number },
      }),
    ).toThrow(RangeError);

    // Omitted key in solidities map still merges colorant.solidity normally
    const mergedArr = factory.getDeviceNArray({
      colorants: [
        { name: 'SpotU', type: 'spot', alternate: altA, solidity: 0.6 },
        { name: 'OtherSpot', type: 'spot', alternate: altA },
      ],
      printingOrder: ['SpotU', 'OtherSpot'],
      solidities: { OtherSpot: 0.4 },
    });
    const mergedHints = mergedArr.lookup(4, PDFDict).lookup(PDFName.of('MixingHints'), PDFDict);
    const mergedSolidities = mergedHints.lookup(PDFName.of('Solidities'), PDFDict);
    expect(mergedSolidities.lookup(PDFName.of('SpotU'), PDFNumber).asNumber()).toBe(0.6);
    expect(mergedSolidities.lookup(PDFName.of('OtherSpot'), PDFNumber).asNumber()).toBe(0.4);
  });

  it('prevents PDF/X-1a cache hit from bypassing solidity, inkType, and Lab alternate validation (P22-T01)', async () => {
    const validCmyk = { c: 0, m: 100, y: 100, k: 0 };
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const reg = createPdfColorSpaceRegistry(page, { profile: 'pdfx1a' });

    const keyValid = reg.registerDeviceN({
      colorants: [{ name: 'SpotX1a', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } }],
    });

    const keySame = reg.registerDeviceN({
      colorants: [{
        name: 'SpotX1a',
        type: 'spot',
        alternate: { model: 'lab', lab: { l: 50, a: 20, b: 30 } },
        cmyk: validCmyk,
        solidity: 0.7,
        inkType: 'normal',
      }],
    });
    expect(keySame).toBe(keyValid);

    expect(() =>
      reg.registerDeviceN({
        colorants: [{
          name: 'SpotX1a',
          type: 'spot',
          alternate: { model: 'cmyk', cmyk: validCmyk },
          solidity: 1.5,
        }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      reg.registerDeviceN({
        colorants: [{
          name: 'SpotX1a',
          type: 'spot',
          alternate: { model: 'cmyk', cmyk: validCmyk },
          solidity: Number.NaN,
        }],
      }),
    ).toThrow(RangeError);

    expect(() =>
      reg.registerDeviceN({
        colorants: [{
          name: 'SpotX1a',
          type: 'spot',
          alternate: { model: 'cmyk', cmyk: validCmyk },
          inkType: 'bogus' as never,
        }],
      }),
    ).toThrow(/inkType/i);

    expect(() =>
      reg.registerDeviceN({
        colorants: [{
          name: 'SpotX1a',
          type: 'spot',
          alternate: { model: 'lab', lab: { l: 999, a: Number.NaN, b: 0 } },
          cmyk: validCmyk,
        }],
      }),
    ).toThrow(/Lab alternate values must be finite/i);
  });

  it('throws domain Error instead of raw TypeError for null/non-object alternates (P23-T04)', async () => {
    const validCmyk = { c: 0, m: 100, y: 100, k: 0 };
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);

    expect(() =>
      factory.getSeparationRef({
        spotName: 'NullLab',
        alternate: { model: 'lab', lab: null as never },
      }),
    ).toThrow(/Lab alternate must be a non-null object/);
    expect(() =>
      factory.getSeparationRef({
        spotName: 'NullCmyk',
        alternate: { model: 'cmyk', cmyk: null as never },
      }),
    ).toThrow(/CMYK alternate must be a non-null object/);

    const page = doc.addPage([100, 100]);
    const reg = createPdfColorSpaceRegistry(page, { profile: 'pdfx1a' });
    reg.registerDeviceN({
      colorants: [{ name: 'SpotX1aNull', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } }],
    });
    expect(() =>
      reg.registerDeviceN({
        colorants: [{
          name: 'SpotX1aNull',
          type: 'spot',
          alternate: { model: 'lab', lab: null as never },
          cmyk: validCmyk,
        }],
      }),
    ).toThrow(/Lab alternate must be a non-null object/);
  });

  it('isolates inherited /Resources /ColorSpace dictionary so sibling pages are not polluted (P24-T10)', async () => {
    const doc = await PDFDocument.create();
    const page1 = doc.addPage([100, 100]);
    const page2 = doc.addPage([100, 100]);
    page1.node.delete(PDFName.Resources);
    page2.node.delete(PDFName.Resources);

    const sharedCs = doc.context.obj({ CS0: PDFName.of('DeviceCMYK') });
    const sharedResources = doc.context.obj({ ColorSpace: sharedCs });
    const pagesNode = doc.catalog.Pages();
    pagesNode.set(PDFName.Resources, sharedResources);

    const reg = createPdfColorSpaceRegistry(page1);
    const registeredKey = reg.registerSeparation({
      spotName: 'Page1Spot',
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } },
    });

    const p1Cs = page1.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    const parentCs = pagesNode.lookup(PDFName.Resources, PDFDict).lookup(PDFName.of('ColorSpace'), PDFDict);
    const p2Cs = page2.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    expect(p1Cs?.has(PDFName.of('CS0'))).toBe(true);
    expect(p1Cs?.has(registeredKey)).toBe(true);
    expect(parentCs.has(PDFName.of('CS0'))).toBe(true);
    expect(parentCs.has(registeredKey)).toBe(false);
    expect(p2Cs?.has(PDFName.of('CS0'))).toBe(true);
    expect(p2Cs?.has(registeredKey)).toBe(false);
  });

  it('rejects array-shaped alternates and unsupported alternate.model (P24-T11)', async () => {
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc);
    expect(() =>
      factory.getSeparationRef({
        spotName: 'ArrCmyk',
        alternate: { model: 'cmyk', cmyk: Object.assign([], { c: 0, m: 0, y: 0, k: 0 }) as never },
      }),
    ).toThrow(/CMYK alternate must be a non-null object/);
    expect(() =>
      factory.getSeparationRef({
        spotName: 'ArrLab',
        alternate: { model: 'lab', lab: Object.assign([], { l: 50, a: 0, b: 0 }) as never },
      }),
    ).toThrow(/Lab alternate must be a non-null object/);
    expect(() =>
      factory.getSeparationRef({
        spotName: 'BadModel4',
        alternate: { model: 'rgb' } as never,
      }),
    ).toThrow(/unsupported alternate color model/);

    const doc1a = await PDFDocument.create();
    const factory1a = createPdfColorSpaceFactory(doc1a, { profile: 'pdfx1a' });
    expect(() =>
      factory1a.getSeparationRef({
        spotName: 'BadModel1a',
        alternate: { model: 'rgb' } as never,
      }),
    ).toThrow(/unsupported alternate color model/);
  });

  it('keeps multiple registries on the same page in sync and isolates indirect PDFRef /Resources (P24.1-T01, P24.1-T02)', async () => {
    // Multiple registries on the same page must not orphan each other's ColorSpace dicts
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const reg1 = createPdfColorSpaceRegistry(page);
    const reg2 = createPdfColorSpaceRegistry(page);
    const k1 = reg1.registerSeparation({
      spotName: 'SpotA',
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } },
    });
    const k2 = reg2.registerSeparation({
      spotName: 'SpotB',
      alternate: { model: 'cmyk', cmyk: { c: 255, m: 0, y: 0, k: 0 } },
    });
    const k3 = reg1.registerSeparation({
      spotName: 'SpotC',
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 0, y: 255, k: 0 } },
    });
    const csDict = page.node.Resources()!.lookup(PDFName.of('ColorSpace'), PDFDict);
    expect(csDict.has(k1)).toBe(true);
    expect(csDict.has(k2)).toBe(true);
    expect(csDict.has(k3)).toBe(true);

    // Shared indirect PDFRef /Resources must be cloned per page
    const doc2 = await PDFDocument.create();
    const p1 = doc2.addPage([100, 100]);
    const p2 = doc2.addPage([100, 100]);
    const sharedResRef = doc2.context.register(
      doc2.context.obj({
        ColorSpace: doc2.context.obj({ CS0: PDFName.of('DeviceCMYK') }),
      }),
    );
    p1.node.set(PDFName.Resources, sharedResRef);
    p2.node.set(PDFName.Resources, sharedResRef);
    const p1Key = createPdfColorSpaceRegistry(p1).registerSeparation({
      spotName: 'SpotIso',
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } },
    });
    const p1Cs = p1.node.Resources()!.lookup(PDFName.of('ColorSpace'), PDFDict);
    const p2Cs = p2.node.Resources()!.lookup(PDFName.of('ColorSpace'), PDFDict);
    const origSharedCs = doc2.context.lookup(sharedResRef, PDFDict).lookup(PDFName.of('ColorSpace'), PDFDict);
    expect(p1Cs.has(p1Key)).toBe(true);
    expect(p2Cs.has(p1Key)).toBe(false);
    expect(origSharedCs.has(p1Key)).toBe(false);

    // P24.1-T02: assertSeparationCompatible rejects null/undefined/array/unsupported model cleanly
    for (const profile of ['pdfx1a', 'pdfx4'] as const) {
      const d = await PDFDocument.create();
      const f = createPdfColorSpaceFactory(d, { profile });
      for (const badAlt of [null, undefined, []]) {
        expect(() =>
          f.getSeparationRef({ spotName: 'S', alternate: badAlt as never }),
        ).toThrow(/alternate must be a non-null object/);
      }
    }
    const dConflict = await PDFDocument.create();
    const fConflict = createPdfColorSpaceFactory(dConflict, { profile: 'pdfx4' });
    fConflict.getSeparationRef({
      spotName: 'SpotA',
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } },
    });
    expect(() =>
      fConflict.getSeparationRef({ spotName: 'SpotA', alternate: { model: 'rgb' } as never }),
    ).toThrow(/unsupported alternate color model/);
  });

  it('hardens pdfx1a DeviceN alternate, colorant.type, UTF-8 name bytes, and profile whitelist (P25-T05~T08)', async () => {
    const validCmyk = { c: 0, m: 255, y: 0, k: 0 };

    // P25-T05: pdfx1a DeviceN rejects invalid alternate.model without cache bypass
    const doc1a = await PDFDocument.create();
    const factory1a = createPdfColorSpaceFactory(doc1a, { profile: 'pdfx1a' });
    expect(() =>
      factory1a.getDeviceNArray({
        colorants: [{ name: 'SpotA', type: 'spot', alternate: { model: 'rgb' } as never, cmyk: validCmyk }],
      }),
    ).toThrow(/unsupported alternate color model/);

    const page1a = doc1a.addPage([100, 100]);
    const reg1a = createPdfColorSpaceRegistry(page1a, { profile: 'pdfx1a' });
    const kCmyk = reg1a.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', cmyk: validCmyk }],
    });
    const kLab = reg1a.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', alternate: { model: 'lab', lab: { l: 50, a: 20, b: 10 } }, cmyk: validCmyk }],
    });
    expect(kLab).toBe(kCmyk);
    for (const badAlt of [{ model: 'rgb' }, null, []]) {
      expect(() =>
        reg1a.registerDeviceN({
          colorants: [{ name: 'SpotA', type: 'spot', alternate: badAlt as never, cmyk: validCmyk }],
        }),
      ).toThrow(/alternate/i);
    }

    // P25-T06: invalid colorant.type rejected in both pdfx4 and pdfx1a
    for (const profile of ['pdfx4', 'pdfx1a'] as const) {
      const d = await PDFDocument.create();
      const f = createPdfColorSpaceFactory(d, { profile });
      for (const badType of ['custom', undefined, '']) {
        expect(() =>
          f.getDeviceNArray({
            colorants: [{ name: 'BadType', type: badType as never, cmyk: validCmyk }],
          }),
        ).toThrow(/invalid type/);
      }
    }

    // P25-T07: encodePdfSpotName rejects invalid UTF-8 Uint8Array sequences (RFC 3629)
    expect(() => encodePdfSpotName(new Uint8Array([0xff, 0xfe]))).toThrow(/UTF-8/);
    expect(() => encodePdfSpotName(new Uint8Array([0xc0, 0xaf]))).toThrow(/UTF-8/);
    expect(() => encodePdfSpotName(new Uint8Array([0xe2, 0x82]))).toThrow(/UTF-8/);
    expect(encodePdfSpotName(Buffer.from('금색', 'utf8'))).toBe('#EA#B8#88#EC#83#89');

    // P25-T08: createPdfColorSpaceFactory / Registry reject unknown profile values
    const docBad = await PDFDocument.create();
    const pageBad = docBad.addPage([100, 100]);
    expect(() => createPdfColorSpaceFactory(docBad, { profile: 'pdfx3' as never })).toThrow(
      /Unsupported PdfSpotProfile/,
    );
    expect(() => createPdfColorSpaceRegistry(pageBad, { profile: 'PDF/X-1a' as never })).toThrow(
      /Unsupported PdfSpotProfile/,
    );
  });

  it('handles null/array colorants and array-shaped Lab in deviceNSignature without raw TypeError (P25.1-T04)', async () => {
    const validCmyk = { c: 0, m: 255, y: 0, k: 0 };
    for (const profile of ['pdfx4', 'pdfx1a'] as const) {
      const d = await PDFDocument.create();
      const p = d.addPage([100, 100]);
      const r = createPdfColorSpaceRegistry(p, { profile });
      expect(() => r.registerDeviceN({ colorants: [null as never] })).toThrow(
        /DeviceN colorant entry must be a non-null plain object/,
      );
      expect(() => r.registerDeviceN({ colorants: [[] as never] })).toThrow(
        /DeviceN colorant entry must be a non-null plain object/,
      );
    }

    const doc1a = await PDFDocument.create();
    const page1a = doc1a.addPage([100, 100]);
    const reg1a = createPdfColorSpaceRegistry(page1a, { profile: 'pdfx1a' });
    reg1a.registerDeviceN({
      colorants: [{ name: 'SpotA', type: 'spot', cmyk: validCmyk }],
    });
    expect(() =>
      reg1a.registerDeviceN({
        colorants: [
          {
            name: 'SpotA',
            type: 'spot',
            alternate: { model: 'lab', lab: Object.assign([], { l: 50, a: 20, b: 10 }) as never },
            cmyk: validCmyk,
          },
        ],
      }),
    ).toThrow(/Lab alternate must be a non-null object/);
  });

  it('guards non-array printingOrder, non-plain solidities, and lone UTF-16 surrogates (WU-P26-07/08)', async () => {
    const validCmyk = { c: 0, m: 255, y: 0, k: 0 };
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const reg = createPdfColorSpaceRegistry(page, { profile: 'pdfx4' });

    // P26-T18: non-array printingOrder throws RangeError instead of raw TypeError
    expect(() =>
      reg.registerDeviceN({
        colorants: [{ name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } }],
        printingOrder: 'SpotA' as never,
      }),
    ).toThrow(RangeError);

    // P26-T19: non-plain solidities (null / array / primitive) throw RangeError
    for (const badSolidities of [null, [], 'bad', 123]) {
      expect(() =>
        reg.registerDeviceN({
          colorants: [{ name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } }],
          printingOrder: ['SpotA'],
          solidities: badSolidities as never,
        }),
      ).toThrow(RangeError);
    }

    // P26-T20: lone UTF-16 surrogates rejected
    expect(() => encodePdfSpotName('\ud800')).toThrow(/surrogate/i);
    expect(() => encodePdfSpotName('A\udc00B')).toThrow(/surrogate/i);

    // P26-T21: valid surrogate pair (U+1F3A8 artist palette) accepted
    expect(encodePdfSpotName('Spot 🎨')).toBe('Spot#20#F0#9F#8E#A8');
  });

  it('rejects non-plain solidities prototypes and invalid factory/registry initial options (WU-P26.2-02)', async () => {
    const validCmyk = { c: 0, m: 255, y: 0, k: 0 };
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const reg = createPdfColorSpaceRegistry(page, { profile: 'pdfx4' });

    // P26.2-T03: Map / Set / Date / Uint8Array rejected; Object.create(null) accepted
    for (const badSolidities of [
      new Map([['SpotA', 0.5]]),
      new Set(['SpotA']),
      new Date(),
      new Uint8Array(4),
    ]) {
      expect(() =>
        reg.registerDeviceN({
          colorants: [{ name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } }],
          printingOrder: ['SpotA'],
          solidities: badSolidities as never,
        }),
      ).toThrow(RangeError);
    }
    const nullProtoSolidities = Object.assign(Object.create(null), { SpotA: 0.5 });
    expect(() =>
      reg.registerDeviceN({
        colorants: [{ name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } }],
        printingOrder: ['SpotA'],
        solidities: nullProtoSolidities,
      }),
    ).not.toThrow();

    // P26.2-T04: factory & registry initial option guards
    expect(() =>
      createPdfColorSpaceFactory(doc, { printingOrder: 'SpotA' as never }),
    ).toThrow(RangeError);
    expect(() =>
      createPdfColorSpaceFactory(doc, { solidities: null as never }),
    ).toThrow(RangeError);
    const sharedFactory = createPdfColorSpaceFactory(doc, { profile: 'pdfx4' });
    expect(() =>
      createPdfColorSpaceRegistry(page, { factory: sharedFactory, printingOrder: 'SpotA' as never }),
    ).toThrow(RangeError);
    expect(() =>
      createPdfColorSpaceRegistry(page, { factory: sharedFactory, solidities: new Map() as never }),
    ).toThrow(RangeError);
  });

  it('rejects "Default" key in PDF/X-4 DeviceN Solidities without polluting state and allows lowercase "default" (WU-P26.3-01)', async () => {
    const validCmyk = { c: 0, m: 255, y: 0, k: 0 };
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const reg = createPdfColorSpaceRegistry(page, { profile: 'pdfx4' });

    // P26.3-T01: "Default" rejected in PDF/X-4 /Solidities, state remains unpolluted
    expect(() =>
      reg.registerDeviceN({
        colorants: [
          { name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } },
          { name: 'SpotB', type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 255, m: 0, y: 0, k: 0 } } },
        ],
        printingOrder: ['SpotA', 'SpotB'],
        solidities: { SpotA: 0.4, Default: 0.5 },
      }),
    ).toThrow(/must not include the "Default" key/);

    // Subsequent call with reversed printingOrder and different solidity for SpotA proves state was not polluted
    expect(() =>
      reg.registerDeviceN({
        colorants: [
          { name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } },
          { name: 'SpotB', type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 255, m: 0, y: 0, k: 0 } } },
        ],
        printingOrder: ['SpotB', 'SpotA'],
        solidities: { SpotA: 0.9 },
      }),
    ).not.toThrow();

    // P26.3-T02: lowercase "default" is a distinct PDF Name (ISO 32000-1 §7.3.5) and is allowed
    const doc2 = await PDFDocument.create();
    const page2 = doc2.addPage([100, 100]);
    const reg2 = createPdfColorSpaceRegistry(page2, { profile: 'pdfx4' });
    expect(() =>
      reg2.registerDeviceN({
        colorants: [{ name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } }],
        printingOrder: ['SpotA'],
        solidities: { default: 0.5 },
      }),
    ).not.toThrow();
  });

  it('freezes registry options against post-creation mutation and guards null/non-object entry points (F-03, F-05)', async () => {
    const validCmyk = { c: 0, m: 255, y: 0, k: 0 };
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const factory = createPdfColorSpaceFactory(doc, { profile: 'pdfx4' });

    // F-03: mutating printingOrder / solidities after registry creation must not affect registered DeviceN
    const order = ['Cyan', 'SpotA'];
    const solidities: Record<string, number> = { SpotA: 0.8 };
    const reg = createPdfColorSpaceRegistry(page, { factory, printingOrder: order, solidities });
    order.push('SpotB');
    solidities.SpotA = 0.1;
    const key = reg.registerDeviceN({
      colorants: [
        { name: 'Cyan', type: 'process' },
        { name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } },
      ],
    });
    const csDict = page.node.Resources()!.lookup(PDFName.of('ColorSpace'), PDFDict);
    const dnArr = csDict.lookup(key, PDFArray);
    const attrs = dnArr.lookup(4, PDFDict);
    const hints = attrs.lookup(PDFName.of('MixingHints'), PDFDict);
    const po = hints.lookup(PDFName.of('PrintingOrder'), PDFArray);
    expect(po.size()).toBe(2);
    const solDict = hints.lookup(PDFName.of('Solidities'), PDFDict);
    expect((solDict.lookup(PDFName.of('SpotA')) as unknown as { asNumber: () => number }).asNumber()).toBe(0.8);

    // F-05: all 6 public entry points throw RangeError on null instead of raw TypeError
    expect(() => createPdfColorSpaceFactory(doc, null as never)).toThrow(RangeError);
    expect(() => createPdfColorSpaceRegistry(page, null as never)).toThrow(RangeError);
    expect(() => factory.getSeparationRef(null as never)).toThrow(RangeError);
    expect(() => factory.getDeviceNArray(null as never)).toThrow(RangeError);
    expect(() => reg.registerSeparation(null as never)).toThrow(RangeError);
    expect(() => reg.registerDeviceN(null as never)).toThrow(RangeError);
  });

  it('prevents PDF/X-4 inkType:null cache collision and enforces plain-record colorants/alternates (P28-T10..T12)', async () => {
    const validCmyk = { c: 0, m: 255, y: 0, k: 0 };
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const reg = createPdfColorSpaceRegistry(page, { profile: 'pdfx4' });
    const factory = createPdfColorSpaceFactory(doc, { profile: 'pdfx4' });

    // P28-T10 / T11: inkType: undefined cached; null and bogus must miss cache and throw
    const k1 = reg.registerDeviceN({
      colorants: [{ name: 'SpotInk', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk } }],
    });
    const kSame = reg.registerDeviceN({
      colorants: [{ name: 'SpotInk', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk }, inkType: undefined }],
    });
    expect(kSame).toBe(k1);
    expect(() =>
      reg.registerDeviceN({
        colorants: [{ name: 'SpotInk', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk }, inkType: null as unknown as 'normal' }],
      }),
    ).toThrow(Error);
    expect(() =>
      reg.registerDeviceN({
        colorants: [{ name: 'SpotInk', type: 'spot', alternate: { model: 'cmyk', cmyk: validCmyk }, inkType: 'bogus' as unknown as 'normal' }],
      }),
    ).toThrow(Error);

    // P28-T12: non-plain colorant / cmyk / lab rejected; Object.create(null) accepted
    expect(() =>
      factory.getDeviceNArray({
        colorants: [Object.assign(new Date(), { name: 'Cyan', type: 'process' }) as never],
      }),
    ).toThrow(/DeviceN colorant entry must be a non-null plain object/);
    expect(() =>
      factory.getDeviceNArray({
        colorants: [Object.create({ name: 'Cyan', type: 'process' }) as never],
      }),
    ).toThrow(/DeviceN colorant entry must be a non-null plain object/);
    expect(() =>
      factory.getSeparationRef({
        spotName: 'SpotProto',
        alternate: { model: 'cmyk', cmyk: Object.create({ c: 0, m: 100, y: 0, k: 0 }) as never },
      }),
    ).toThrow(/CMYK alternate must be a non-null object/);
    expect(() =>
      factory.getSeparationRef({
        spotName: 'SpotProtoLab',
        alternate: { model: 'lab', lab: Object.create({ l: 50, a: 10, b: 20 }) as never },
      }),
    ).toThrow(/Lab alternate must be a non-null object/);
    expect(() =>
      factory.getSeparationRef({
        spotName: 'SpotNonPlainAltWrapper',
        alternate: Object.create({ model: 'cmyk', cmyk: { c: 0, m: 100, y: 0, k: 0 } }) as never,
      }),
    ).toThrow(/alternate must be a non-null object/);
    expect(() =>
      factory.getDeviceNArray({
        colorants: [{
          name: 'SpotNonPlainAltDate',
          type: 'spot',
          alternate: Object.assign(new Date(), { model: 'cmyk', cmyk: { c: 0, m: 100, y: 0, k: 0 } }) as never,
        }],
      }),
    ).toThrow(/alternate must be a non-null object/);

    const nullProtoColorant = Object.assign(Object.create(null), {
      name: 'SpotNullProto',
      type: 'spot',
      alternate: Object.assign(Object.create(null), {
        model: 'cmyk',
        cmyk: Object.assign(Object.create(null), { c: 0, m: 100, y: 0, k: 0 }),
      }),
    });
    expect(() => factory.getDeviceNArray({ colorants: [nullProtoColorant] })).not.toThrow();
  });

  it('prevents /Separation cache-hit bypass for string/array/non-plain CMYK and Lab alternates (P29-T01..T06)', async () => {
    const validCmyk = { c: 0, m: 255, y: 0, k: 0 };
    const validLab = { l: 50, a: 0, b: 0 };
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc, { profile: 'pdfx4' });

    // P29-T01 / T02: non-plain alternate wrapper rejected on first call
    expect(() =>
      factory.getSeparationRef({
        spotName: 'SpotWrapDate',
        alternate: Object.assign(new Date(), { model: 'cmyk', cmyk: validCmyk }) as never,
      }),
    ).toThrow(/alternate must be a non-null object/);
    expect(() =>
      factory.getDeviceNArray({
        colorants: [{
          name: 'SpotWrapProto',
          type: 'spot',
          alternate: Object.create({ model: 'cmyk', cmyk: validCmyk }) as never,
        }],
      }),
    ).toThrow(/alternate must be a non-null object/);

    // P29-T03 / T04 / T06: valid Separation cached; string/array/non-plain cmyk must throw without polluting cache
    const refCmyk = factory.getSeparationRef({
      spotName: 'SpotCachedCmyk',
      alternate: { model: 'cmyk', cmyk: validCmyk },
      solidity: 0.6,
    });
    for (const badCmyk of [
      { c: '0', m: '255', y: '0', k: '0' },
      { c: [0], m: [255], y: [0], k: [0] },
      Object.create(validCmyk),
      Object.assign(new Date(), validCmyk),
    ]) {
      expect(() =>
        factory.getSeparationRef({
          spotName: 'SpotCachedCmyk',
          alternate: { model: 'cmyk', cmyk: badCmyk as never },
        }),
      ).toThrow(Error);
    }
    expect(
      factory.getSeparationRef({
        spotName: 'SpotCachedCmyk',
        alternate: { model: 'cmyk', cmyk: validCmyk },
        solidity: 0.6,
      }),
    ).toBe(refCmyk);

    // P29-T05: valid Lab cached; string/non-plain lab must throw
    const refLab = factory.getSeparationRef({
      spotName: 'SpotCachedLab',
      alternate: { model: 'lab', lab: validLab },
    });
    for (const badLab of [
      { l: '50', a: '0', b: '0' },
      Object.create(validLab),
    ]) {
      expect(() =>
        factory.getSeparationRef({
          spotName: 'SpotCachedLab',
          alternate: { model: 'lab', lab: badLab as never },
        }),
      ).toThrow(Error);
    }
    expect(
      factory.getSeparationRef({
        spotName: 'SpotCachedLab',
        alternate: { model: 'lab', lab: validLab },
      }),
    ).toBe(refLab);
  });

  it('enforces Patch 30 solidities prototype isolation, process metadata validation, and PDF/X-4 MixingHints defaults (P30-T16..T25)', async () => {
    const doc = await PDFDocument.create();

    // P30-T16 & T17: __proto__ key inside solidities does not pollute prototype chain and invalid value throws
    const rawSoliditiesObj = JSON.parse('{"__proto__":{"polluted":true},"SpotA":0.5}') as Record<string, number>;
    expect(() => createPdfColorSpaceFactory(doc, { profile: 'pdfx4', solidities: rawSoliditiesObj })).toThrow(RangeError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const rawSoliditiesNum = JSON.parse('{"__proto__":0.5,"SpotA":0.5}') as Record<string, number>;
    const factoryProto = createPdfColorSpaceFactory(doc, {
      profile: 'pdfx4',
      printingOrder: ['SpotA'],
      solidities: rawSoliditiesNum,
    });
    expect(() =>
      factoryProto.getDeviceNArray({
        colorants: [{ name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } } }],
      }),
    ).not.toThrow();

    // P30-T18..T20: process colorant validates solidity and inkType in both pdfx4 and pdfx1a
    const factory1a = createPdfColorSpaceFactory(doc, { profile: 'pdfx1a' });
    expect(() =>
      factory1a.getDeviceNArray({
        colorants: [
          { name: 'Cyan', type: 'process', solidity: 99 },
          { name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } } },
        ],
      }),
    ).toThrow(/solidity/i);
    expect(() =>
      factory1a.getDeviceNArray({
        colorants: [
          { name: 'Cyan', type: 'process', inkType: 'bogus' as never },
          { name: 'SpotA', type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } } },
        ],
      }),
    ).toThrow(/inkType/i);

    // P30-T21: encodePdfSpotName rejects internal UTF-8 > 127 bytes (Korean 43 chars = 129B) and allows 42 chars (126B)
    expect(() => encodePdfSpotName('가'.repeat(42))).not.toThrow();
    expect(() => encodePdfSpotName('가'.repeat(43))).toThrow(/127/);

    // P30-T22 & T23: createPdfColorSpaceFactory & Registry reject Default key in solidities in PDF/X-4
    expect(() => createPdfColorSpaceFactory(doc, { profile: 'pdfx4', solidities: { Default: 0.5 } })).toThrow(
      /must not include the "Default" key/,
    );
    const page = doc.addPage();
    expect(() => createPdfColorSpaceRegistry(page, { profile: 'pdfx4', solidities: { Default: 0.5 } })).toThrow(
      /must not include the "Default" key/,
    );

    // P30-T24 & T25: pdfx1a cache hit does not bypass invalid process solidity/inkType
    const reg1a = createPdfColorSpaceRegistry(page, { profile: 'pdfx1a' });
    reg1a.registerDeviceN({
      colorants: [
        { name: 'Cyan', type: 'process', solidity: 0.5 },
        { name: 'SpotB', type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } } },
      ],
    });
    expect(() =>
      reg1a.registerDeviceN({
        colorants: [
          { name: 'Cyan', type: 'process', solidity: Number.NaN },
          { name: 'SpotB', type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } } },
        ],
      }),
    ).toThrow(/solidity/i);
    expect(() =>
      reg1a.registerDeviceN({
        colorants: [
          { name: 'Cyan', type: 'process', inkType: 'bogus' as never },
          { name: 'SpotB', type: 'spot', alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } } },
        ],
      }),
    ).toThrow(/inkType/i);
  });

  it('enforces Patch 31 process solidity global consistency, pdfx1a Default allowance, tint array guard, and cache key normalization (P31-T12..T22)', async () => {
    const spotA = {
      name: 'SpotA',
      type: 'spot' as const,
      alternate: { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 0, k: 0 } },
    };

    // P31-T12 (updated by WU-P35-08 / M-02): without printingOrder/solidities no /MixingHints
    // is emitted so Cyan solidity 0.4 is not recorded; subsequent printingOrder call with 0.8 succeeds.
    const doc1 = await PDFDocument.create();
    const f1 = createPdfColorSpaceFactory(doc1, { profile: 'pdfx4' });
    f1.getDeviceNArray({ colorants: [{ name: 'Cyan', type: 'process', solidity: 0.4 }, spotA] });
    expect(() =>
      f1.getDeviceNArray({
        colorants: [{ name: 'Cyan', type: 'process', solidity: 0.8 }, spotA],
        printingOrder: ['Cyan', 'SpotA'],
      }),
    ).not.toThrow();

    // P31-T13 (updated by WU-P35-08 / M-02): second call omits printingOrder/solidities so
    // it emits no /MixingHints and does not conflict with the first call's recorded Cyan: 0.8.
    const doc2 = await PDFDocument.create();
    const f2 = createPdfColorSpaceFactory(doc2, { profile: 'pdfx4' });
    f2.getDeviceNArray({
      colorants: [{ name: 'Cyan', type: 'process', solidity: 0.8 }, spotA],
      printingOrder: ['Cyan', 'SpotA'],
    });
    expect(() =>
      f2.getDeviceNArray({ colorants: [{ name: 'Cyan', type: 'process', solidity: 0.4 }, spotA] }),
    ).not.toThrow();

    // P31-T14: matching Cyan solidity 0.4 succeeds and emits no MixingHints when printingOrder omitted
    const doc3 = await PDFDocument.create();
    const f3 = createPdfColorSpaceFactory(doc3, { profile: 'pdfx4' });
    const arrNoOrder = f3.getDeviceNArray({
      colorants: [{ name: 'Cyan', type: 'process', solidity: 0.4 }, spotA],
    });
    const attrs = arrNoOrder.get(4) as PDFDict;
    expect(attrs.get(PDFName.of('MixingHints'))).toBeUndefined();
    expect(() =>
      f3.getDeviceNArray({
        colorants: [{ name: 'Cyan', type: 'process', solidity: 0.4 }, spotA],
        printingOrder: ['Cyan', 'SpotA'],
      }),
    ).not.toThrow();

    // P31-T15, T16, T17: pdfx1a allows Default key in solidities; pdfx4 still rejects
    const doc4 = await PDFDocument.create();
    const page4 = doc4.addPage();
    const pdfx1aFactory = createPdfColorSpaceFactory(doc4, {
      profile: 'pdfx1a',
      solidities: { Default: 0.5 },
    });
    expect(() =>
      createPdfColorSpaceRegistry(page4, { factory: pdfx1aFactory, solidities: { Default: 0.5 } }),
    ).not.toThrow();
    expect(() =>
      createPdfColorSpaceFactory(doc4, { profile: 'pdfx4', solidities: { Default: 0.5 } }),
    ).toThrow(/must not include the "Default" key/);

    // P31-T18, T19: buildDeviceNTintTransformPs rejects non-array / array-like weights
    expect(() => buildDeviceNTintTransformPs(null as never)).toThrow(RangeError);
    expect(() => buildDeviceNTintTransformPs(undefined as never)).toThrow(RangeError);
    expect(() => buildDeviceNTintTransformPs({ length: 1, 0: [1, 0, 0, 0] } as never)).toThrow(RangeError);

    // P31-T20, T21, T22: cache key normalization for process unused metadata and empty printingOrder
    for (const profile of ['pdfx4', 'pdfx1a'] as const) {
      const d = await PDFDocument.create();
      const p = d.addPage();
      const reg = createPdfColorSpaceRegistry(p, { profile });
      const k1 = reg.registerDeviceN({ colorants: [{ name: 'Cyan', type: 'process' }, spotA] });
      const k2 = reg.registerDeviceN({
        colorants: [
          { name: 'Cyan', type: 'process', cmyk: { c: 0, m: 255, y: 0, k: 0 }, inkType: 'normal' },
          spotA,
        ],
      });
      expect(k2.toString()).toBe(k1.toString());
    }

    const doc5 = await PDFDocument.create();
    const page5 = doc5.addPage();
    const reg5 = createPdfColorSpaceRegistry(page5, { profile: 'pdfx4' });
    const kBase = reg5.registerDeviceN({ colorants: [spotA] });
    const kEmptyOrder = reg5.registerDeviceN({ colorants: [spotA], printingOrder: [] });
    expect(kEmptyOrder.toString()).toBe(kBase.toString());

    const reg6 = createPdfColorSpaceRegistry(doc5.addPage(), { profile: 'pdfx4' });
    reg6.registerDeviceN({ colorants: [{ name: 'Cyan', type: 'process' }, spotA] });
    expect(() =>
      reg6.registerDeviceN({
        colorants: [{ name: 'Cyan', type: 'process', inkType: 'bogus' as never }, spotA],
      }),
    ).toThrow(/inkType/i);
  });

  it('does not pollute recordedSolidities when process solidity is omitted from MixingHints (P35-T08)', async () => {
    const spotA = {
      name: 'SpotA',
      type: 'spot' as const,
      alternate: { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 0, k: 0 } },
    };
    const doc = await PDFDocument.create();
    const factory = createPdfColorSpaceFactory(doc, { profile: 'pdfx4' });
    // Neither call emits /MixingHints because printingOrder and solidities are omitted.
    expect(() =>
      factory.getDeviceNArray({ colorants: [{ name: 'Cyan', type: 'process', solidity: 0.5 }, spotA] }),
    ).not.toThrow();
    expect(() =>
      factory.getDeviceNArray({ colorants: [{ name: 'Cyan', type: 'process', solidity: 0.8 }, spotA] }),
    ).not.toThrow();

    // With printingOrder, conflicting process solidities still throw.
    const doc2 = await PDFDocument.create();
    const f2 = createPdfColorSpaceFactory(doc2, { profile: 'pdfx4' });
    f2.getDeviceNArray({
      colorants: [{ name: 'Cyan', type: 'process', solidity: 0.5 }, spotA],
      printingOrder: ['Cyan', 'SpotA'],
    });
    expect(() =>
      f2.getDeviceNArray({
        colorants: [{ name: 'Cyan', type: 'process', solidity: 0.8 }, spotA],
        printingOrder: ['Cyan', 'SpotA'],
      }),
    ).toThrow(/Conflicting \/Solidities value for "Cyan"/);
  });

  it('rejects non-string/Uint8Array inputs and oversized byte arrays in encodePdfSpotName (P47 / WU-P47-12)', () => {
    expect(() => encodePdfSpotName(null as unknown as string)).toThrow(TypeError);
    expect(() => encodePdfSpotName(123 as unknown as string)).toThrow(TypeError);
    expect(() => encodePdfSpotName(new Uint8Array(1024 * 1024).fill(0xff))).toThrow(
      /127-byte internal length limit/,
    );
    expect(() => encodePdfSpotName('a'.repeat(128))).toThrow(/127-byte internal length limit/);
  });
});
