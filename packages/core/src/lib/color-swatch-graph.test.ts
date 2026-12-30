import { describe, expect, it } from 'vitest';
import {
  SYSTEM_SWATCH_BLACK,
  SYSTEM_SWATCH_NONE,
  SYSTEM_SWATCH_PAPER,
  SYSTEM_SWATCH_REGISTRATION,
  createDefaultSystemSwatches,
  type BaseColorSwatch,
  type CMYKColor,
  type CMYKColorSet,
  type ColorSwatchEntry,
  type MixedInkColorSwatch,
  type MixedInkComponent,
  type MixedInkGroupDef,
  type TintColorSwatch,
} from './color-swatch.js';
import {
  MAX_PDF_NAME_BYTES,
  MAX_PDF_NAME_ENCODED_BYTES,
  collectSwatchDependents,
  getEncodedPdfNameByteLength,
  getPdfNameInternalByteLength,
  isSpotSwatch,
  isValidMixedInkSpotComponent,
  isValidSpotPlateName,
  validateMixedInkGroups,
  validateSwatchGraph,
  type SwatchGraphIssueCode,
} from './color-swatch-graph.js';

const legacyCmyk = (): CMYKColor => ({ c: 0, m: 255, y: 255, k: 0 });

const makeSpotBase = (
  spotName = 'Spot A',
  overrides: Partial<BaseColorSwatch> = {},
): BaseColorSwatch =>
  ({
    kind: 'base',
    colorType: 'spot',
    colorModel: 'cmyk',
    cmyk: { c: 0, m: 255, y: 255, k: 0 },
    spotName,
    ...overrides,
  }) as BaseColorSwatch;

const makeProcessBase = (overrides: Partial<BaseColorSwatch> = {}): BaseColorSwatch =>
  ({
    kind: 'base',
    colorType: 'process',
    colorModel: 'cmyk',
    cmyk: { c: 255, m: 0, y: 0, k: 0 },
    ...overrides,
  }) as BaseColorSwatch;

const makeTint = (parentName: string, tint = 50): TintColorSwatch => ({
  kind: 'tint',
  parentName,
  tint,
});

const makeMixed = (components: MixedInkComponent[]): MixedInkColorSwatch => ({
  kind: 'mixed-ink',
  components,
});

const issueCodes = (set: CMYKColorSet): SwatchGraphIssueCode[] =>
  validateSwatchGraph(set).map((issue) => issue.code);

describe('validateSwatchGraph — valid graphs', () => {
  it('accepts legacy, base, tint, lab and mixed-ink swatches', () => {
    const set: CMYKColorSet = {
      Cyan: legacyCmyk(),
      'Spot A': makeSpotBase(),
      'Spot A 50': makeTint('Spot A', 50),
      'Spot A Lab': makeSpotBase('Spot A Lab', {
        colorModel: 'lab',
        lab: { l: 53, a: 80, b: 67 },
      }),
      Mix: makeMixed([
        { name: 'Cyan', type: 'process', tint: 100 },
        { name: 'Spot A', type: 'spot', tint: 50 },
      ]),
    };
    expect(validateSwatchGraph(set)).toEqual([]);
  });

  it('accepts the four default reserved system swatches untouched', () => {
    expect(validateSwatchGraph(createDefaultSystemSwatches())).toEqual([]);
  });

  it('accepts boundary values for CMYK, Lab, solidity and tint', () => {
    const set: CMYKColorSet = {
      MinMax: makeProcessBase({
        cmyk: { c: 0, m: 255, y: 0, k: 255 },
        solidity: 1,
      }),
      LabMin: makeSpotBase('LabMin', {
        colorModel: 'lab',
        lab: { l: 0, a: -128, b: -128 },
        solidity: 0,
      }),
      LabMax: makeSpotBase('LabMax', {
        colorModel: 'lab',
        lab: { l: 100, a: 127, b: 127 },
      }),
      TintMin: makeTint('MinMax', 0),
      TintMax: makeTint('MinMax', 100),
      Mix: makeMixed([
        { name: 'Black', type: 'process', tint: 0 },
        { name: 'Spot A', type: 'spot', tint: 100 },
      ]),
      'Spot A': makeSpotBase(),
    };
    expect(validateSwatchGraph(set)).toEqual([]);
  });
});

describe('validateSwatchGraph — all 15 SwatchGraphIssueCode cases', () => {
  it('reserved-name-default: rejects the "default" key', () => {
    expect(issueCodes({ default: legacyCmyk() })).toEqual(['reserved-name-default']);
  });

  it('system-swatch-mutation: rejects changing [Registration] to process', () => {
    const defaults = createDefaultSystemSwatches();
    const registration = defaults[SYSTEM_SWATCH_REGISTRATION];
    expect(registration).toBeDefined();
    const mutated: CMYKColorSet = {
      [SYSTEM_SWATCH_REGISTRATION]: { ...registration!, colorType: 'process' },
    };
    expect(issueCodes(mutated)).toContain('system-swatch-mutation');
  });

  it('system-swatch-mutation: detects cmyk/role/name/type tampering of reserved swatches', () => {
    const defaults = createDefaultSystemSwatches();
    const black = defaults[SYSTEM_SWATCH_BLACK]!;
    expect(issueCodes({ [SYSTEM_SWATCH_BLACK]: { ...black, cmyk: { c: 0, m: 0, y: 0, k: 0 } } })).toEqual([
      'system-swatch-mutation',
    ]);
    expect(
      issueCodes({ [SYSTEM_SWATCH_PAPER]: { ...defaults[SYSTEM_SWATCH_PAPER]!, systemRole: 'none' } }),
    ).toEqual(['system-swatch-mutation']);
    expect(issueCodes({ [SYSTEM_SWATCH_NONE]: legacyCmyk() })).toEqual(['system-swatch-mutation']);
    expect(issueCodes({ [SYSTEM_SWATCH_NONE]: makeTint('Other', 50) })).toContain(
      'system-swatch-mutation',
    );
    expect(issueCodes({ 'My Black': { ...black } })).toEqual(['system-swatch-mutation']);
    expect(issueCodes({ 'My Registration': { ...defaults[SYSTEM_SWATCH_REGISTRATION]! } })).toEqual([
      'system-swatch-mutation',
    ]);
  });

  it('missing-parent: rejects a tint whose parent key does not exist', () => {
    expect(issueCodes({ Tint: makeTint('Ghost', 50) })).toEqual(['missing-parent']);
  });

  it('missing-parent: rejects a tint with an empty parent name', () => {
    expect(issueCodes({ Tint: makeTint('', 50) })).toEqual(['missing-parent']);
  });

  it('detects alternate and ink metadata added to canonical system black', () => {
    const black = createDefaultSystemSwatches()[SYSTEM_SWATCH_BLACK]!;
    for (const fields of [
      { solidity: 0.5 }, { inkType: 'opaque' as const },
      { linkedExternal: true }, { lab: { l: 50, a: 0, b: 0 } },
      { description: 'hacked' },
      { bookRef: { bookId: 'book', bookName: 'Book', code: 'CODE' } },
    ]) {
      expect(issueCodes({ [SYSTEM_SWATCH_BLACK]: { ...black, ...fields } }))
        .toEqual(['system-swatch-mutation']);
    }
  });

  it('tint-parent-not-base: rejects tint -> tint nesting without a cycle', () => {
    const set: CMYKColorSet = {
      Base: makeSpotBase('Base'),
      TintA: makeTint('Base', 50),
      TintB: makeTint('TintA', 50),
    };
    expect(issueCodes(set)).toEqual(['tint-parent-not-base']);
  });

  it('tint-parent-not-base: rejects [None]/[Paper] parents but allows [Black]/[Registration]', () => {
    const base = createDefaultSystemSwatches();
    expect(issueCodes({ ...base, TintNone: makeTint(SYSTEM_SWATCH_NONE, 50) })).toEqual([
      'tint-parent-not-base',
    ]);
    expect(issueCodes({ ...base, TintPaper: makeTint(SYSTEM_SWATCH_PAPER, 50) })).toEqual([
      'tint-parent-not-base',
    ]);
    expect(issueCodes({ ...base, TintBlack: makeTint(SYSTEM_SWATCH_BLACK, 50) })).toEqual([]);
    expect(
      issueCodes({ ...base, TintReg: makeTint(SYSTEM_SWATCH_REGISTRATION, 50) }),
    ).toEqual([]);
  });

  it('tint-parent-not-base: rejects a mixed-ink parent', () => {
    const set: CMYKColorSet = {
      SpotA: makeSpotBase('SpotA'),
      Mix: makeMixed([
        { name: 'Cyan', type: 'process', tint: 50 },
        { name: 'SpotA', type: 'spot', tint: 50 },
      ]),
      Tint: makeTint('Mix', 50),
    };
    expect(issueCodes(set)).toEqual(['tint-parent-not-base']);
  });

  it('cycle: rejects a self-referencing tint with only the cycle code', () => {
    expect(issueCodes({ Tint: makeTint('Tint', 50) })).toEqual(['cycle']);
  });

  it('cycle: rejects a two-tint cycle', () => {
    const set: CMYKColorSet = {
      TintA: makeTint('TintB', 50),
      TintB: makeTint('TintA', 50),
    };
    expect(issueCodes(set)).toEqual(['cycle', 'cycle']);
  });

  it('cycle: rejects a cycle reachable through a chain', () => {
    const set: CMYKColorSet = {
      TintA: makeTint('TintB', 50),
      TintB: makeTint('TintC', 50),
      TintC: makeTint('TintB', 50),
    };
    expect(issueCodes(set)).toEqual(['cycle', 'cycle', 'cycle']);
  });

  it('invalid-tint: rejects out-of-range or non-finite tint percentages', () => {
    const base = makeSpotBase('Base');
    expect(issueCodes({ Base: base, Tint: makeTint('Base', 120) })).toEqual(['invalid-tint']);
    expect(issueCodes({ Base: base, Tint: makeTint('Base', -1) })).toEqual(['invalid-tint']);
    expect(issueCodes({ Base: base, Tint: makeTint('Base', Number.NaN) })).toEqual([
      'invalid-tint',
    ]);
    expect(
      issueCodes({
        Base: base,
        Mix: makeMixed([
          { name: 'Base', type: 'spot', tint: 150 },
        ]),
      }),
    ).toEqual(['invalid-tint']);
  });

  it('invalid-cmyk-range: rejects out-of-range base and legacy CMYK channels', () => {
    expect(
      issueCodes({
        Bad: makeProcessBase({ cmyk: { c: 300, m: 0, y: 0, k: 0 } }),
      }),
    ).toEqual(['invalid-cmyk-range']);
    expect(issueCodes({ Bad: { c: 0, m: -1, y: 0, k: 0 } })).toEqual(['invalid-cmyk-range']);
    expect(
      issueCodes({
        Bad: makeSpotBase('Bad', { cmyk: { c: 0, m: 0, y: 0, k: Number.NaN } }),
      }),
    ).toEqual(['invalid-cmyk-range']);
  });

  it('invalid-lab-range: rejects out-of-range Lab channels when lab is present', () => {
    const lab = (l: number, a: number, b: number): CMYKColorSet => ({
      Lab: makeSpotBase('Lab', { colorModel: 'lab', lab: { l, a, b } }),
    });
    expect(issueCodes(lab(120, 0, 0))).toEqual(['invalid-lab-range']);
    expect(issueCodes(lab(50, 128, 0))).toEqual(['invalid-lab-range']);
    expect(issueCodes(lab(50, 0, -129))).toEqual(['invalid-lab-range']);
    expect(issueCodes(lab(Number.NaN, 0, 0))).toEqual(['invalid-lab-range']);
  });

  it('missing-lab: rejects a Lab-model swatch without lab values', () => {
    expect(
      issueCodes({
        Lab: makeSpotBase('Lab', { colorModel: 'lab' }),
      }),
    ).toEqual(['missing-lab']);
  });

  it('invalid-channel-count: rejects mixed inks with fewer than 1 or more than 16 components', () => {
    const set: CMYKColorSet = {};
    const components: MixedInkComponent[] = [];
    for (let i = 0; i < 17; i++) {
      const name = `Spot ${i}`;
      set[name] = makeSpotBase(name);
      components.push({ name, type: 'spot', tint: 50 });
    }
    set.Mix = makeMixed(components);
    expect(issueCodes(set)).toEqual(['invalid-channel-count']);

    expect(issueCodes({ Mix: makeMixed([]) })).toEqual([
      'invalid-channel-count',
      'missing-spot-in-mixed-ink',
    ]);
  });

  it('duplicate-component: rejects duplicated mixed-ink component names', () => {
    const set: CMYKColorSet = {
      'Spot A': makeSpotBase('Spot A'),
      Mix: makeMixed([
        { name: 'Cyan', type: 'process', tint: 100 },
        { name: 'Cyan', type: 'process', tint: 50 },
        { name: 'Spot A', type: 'spot', tint: 100 },
      ]),
    };
    const issues = validateSwatchGraph(set);
    expect(issues.map((issue) => issue.code)).toEqual(['duplicate-component']);
    expect(issues[0]?.componentName).toBe('Cyan');
  });

  it('missing-spot-in-mixed-ink: rejects process-only mixed inks', () => {
    expect(
      issueCodes({
        Mix: makeMixed([{ name: 'Cyan', type: 'process', tint: 100 }]),
      }),
    ).toEqual(['missing-spot-in-mixed-ink']);
  });

  it('invalid-mixed-component-ref: rejects [Registration] and other system swatches as spot components', () => {
    const set: CMYKColorSet = {
      ...createDefaultSystemSwatches(),
      Mix: makeMixed([
        { name: SYSTEM_SWATCH_REGISTRATION, type: 'spot', tint: 100 },
        { name: 'Cyan', type: 'process', tint: 50 },
      ]),
    };
    expect(issueCodes(set)).toEqual(['invalid-mixed-component-ref', 'missing-spot-in-mixed-ink']);
    expect(isSpotSwatch('Mix', set)).toBe(false);
    expect(issueCodes({ Mix: makeMixed([{ name: 'Missing', type: 'spot', tint: 50 }]) }))
      .toEqual(['invalid-mixed-component-ref', 'missing-spot-in-mixed-ink']);
  });

  it('invalid-mixed-component-ref: rejects invalid process/spot references', () => {
    const set: CMYKColorSet = {
      'Spot A': makeSpotBase('Spot A'),
      Mix: makeMixed([
        { name: 'Spot A', type: 'spot', tint: 100 },
        { name: 'Missing Spot', type: 'spot', tint: 100 },
      ]),
    };
    expect(issueCodes(set)).toEqual(['invalid-mixed-component-ref']);

    expect(
      issueCodes({
        Mix: makeMixed([
          { name: 'Orange', type: 'process', tint: 100 },
        ]),
      }),
    ).toEqual(['invalid-mixed-component-ref', 'missing-spot-in-mixed-ink']);

    expect(
      issueCodes({
        'Process Base': makeProcessBase(),
        'Spot A': makeSpotBase('Spot A'),
        Mix: makeMixed([
          { name: 'Spot A', type: 'spot', tint: 100 },
          { name: 'Process Base', type: 'spot', tint: 100 },
        ]),
      }),
    ).toEqual(['invalid-mixed-component-ref']);

    expect(
      issueCodes({
        'Spot A': makeSpotBase('Spot A'),
        Mix: makeMixed([
          { name: 'Spot A', type: 'spot', tint: 100 },
          { name: 'Spot A', type: 'bogus' as unknown as 'spot', tint: 100 },
        ]),
      }),
    ).toEqual(['duplicate-component', 'invalid-mixed-component-ref']);
  });

  it('reserved-spot-name: rejects spotName All/None except registration', () => {
    expect(issueCodes({ Spot: makeSpotBase('All') })).toEqual(['reserved-spot-name']);
    expect(issueCodes({ Spot: makeSpotBase('None') })).toEqual(['reserved-spot-name']);
    const withoutSpotName: BaseColorSwatch = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 0, y: 0, k: 0 },
    };
    expect(issueCodes({ All: withoutSpotName })).toEqual(['reserved-spot-name']);
  });

  it('invalid-solidity: rejects solidity outside 0–1', () => {
    expect(issueCodes({ Spot: makeSpotBase('Spot', { solidity: 1.5 }) })).toEqual([
      'invalid-solidity',
    ]);
    expect(issueCodes({ Spot: makeSpotBase('Spot', { solidity: -0.1 }) })).toEqual([
      'invalid-solidity',
    ]);
    expect(issueCodes({ Spot: makeSpotBase('Spot', { solidity: Number.NaN }) })).toEqual([
      'invalid-solidity',
    ]);
  });
});

describe('collectSwatchDependents', () => {
  const buildSet = (): CMYKColorSet => ({
    'Spot A': makeSpotBase('Spot A'),
    'Tint A': makeTint('Spot A', 40),
    'Mixed A': makeMixed([
      { name: 'Spot A', type: 'spot', tint: 30 },
      { name: 'Yellow', type: 'process', tint: 100 },
    ]),
    'Tint B': makeTint('Other', 20),
    Legacy: legacyCmyk(),
  });

  it('returns tint and mixed-ink dependents in document order', () => {
    expect(collectSwatchDependents('Spot A', buildSet())).toEqual(['Tint A', 'Mixed A']);
  });

  it('does not treat process colorant names in mixed inks as swatch dependencies', () => {
    expect(collectSwatchDependents('Yellow', buildSet())).toEqual([]);
  });

  it('returns only real tint/spot dependencies when a user swatch shares a process colorant name', () => {
    const set: CMYKColorSet = {
      Yellow: legacyCmyk(),
      'Tint Yellow': makeTint('Yellow', 30),
      'Spot A': makeSpotBase('Spot A'),
      'Mixed A': makeMixed([
        { name: 'Yellow', type: 'process', tint: 100 },
        { name: 'Spot A', type: 'spot', tint: 100 },
      ]),
    };
    expect(collectSwatchDependents('Yellow', set)).toEqual(['Tint Yellow']);
  });

  it('returns an empty array when nothing depends on the name', () => {
    expect(collectSwatchDependents('Missing', buildSet())).toEqual([]);
  });
});

describe('isSpotSwatch', () => {
  const set: CMYKColorSet = {
    Legacy: legacyCmyk(),
    ProcessBase: makeProcessBase(),
    'Spot A': makeSpotBase('Spot A'),
    'Tint A': makeTint('Spot A', 50),
    'Nested Tint': makeTint('Tint A', 50),
    'Tint Process': makeTint('ProcessBase', 50),
    'Tint Legacy': makeTint('Legacy', 50),
    'Mixed Spot': makeMixed([
      { name: 'Cyan', type: 'process', tint: 50 },
      { name: 'Spot A', type: 'spot', tint: 50 },
    ]),
    'Mixed Process': makeMixed([{ name: 'Cyan', type: 'process', tint: 50 }]),
    'Cyclic A': makeTint('Cyclic B', 50),
    'Cyclic B': makeTint('Cyclic A', 50),
    ...createDefaultSystemSwatches(),
  };

  it('returns true for custom base spot swatches only', () => {
    expect(isSpotSwatch('Spot A', set)).toBe(true);
  });

  it('returns false for all four reserved system swatches including [Registration]', () => {
    expect(isSpotSwatch(SYSTEM_SWATCH_NONE, set)).toBe(false);
    expect(isSpotSwatch(SYSTEM_SWATCH_PAPER, set)).toBe(false);
    expect(isSpotSwatch(SYSTEM_SWATCH_BLACK, set)).toBe(false);
    expect(isSpotSwatch(SYSTEM_SWATCH_REGISTRATION, set)).toBe(false);
  });

  it('excludes process, missing and cyclic targets from spot classification', () => {
    for (const name of ['ProcessBase', 'Missing', 'Mix']) {
      expect(isSpotSwatch('Mix', {
        ...set,
        Mix: makeMixed([{ name, type: 'spot', tint: 50 }]),
      })).toBe(false);
    }
  });

  it('resolves spot tints (1-level base parent only) and mixed inks with spot components', () => {
    expect(isSpotSwatch('Tint A', set)).toBe(true);
    expect(isSpotSwatch('Nested Tint', set)).toBe(false);
    expect(isSpotSwatch('Mixed Spot', set)).toBe(true);
  });

  it('returns false for process, legacy, missing, cyclic and process-only swatches', () => {
    expect(isSpotSwatch('Legacy', set)).toBe(false);
    expect(isSpotSwatch('ProcessBase', set)).toBe(false);
    expect(isSpotSwatch('Tint Process', set)).toBe(false);
    expect(isSpotSwatch('Tint Legacy', set)).toBe(false);
    expect(isSpotSwatch('Mixed Process', set)).toBe(false);
    expect(isSpotSwatch('Missing', set)).toBe(false);
    expect(isSpotSwatch('Cyclic A', set)).toBe(false);
  });
});

describe('isValidMixedInkSpotComponent nested rejection (WU-11-04)', () => {
  it('rejects a mixed-ink component that targets another mixed-ink', () => {
    const set: CMYKColorSet = {
      Spot: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 255, k: 0 },
      },
      Inner: {
        kind: 'mixed-ink',
        components: [{ name: 'Spot', type: 'spot', tint: 100 }],
      },
      Outer: {
        kind: 'mixed-ink',
        components: [{ name: 'Inner', type: 'spot', tint: 100 }],
      },
    };
    expect(isSpotSwatch('Inner', set)).toBe(true);
    expect(isSpotSwatch('Outer', set)).toBe(false);
  });
});

describe('validateMixedInkSwatch spot tint reference parity (WU-12-14 / P1-L5)', () => {
  it('rejects a tint-referenced spot component in both validation APIs (direct spot base only)', () => {
    const set: CMYKColorSet = {
      'Spot A': makeSpotBase('Spot A'),
      'Spot A 50': makeTint('Spot A', 50),
      Mix: makeMixed([{ name: 'Spot A 50', type: 'spot', tint: 100 }]),
    };
    expect(isValidMixedInkSpotComponent(set, 'Spot A 50')).toBe(false);
    expect(issueCodes(set)).toEqual([
      'invalid-mixed-component-ref',
      'missing-spot-in-mixed-ink',
    ]);
    expect(isSpotSwatch('Mix', set)).toBe(false);
  });

  it('still rejects process tint and cyclic tint references', () => {
    const processTint: CMYKColorSet = {
      CyanBase: makeProcessBase(),
      'Cyan 50': makeTint('CyanBase', 50),
      Mix: makeMixed([{ name: 'Cyan 50', type: 'spot', tint: 100 }]),
    };
    expect(isValidMixedInkSpotComponent(processTint, 'Cyan 50')).toBe(false);
    expect(issueCodes(processTint)).toEqual([
      'invalid-mixed-component-ref',
      'missing-spot-in-mixed-ink',
    ]);
    const cyclic: CMYKColorSet = {
      'Cycle A': makeTint('Cycle B', 50),
      'Cycle B': makeTint('Cycle A', 50),
      Mix: makeMixed([{ name: 'Cycle A', type: 'spot', tint: 100 }]),
    };
    expect(isValidMixedInkSpotComponent(cyclic, 'Cycle A')).toBe(false);
    expect(issueCodes(cyclic)).toEqual(expect.arrayContaining([
      'invalid-mixed-component-ref',
      'missing-spot-in-mixed-ink',
    ]));
  });
});

describe('Patch 15 WU-P15-07~10: spotName, prototype keys, duplicate spotName, transitive dependents, groups', () => {
  it('rejects empty, whitespace-only, padded, and trimmed reserved spotNames (P1-H2, P1-M2)', () => {
    for (const bad of ['', '   ', ' PANTONE 185 C ', ' All ', ' None ']) {
      const issues = validateSwatchGraph({
        Bad: makeSpotBase(bad),
      });
      expect(issues.length).toBeGreaterThan(0);
    }
  });

  it('blocks forbidden prototype keys (P1-M4)', () => {
    const set: CMYKColorSet = {};
    Object.defineProperty(set, '__proto__', {
      value: makeProcessBase(),
      enumerable: true,
      configurable: true,
    });
    expect(issueCodes(set)).toContain('forbidden-swatch-key');

    const withCtor: CMYKColorSet = {};
    Object.defineProperty(withCtor, 'constructor', {
      value: makeProcessBase(),
      enumerable: true,
      configurable: true,
    });
    expect(issueCodes(withCtor)).toContain('forbidden-swatch-key');
  });

  it('detects duplicate resolved spotName in mixed ink (P1-M3)', () => {
    const set: CMYKColorSet = {
      Red1: makeSpotBase('PANTONE 185 C'),
      Red2: makeSpotBase('PANTONE 185 C'),
      Mix: makeMixed([
        { name: 'Red1', type: 'spot', tint: 50 },
        { name: 'Red2', type: 'spot', tint: 50 },
      ]),
    };
    expect(issueCodes(set)).toContain('duplicate-mixed-ink-spot-name');
  });

  it('collects transitive dependents and tolerates null entries (P1-L3)', () => {
    const set = {
      SpotA: makeSpotBase('SpotA'),
      TintA: makeTint('SpotA', 50),
      TintB: makeTint('TintA', 50),
      MixViaTint: makeMixed([{ name: 'TintA', type: 'spot', tint: 50 }]),
      Broken: null,
    } as unknown as CMYKColorSet;
    const deps = collectSwatchDependents('SpotA', set);
    expect(deps).toEqual(expect.arrayContaining(['TintA', 'TintB', 'MixViaTint']));
  });

  it('accepts inkType: normal on system swatch and rejects extra props (P1-L4)', () => {
    const defaults = createDefaultSystemSwatches();
    const blackBase = defaults[SYSTEM_SWATCH_BLACK];
    expect(blackBase).toBeDefined();
    if (!blackBase) return;
    const blackWithNormal: BaseColorSwatch = { ...blackBase, inkType: 'normal' };
    expect(validateSwatchGraph({ [SYSTEM_SWATCH_BLACK]: blackWithNormal })).toEqual([]);

    const blackWithExtra = { ...blackBase, malicious: true } as unknown as BaseColorSwatch;
    expect(issueCodes({ [SYSTEM_SWATCH_BLACK]: blackWithExtra })).toContain('system-swatch-mutation');

    const blackWithNestedExtra: BaseColorSwatch = {
      ...blackBase,
      cmyk: { c: 0, m: 0, y: 0, k: 255, extra: 1 } as unknown as CMYKColor,
    };
    expect(issueCodes({ [SYSTEM_SWATCH_BLACK]: blackWithNestedExtra })).toContain('system-swatch-mutation');
  });

  it('validates MixedInkGroupDef entries (P1-L6)', () => {
    const swatches: CMYKColorSet = {
      SpotA: makeSpotBase('PANTONE 185 C'),
    };
    expect(
      validateMixedInkGroups(
        [
          {
            id: 'g1',
            name: 'Valid',
            inks: [
              { name: 'Cyan', type: 'process', initialPct: 10, repeat: 2, incrementPct: 20 },
              { name: 'SpotA', type: 'spot', initialPct: 20, repeat: 2, incrementPct: 20 },
            ],
          },
        ],
        swatches,
      ),
    ).toEqual([]);

    const invalid = validateMixedInkGroups(
      [
        {
          id: '  ',
          name: 'Bad',
          inks: [
            { name: 'Orange', type: 'process', initialPct: 10, repeat: 1, incrementPct: 10 },
            { name: 'MissingSpot', type: 'spot', initialPct: 50, repeat: 5, incrementPct: 20 },
          ],
        },
      ],
      swatches,
    );
    expect(invalid.length).toBeGreaterThanOrEqual(4);
  });
});

describe('Patch 15.2 WU-P15.2-01~04: legacy NaN/unknown kind, base metadata, group limits, isSpot parity', () => {
  it('flags non-finite legacy CMYK, null entries, and unknown kinds (R1-H1)', () => {
    expect(issueCodes({ A: { c: Number.NaN, m: 0, y: 0, k: 0 } })).toContain('invalid-cmyk-range');
    expect(issueCodes({ A: { c: Number.POSITIVE_INFINITY, m: 0, y: 0, k: 0 } })).toContain('invalid-cmyk-range');
    expect(issueCodes({ A: { kind: 'bogus' } as unknown as BaseColorSwatch })).toContain('invalid-swatch-entry');
    expect(issueCodes({ A: null as unknown as BaseColorSwatch })).toContain('invalid-swatch-entry');
  });

  it('validates non-system BaseColorSwatch colorType, colorModel, inkType, and bookRef (R1-M2)', () => {
    expect(
      issueCodes({
        Bad: {
          kind: 'base',
          colorType: 'invalid' as 'process',
          colorModel: 'rgb' as 'cmyk',
          cmyk: { c: 0, m: 0, y: 0, k: 0 },
          inkType: 'bogus' as 'normal',
          bookRef: { bookId: 123, bookName: '', code: null } as unknown as BaseColorSwatch['bookRef'],
        },
      }).filter((c) => c === 'invalid-swatch-entry').length,
    ).toBe(4);
  });

  it('rejects 0-spot, duplicate-ink, and >16 channel mixed-ink groups (R1-M3)', () => {
    const swatches: CMYKColorSet = {
      SpotA: makeSpotBase('PANTONE 185 C'),
      ...Object.fromEntries(
        Array.from({ length: 17 }, (_, i) => [`S${i}`, makeSpotBase(`SPOT ${i}`)]),
      ),
    };
    const zeroSpot = validateMixedInkGroups(
      [{ id: 'g0', name: 'ZeroSpot', inks: [{ name: 'Cyan', type: 'process', initialPct: 10, repeat: 0, incrementPct: 0 }] }],
      swatches,
    );
    expect(zeroSpot.map((i) => i.code)).toContain('missing-spot-in-mixed-ink');

    const dupInk = validateMixedInkGroups(
      [{
        id: 'gd',
        name: 'Dup',
        inks: [
          { name: 'SpotA', type: 'spot', initialPct: 10, repeat: 0, incrementPct: 0 },
          { name: 'SpotA', type: 'spot', initialPct: 20, repeat: 0, incrementPct: 0 },
        ],
      }],
      swatches,
    );
    expect(dupInk.map((i) => i.code)).toContain('duplicate-component');

    const tooMany = validateMixedInkGroups(
      [{
        id: 'gm',
        name: 'Many',
        inks: Array.from({ length: 17 }, (_, i) => ({
          name: `S${i}`,
          type: 'spot' as const,
          initialPct: 10,
          repeat: 0,
          incrementPct: 0,
        })),
      }],
      swatches,
    );
    expect(tooMany.map((i) => i.code)).toContain('invalid-channel-count');
  });

  it('matches case-insensitive trimmed reserved spot names in isSpotSwatch (R1-M1)', () => {
    const set: CMYKColorSet = {
      AllLower: makeSpotBase('all'),
      PaddedCyan: makeSpotBase(' Cyan '),
      ValidSpot: makeSpotBase('PANTONE 185 C'),
    };
    expect(isSpotSwatch('AllLower', set)).toBe(false);
    expect(isSpotSwatch('PaddedCyan', set)).toBe(false);
    expect(isSpotSwatch('ValidSpot', set)).toBe(true);
  });
});

describe('Patch 15.3 WU-P15.3-01~03: mixed-ink group spotName dup, invalid spot missing-spot, padded isSpot, legacy extra keys', () => {
  it('detects duplicate resolved spotName across distinct swatch keys in validateMixedInkGroups (F1-M1)', () => {
    const swatches: CMYKColorSet = {
      SpotA: makeSpotBase('PANTONE 185 C'),
      SpotB: makeSpotBase('pantone 185 c'),
    };
    const issues = validateMixedInkGroups(
      [{
        id: 'g1',
        name: 'DupSpot',
        inks: [
          { name: 'SpotA', type: 'spot', initialPct: 10, repeat: 0, incrementPct: 0 },
          { name: 'SpotB', type: 'spot', initialPct: 20, repeat: 0, incrementPct: 0 },
        ],
      }],
      swatches,
    );
    expect(issues.map((i) => i.code)).toContain('duplicate-mixed-ink-spot-name');
  });

  it('emits both invalid-mixed-ink-group and missing-spot-in-mixed-ink when only invalid spot exists (F1-M2)', () => {
    const issues = validateMixedInkGroups(
      [{
        id: 'g1',
        name: 'BadOnly',
        inks: [{ name: 'DoesNotExist', type: 'spot', initialPct: 10, repeat: 0, incrementPct: 0 }],
      }],
      {},
    );
    const codes = issues.map((i) => i.code);
    expect(codes).toContain('invalid-mixed-ink-group');
    expect(codes).toContain('missing-spot-in-mixed-ink');
  });

  it('rejects leading/trailing whitespace in isSpotSwatch (F1-M3)', () => {
    const set: CMYKColorSet = {
      '  Brand  ': makeSpotBase('  Brand  '),
      PaddedSpot: makeSpotBase(' PANTONE 185 C '),
    };
    expect(isSpotSwatch('  Brand  ', set)).toBe(false);
    expect(isSpotSwatch('PaddedSpot', set)).toBe(false);
  });

  it('rejects extra properties on legacy CMYK swatches in validateSwatchGraph (F1-L2)', () => {
    expect(
      issueCodes({
        Extra: { c: 0, m: 0, y: 0, k: 0, extra: 1 } as unknown as CMYKColor,
      }),
    ).toContain('invalid-swatch-entry');
  });

  it('rejects control chars and PDF delimiters in spotName and padded group.id (WU-P16-07)', () => {
    for (const bad of ['Spot\x00Null', 'Spot\nLine', 'Spot/Slash', 'Spot#Hash']) {
      expect(issueCodes({ Bad: makeSpotBase(bad) })).toContain('invalid-spot-name');
      expect(isSpotSwatch('Bad', { Bad: makeSpotBase(bad) })).toBe(false);
    }
    const groupIssues = validateMixedInkGroups(
      [{ id: ' g1 ', name: 'Padded', inks: [{ name: 'SpotA', type: 'spot', initialPct: 10, repeat: 0, incrementPct: 0 }] }],
      { SpotA: makeSpotBase('PANTONE 185 C') },
    );
    expect(groupIssues.map((i) => i.code)).toContain('invalid-mixed-ink-group');
  });

  it('rejects extra keys on base, cmyk, lab, tint, mixed-ink, and component and skips __proto__ in collectSwatchDependents (WU-P16-09)', () => {
    expect(
      issueCodes({
        BadTint: { kind: 'tint', parentName: 'Base', tint: 50, extra: 1 } as unknown as TintColorSwatch,
        Base: makeSpotBase('PANTONE 185 C'),
      }),
    ).toContain('invalid-swatch-entry');
    expect(
      issueCodes({
        Base: makeSpotBase('PANTONE 185 C'),
        BadMix: {
          kind: 'mixed-ink',
          components: [{ name: 'Base', type: 'spot', tint: 50, extra: 1 }],
        } as unknown as MixedInkColorSwatch,
      }),
    ).toContain('invalid-swatch-entry');
    const parsed = JSON.parse(
      '{"Spot":{"kind":"base","colorType":"spot","colorModel":"cmyk","cmyk":{"c":0,"m":255,"y":255,"k":0}},"__proto__":{"kind":"tint","parentName":"Spot","tint":50}}',
    ) as CMYKColorSet;
    expect(collectSwatchDependents('Spot', parsed)).not.toContain('__proto__');
  });

  it('rejects forbidden and padded keys in isValidMixedInkSpotComponent (WU-P17-04 / W2-M1)', () => {
    const set: CMYKColorSet = { SpotA: makeSpotBase('PANTONE 185 C') };
    expect(isValidMixedInkSpotComponent(set, 'constructor')).toBe(false);
    expect(isValidMixedInkSpotComponent(set, ' SpotA ')).toBe(false);
  });

  it('blocks default in isValidMixedInkSpotComponent and validates isValidSpotPlateName (WU-P18-04)', () => {
    const set: CMYKColorSet = { default: makeSpotBase('DefaultSpot') };
    expect(isValidMixedInkSpotComponent(set, 'default')).toBe(false);

    expect(isValidSpotPlateName('PANTONE 185 C')).toBe(true);
    expect(isValidSpotPlateName('')).toBe(false);
    expect(isValidSpotPlateName('  SpotA  ')).toBe(false);
    expect(isValidSpotPlateName('default')).toBe(false);
    expect(isValidSpotPlateName('constructor')).toBe(false);
    expect(isValidSpotPlateName('__proto__')).toBe(false);
    expect(isValidSpotPlateName('cyan')).toBe(false);
    expect(isValidSpotPlateName('All')).toBe(false);
    expect(isValidSpotPlateName('none')).toBe(false);
    expect(isValidSpotPlateName('[Registration]')).toBe(false);
    expect(isValidSpotPlateName('Spot/1')).toBe(false);
    expect(isValidSpotPlateName('Spot#1')).toBe(false);
    expect(isValidSpotPlateName('Spot\0Null')).toBe(false);
  });

  it('computes internal and encoded PDF Name byte length and enforces 127-byte internal limit (P20-T01, P20-T02, F-01, F-02, F-06)', () => {
    expect(MAX_PDF_NAME_BYTES).toBe(127);
    expect(MAX_PDF_NAME_ENCODED_BYTES).toBe(127);
    expect(getEncodedPdfNameByteLength('A'.repeat(127))).toBe(127);
    expect(getEncodedPdfNameByteLength('A'.repeat(128))).toBe(128);
    expect(getEncodedPdfNameByteLength('A B')).toBe(5);
    expect(getEncodedPdfNameByteLength('Spot(1)')).toBe(11);
    expect(getEncodedPdfNameByteLength('가'.repeat(14))).toBe(126);
    expect(getEncodedPdfNameByteLength('가'.repeat(15))).toBe(135);

    // ISO 32000-1 §7.3.5 internal UTF-8 byte length
    expect(getPdfNameInternalByteLength('A B')).toBe(3);
    expect(getPdfNameInternalByteLength('가'.repeat(15))).toBe(45);
    expect(getPdfNameInternalByteLength('가'.repeat(42))).toBe(126);
    expect(getPdfNameInternalByteLength('가'.repeat(43))).toBe(129);

    expect(isValidSpotPlateName('가'.repeat(14))).toBe(true);
    expect(isValidSpotPlateName('가'.repeat(15))).toBe(true);
    expect(isValidSpotPlateName('가'.repeat(42))).toBe(true);
    expect(isValidSpotPlateName('가'.repeat(42) + 'A')).toBe(true);
    expect(isValidSpotPlateName('가'.repeat(43))).toBe(false);
    expect(isValidSpotPlateName('A'.repeat(127))).toBe(true);
    expect(isValidSpotPlateName('A'.repeat(128))).toBe(false);

    // F-02: lone UTF-16 surrogates rejected, valid surrogate pair allowed
    expect(isValidSpotPlateName('Spot\uD800Red')).toBe(false);
    expect(isValidSpotPlateName('Spot\uDC00Red')).toBe(false);
    expect(isValidSpotPlateName('🎨Spot')).toBe(true);
    expect(issueCodes({ Bad: makeSpotBase('Spot\uD800Red') })).toContain('invalid-spot-name');

    for (const reserved of ['[Registration]', '[Black]', '[None]', '[Paper]', 'default', '__proto__', 'constructor', 'prototype']) {
      const s: CMYKColorSet = {
        MySpot: makeSpotBase(reserved),
        Mix: { kind: 'mixed-ink', components: [{ name: 'MySpot', type: 'spot', tint: 50 }] },
      };
      expect(validateSwatchGraph(s).length).toBeGreaterThan(0);
      expect(isSpotSwatch('MySpot', s)).toBe(false);
      expect(isValidMixedInkSpotComponent(s, 'MySpot')).toBe(false);
    }
    expect(issueCodes({ Ok42: makeSpotBase('가'.repeat(42)) })).toEqual([]);
    expect(issueCodes({ TooLong: makeSpotBase('가'.repeat(43)) })).toContain('invalid-spot-name');

    // F-06: Date / Map / Set / RegExp rejected as non-plain swatch sets
    for (const nonPlain of [new Date(), new Map(), new Set(), /re/]) {
      const issues = validateSwatchGraph(nonPlain as unknown as CMYKColorSet);
      expect(issues).toHaveLength(1);
      expect(issues[0]?.code).toBe('invalid-swatch-entry');
      expect(isSpotSwatch('A', nonPlain as unknown as CMYKColorSet)).toBe(false);
      expect(collectSwatchDependents('A', nonPlain as unknown as CMYKColorSet)).toEqual([]);
    }
  });

  it('detects duplicate spot plate names across base swatches (P20-T03)', () => {
    expect(
      issueCodes({
        BrandRed: makeSpotBase('PANTONE 185 C'),
        AltRed: makeSpotBase('PANTONE 185 C'),
      }),
    ).toContain('duplicate-spot-plate-name');

    expect(
      issueCodes({
        'PANTONE 185 C': {
          kind: 'base',
          colorType: 'spot',
          colorModel: 'cmyk',
          cmyk: { c: 0, m: 255, y: 255, k: 0 },
        },
        BrandRed: makeSpotBase('PANTONE 185 C'),
      }),
    ).toContain('duplicate-spot-plate-name');

    // Case-insensitive duplicate detection unified in P24-T04 (authoring SSOT)
    expect(
      issueCodes({
        Upper: makeSpotBase('PANTONE 185 C'),
        Title: makeSpotBase('Pantone 185 C'),
      }),
    ).toContain('duplicate-spot-plate-name');
  });

  it('rejects padded non-spot keys, process+spotName, bad metadata types, and forbidden group ids/names (P20-T05)', () => {
    expect(issueCodes({ '': legacyCmyk() })).toContain('invalid-swatch-entry');
    expect(issueCodes({ '   ': legacyCmyk() })).toContain('invalid-swatch-entry');
    expect(issueCodes({ ' Red ': legacyCmyk() })).toContain('invalid-swatch-entry');
    expect(
      issueCodes({
        BadProc: {
          kind: 'base',
          colorType: 'process',
          colorModel: 'cmyk',
          cmyk: legacyCmyk(),
          spotName: 'ShouldNotExist',
        },
      }),
    ).toContain('invalid-swatch-entry');
    expect(
      issueCodes({
        BadMeta: makeSpotBase('SpotMeta', {
          description: 123 as unknown as string,
          linkedExternal: 'yes' as unknown as boolean,
        }),
      }),
    ).toContain('invalid-swatch-entry');
    expect(
      issueCodes({
        Base: makeSpotBase('SpotG'),
        BadMix: {
          kind: 'mixed-ink',
          groupId: '  ',
          components: [{ name: 'Base', type: 'spot', tint: 50 }],
        },
      }),
    ).toContain('invalid-swatch-entry');
    for (const forbiddenGroupId of ['__proto__', 'constructor', 'prototype']) {
      expect(
        issueCodes({
          Base: makeSpotBase('SpotG'),
          BadMix: {
            kind: 'mixed-ink',
            groupId: forbiddenGroupId,
            components: [{ name: 'Base', type: 'spot', tint: 50 }],
          },
        }),
      ).toContain('invalid-swatch-entry');
    }
    expect(
      validateMixedInkGroups(
        [
          {
            id: '__proto__',
            name: 'constructor',
            inks: [{ name: 'SpotG', type: 'spot', initialPct: 10, repeat: 0, incrementPct: 0 }],
          },
        ],
        { SpotG: makeSpotBase('SpotG') },
      ).some((i) => i.code === 'invalid-mixed-ink-group'),
    ).toBe(true);
  });

  it('guards null/non-object/non-array inputs without throwing (P24-T01)', () => {
    for (const bad of [null, undefined, [], 'bad']) {
      const issues = validateSwatchGraph(bad as unknown as CMYKColorSet);
      expect(issues).toHaveLength(1);
      expect(issues[0]?.code).toBe('invalid-swatch-entry');
    }
    expect(collectSwatchDependents('SpotA', null as unknown as CMYKColorSet)).toEqual([]);
    expect(collectSwatchDependents('SpotA', [] as unknown as CMYKColorSet)).toEqual([]);
    expect(collectSwatchDependents(null as unknown as string, {})).toEqual([]);
    expect(isSpotSwatch('SpotA', null as unknown as CMYKColorSet)).toBe(false);
    expect(isSpotSwatch('SpotA', [] as unknown as CMYKColorSet)).toBe(false);
    expect(isSpotSwatch(123 as unknown as string, {})).toBe(false);
    expect(
      validateMixedInkGroups({} as unknown as [], {}).some((i) => i.code === 'invalid-mixed-ink-group'),
    ).toBe(true);
    const validGroup = {
      id: 'g1',
      name: 'Group1',
      inks: [{ name: 'SpotA', type: 'spot' as const, initialPct: 10, repeat: 0, incrementPct: 0 }],
    };
    const nullSwatchIssues = validateMixedInkGroups([validGroup], null as unknown as CMYKColorSet);
    expect(nullSwatchIssues.map((i) => i.code)).toContain('invalid-mixed-ink-group');
    expect(nullSwatchIssues.map((i) => i.code)).toContain('missing-spot-in-mixed-ink');
  });

  it('rejects array-shaped objects across all validation branches (P24-T02)', () => {
    const arrayBase = Object.assign([], {
      kind: 'base',
      colorType: 'process',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 0, y: 0, k: 0 },
    }) as unknown as BaseColorSwatch;
    expect(issueCodes({ ArrBase: arrayBase })).toContain('invalid-swatch-entry');

    const arrayCmyk = Object.assign([], { c: 0, m: 0, y: 0, k: 0 }) as unknown as CMYKColor;
    expect(issueCodes({ ArrCmyk: makeProcessBase({ cmyk: arrayCmyk }) })).toContain('invalid-cmyk-range');

    const arrayLab = Object.assign([], { l: 50, a: 0, b: 0 }) as unknown as { l: number; a: number; b: number };
    expect(
      issueCodes({
        ArrLab: {
          kind: 'base',
          colorType: 'spot',
          colorModel: 'lab',
          lab: arrayLab,
          spotName: 'ArrLab',
        },
      }),
    ).toContain('invalid-lab-range');

    const arrayComp = Object.assign([], { name: 'SpotA', type: 'spot', tint: 50 });
    expect(
      issueCodes({
        SpotA: makeSpotBase('SpotA'),
        Mix: { kind: 'mixed-ink', components: [arrayComp as never] },
      }),
    ).toContain('invalid-mixed-component-ref');

    const arrayGroup = Object.assign([], {
      id: 'g1',
      name: 'Group1',
      inks: [{ name: 'SpotA', type: 'spot' as const, initialPct: 10, repeat: 0, incrementPct: 0 }],
    });
    expect(
      validateMixedInkGroups([arrayGroup], { SpotA: makeSpotBase('SpotA') }).some(
        (i) => i.code === 'invalid-mixed-ink-group',
      ),
    ).toBe(true);
  });

  it('detects case-insensitive duplicate spot plate names (P24-T04)', () => {
    expect(
      issueCodes({
        SpotA: makeSpotBase('BrandRed'),
        SpotB: makeSpotBase('brandred'),
      }),
    ).toContain('duplicate-spot-plate-name');
  });

  it('reports undefined own keys, forbidden tint parentName, and partial legacy extra keys (P24-T07)', () => {
    expect(issueCodes({ Bad: undefined as unknown as ColorSwatchEntry })).toContain('invalid-swatch-entry');
    const protoParentSet = JSON.parse(
      '{"__proto__":{"c":0,"m":0,"y":0,"k":0},"T":{"kind":"tint","parentName":"__proto__","tint":50}}',
    ) as CMYKColorSet;
    const protoIssues = issueCodes(protoParentSet);
    expect(protoIssues).toContain('forbidden-swatch-key');
    expect(protoIssues).toContain('missing-parent');

    const partialExtraCodes = issueCodes({
      Bad: { c: Number.NaN, m: 0, y: 0, k: 0, extra: 1 } as unknown as ColorSwatchEntry,
    });
    expect(partialExtraCodes).toContain('invalid-cmyk-range');
    expect(partialExtraCodes).toContain('invalid-swatch-entry');
  });

  it('guards null/array tint parents without throwing in validateTintSwatch/hasTintCycle (P25-T01)', () => {
    const nullParentIssues = validateSwatchGraph({
      BadNull: null as unknown as ColorSwatchEntry,
      T: { kind: 'tint', parentName: 'BadNull', tint: 50 },
    });
    expect(nullParentIssues.find((i) => i.swatchName === 'BadNull')?.code).toBe('invalid-swatch-entry');
    expect(nullParentIssues.find((i) => i.swatchName === 'T')?.code).toBe('tint-parent-not-base');

    const arrParentIssues = validateSwatchGraph({
      BadArr: Object.assign([], { kind: 'base' }) as unknown as ColorSwatchEntry,
      T: { kind: 'tint', parentName: 'BadArr', tint: 50 },
    });
    expect(arrParentIssues.find((i) => i.swatchName === 'T')?.code).toBe('tint-parent-not-base');

    const chainIssues = validateSwatchGraph({
      BadNull: null as unknown as ColorSwatchEntry,
      T2: { kind: 'tint', parentName: 'BadNull', tint: 40 },
      T1: { kind: 'tint', parentName: 'T2', tint: 50 },
    });
    expect(chainIssues.find((i) => i.swatchName === 'T1')?.code).toBe('tint-parent-not-base');
    expect(chainIssues.find((i) => i.swatchName === 'T2')?.code).toBe('tint-parent-not-base');
  });

  it('rejects default, forbidden, and padded keys in isSpotSwatch and tint parent (P25-T02)', () => {
    const spotEntry = makeSpotBase('RealSpot');
    const set = Object.assign(Object.create(null), {
      default: spotEntry,
      '  Spot  ': spotEntry,
      __proto__: spotEntry,
      TintOfDefault: { kind: 'tint', parentName: 'default', tint: 50 },
      TintOfPadded: { kind: 'tint', parentName: '  Spot  ', tint: 50 },
    }) as CMYKColorSet;
    expect(isSpotSwatch('default', set)).toBe(false);
    expect(isSpotSwatch('  Spot  ', set)).toBe(false);
    expect(isSpotSwatch('__proto__', set)).toBe(false);
    expect(isSpotSwatch('TintOfDefault', set)).toBe(false);
    expect(isSpotSwatch('TintOfPadded', set)).toBe(false);
  });

  it('rejects null spotName on base and tint parent in isSpotSwatch (WU-P26-04)', () => {
    const nullSpotBase = {
      ...makeSpotBase('ValidSpot'),
      spotName: null as unknown as string,
    };
    const undefSpotBase: BaseColorSwatch = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 0, k: 0 },
    };
    const set: CMYKColorSet = {
      NullSpot: nullSpotBase,
      UndefSpot: undefSpotBase,
      TintOfNull: { kind: 'tint', parentName: 'NullSpot', tint: 50 },
      TintOfUndef: { kind: 'tint', parentName: 'UndefSpot', tint: 50 },
    };
    // P26-T09: explicit spotName: null rejected on base
    expect(isSpotSwatch('NullSpot', set)).toBe(false);
    // P26-T10: explicit spotName: null rejected on tint parent
    expect(isSpotSwatch('TintOfNull', set)).toBe(false);
    // P26-T11: omitted spotName (undefined) still falls back to key name
    expect(isSpotSwatch('UndefSpot', set)).toBe(true);
    expect(isSpotSwatch('TintOfUndef', set)).toBe(true);
  });

  it('checks extra keys, duplicate ink names, and float ramp tolerance in validateMixedInkGroups (WU-P26-06)', () => {
    const swatches: CMYKColorSet = {
      SpotA: makeSpotBase('SpotA'),
      Cyan: makeSpotBase('Cyan'),
    };
    // P26-T15: extra keys on group and ink reported
    const extraKeyIssues = validateMixedInkGroups(
      [
        {
          id: 'g1',
          name: 'Group 1',
          extraGroupKey: true,
          inks: [
            { name: 'SpotA', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10, extraInkKey: 1 },
          ],
        } as unknown as MixedInkGroupDef,
      ],
      swatches,
    );
    expect(extraKeyIssues.filter((i) => i.code === 'invalid-mixed-ink-group').length).toBeGreaterThanOrEqual(2);

    // P26-T16: duplicate ink name across process & spot types reported
    const dupIssues = validateMixedInkGroups(
      [
        {
          id: 'g2',
          name: 'Group 2',
          inks: [
            { name: 'Cyan', type: 'process', initialPct: 10, repeat: 1, incrementPct: 10 },
            { name: 'Cyan', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 },
          ],
        },
      ],
      swatches,
    );
    expect(dupIssues.some((i) => i.code === 'duplicate-component' && i.componentName === 'Cyan')).toBe(true);

    // P26-T17: floating-point ramp tolerance (0.1 + 9 * 11.1 = 100.00000000000001) passes, 100.001 fails
    const okRamp = validateMixedInkGroups(
      [
        {
          id: 'g3',
          name: 'Group 3',
          inks: [{ name: 'SpotA', type: 'spot', initialPct: 0.1, repeat: 9, incrementPct: 11.1 }],
        },
      ],
      swatches,
    );
    expect(okRamp).toEqual([]);

    const badRamp = validateMixedInkGroups(
      [
        {
          id: 'g4',
          name: 'Group 4',
          inks: [{ name: 'SpotA', type: 'spot', initialPct: 50, repeat: 1, incrementPct: 50.001 }],
        },
      ],
      swatches,
    );
    expect(badRamp.some((i) => i.code === 'invalid-mixed-ink-group' && i.message.includes('exceeds 100%'))).toBe(true);
  });

  it('does not emit duplicate-component for multiple empty ink names in validateMixedInkGroups (P26.2-T06)', () => {
    const swatches: CMYKColorSet = {
      SpotA: makeSpotBase('SpotA'),
    };
    const issues = validateMixedInkGroups(
      [
        {
          id: 'g-empty',
          name: 'Empty Inks',
          inks: [
            { name: '', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 },
            { name: '', type: 'process', initialPct: 10, repeat: 1, incrementPct: 10 },
          ],
        },
      ],
      swatches,
    );
    expect(issues.some((i) => i.code === 'duplicate-component')).toBe(false);
    expect(issues.some((i) => i.code === 'invalid-mixed-ink-group')).toBe(true);
  });

  it('rejects non-plain legacy CMYK, skips empty duplicate-component false positives, and detects null system swatch mutation (P28-T05, T08, T09)', () => {
    // P28-T05: Date / custom-prototype legacy CMYK reported as invalid-swatch-entry
    const badSet = {
      BadDate: Object.assign(new Date(), { c: 0, m: 0, y: 0, k: 0 }) as unknown as ColorSwatchEntry,
      BadProto: Object.create({ c: 0, m: 0, y: 0, k: 0 }) as unknown as ColorSwatchEntry,
    };
    const badIssues = validateSwatchGraph(badSet);
    expect(badIssues.find((i) => i.swatchName === 'BadDate')?.code).toBe('invalid-swatch-entry');
    expect(badIssues.find((i) => i.swatchName === 'BadProto')?.code).toBe('invalid-swatch-entry');

    // P28-T08: validateMixedInkSwatch does not report duplicate-component for empty/null names
    const mixedIssues = validateSwatchGraph({
      SpotA: makeSpotBase('SpotA'),
      MixEmpty: {
        kind: 'mixed-ink',
        components: [
          { name: '', type: 'spot', tint: 50 },
          { name: null as unknown as string, type: 'process', tint: 50 },
        ],
      },
    });
    expect(mixedIssues.map((i) => i.code)).not.toContain('duplicate-component');
    expect(mixedIssues.some((i) => i.code === 'invalid-mixed-component-ref')).toBe(true);

    // P28-T09: null spotName / description / inkType on system swatches triggers system-swatch-mutation
    const defaults = createDefaultSystemSwatches();
    const mutatedBlack = {
      ...defaults,
      [SYSTEM_SWATCH_BLACK]: {
        ...defaults[SYSTEM_SWATCH_BLACK]!,
        spotName: null as unknown as string,
        description: null as unknown as string,
        inkType: null as unknown as 'normal',
      },
    };
    expect(issueCodes(mutatedBlack)).toContain('system-swatch-mutation');

    const mutatedReg = {
      ...defaults,
      [SYSTEM_SWATCH_REGISTRATION]: {
        ...defaults[SYSTEM_SWATCH_REGISTRATION]!,
        description: null as unknown as string,
        inkType: null as unknown as 'normal',
      },
    };
    expect(issueCodes(mutatedReg)).toContain('system-swatch-mutation');
  });

  it('uses isPlainObjectRecord in collectSwatchDependents and isSpotSwatch (P29-T18, P29-T19)', () => {
    const spotA = makeSpotBase('SpotA');
    const nullProtoComp = Object.assign(Object.create(null), { name: 'SpotA', type: 'spot', tint: 50 });
    const set: CMYKColorSet = {
      SpotA: spotA,
      DateTint: Object.assign(new Date(), { kind: 'tint', parentName: 'SpotA', tint: 50 }) as unknown as ColorSwatchEntry,
      DateMix: {
        kind: 'mixed-ink',
        components: [Object.assign(new Date(), { name: 'SpotA', type: 'spot', tint: 50 }) as never],
      },
      NullProtoMix: Object.assign(Object.create(null), {
        kind: 'mixed-ink',
        components: [nullProtoComp],
      }) as unknown as ColorSwatchEntry,
    };

    // P29-T18: collectSwatchDependents ignores Date wrappers, keeps null-prototype mixed-ink
    const deps = collectSwatchDependents('SpotA', set);
    expect(deps).not.toContain('DateTint');
    expect(deps).not.toContain('DateMix');
    expect(deps).toContain('NullProtoMix');

    // P29-T19: isSpotSwatch rejects Date component, accepts null-prototype component
    expect(isSpotSwatch('DateMix', set)).toBe(false);
    expect(isSpotSwatch('NullProtoMix', set)).toBe(true);
  });

  it('enforces Patch 30 partial-legacy, extra-key plain-object, bookRef text, and dependent order checks (P30-T07, T10..T13)', () => {
    // P30-T07: partial-legacy preserves F1-L2 (only invalid-swatch-entry) and P24-T07 (both when NaN)
    const extraOnlyIssues = issueCodes({ Extra: { c: 0, m: 0, y: 0, k: 0, extra: 1 } as unknown as ColorSwatchEntry });
    expect(extraOnlyIssues).toContain('invalid-swatch-entry');
    expect(extraOnlyIssues).not.toContain('invalid-cmyk-range');

    const extraNaNIssues = issueCodes({ ExtraNaN: { c: Number.NaN, m: 0, y: 0, k: 0, extra: 1 } as unknown as ColorSwatchEntry });
    expect(extraNaNIssues).toContain('invalid-swatch-entry');
    expect(extraNaNIssues).toContain('invalid-cmyk-range');

    // P30-T10: non-plain cmyk/lab wrappers are rejected without extra-key misreporting
    const dateCmykIssues = issueCodes({
      BadCmyk: {
        kind: 'base',
        colorType: 'process',
        colorModel: 'cmyk',
        cmyk: Object.assign(new Date(), { c: 0, m: 0, y: 0, k: 0 }),
      } as unknown as ColorSwatchEntry,
    });
    expect(dateCmykIssues).toContain('invalid-cmyk-range');

    // P30-T11: bookRef control characters/padding rejected by validateSwatchGraph
    const badBookRefIssues = issueCodes({
      BadBookRef: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 0, k: 0 },
        bookRef: { bookId: '1\n2', bookName: 'Book', code: 'C1' },
      },
    });
    expect(badBookRefIssues).toContain('invalid-swatch-entry');

    // P30-T12 & P30-T13: collectSwatchDependents returns dependents in swatch insertion order
    const orderedSet: CMYKColorSet = {
      SpotA: makeSpotBase('SpotA'),
      DepFirst: { kind: 'tint', parentName: 'SpotA', tint: 40 },
      DepSecond: { kind: 'tint', parentName: 'DepFirst', tint: 50 },
      DepThird: { kind: 'mixed-ink', components: [{ name: 'SpotA', type: 'spot', tint: 20 }] },
    };
    expect(collectSwatchDependents('SpotA', orderedSet)).toEqual(['DepFirst', 'DepSecond', 'DepThird']);
  });

  it('enforces Patch 31 kind:undefined legacy parity, mixed-ink combination cap, and NFC plate collision detection (P31-T01, T02, T06..T11)', () => {
    // P31-T01: legacy CMYK with explicit kind: undefined is valid
    expect(
      validateSwatchGraph({
        Brand: { c: 0, m: 255, y: 255, k: 0, kind: undefined } as unknown as ColorSwatchEntry,
      }),
    ).toEqual([]);

    // P31-T02: out-of-range legacy CMYK with kind: undefined emits only invalid-cmyk-range
    const badRangeIssues = issueCodes({
      BadRange: { c: 300, m: 0, y: 0, k: 0, kind: undefined } as unknown as ColorSwatchEntry,
    });
    expect(badRangeIssues).toContain('invalid-cmyk-range');
    expect(badRangeIssues).not.toContain('invalid-swatch-entry');

    // P31-T06: 64 * 64 = 4096 passes
    const spotSwatches: CMYKColorSet = {
      SpotA: makeSpotBase('SpotA'),
      SpotB: makeSpotBase('SpotB'),
    };
    expect(
      validateMixedInkGroups(
        [
          {
            id: 'ok',
            name: 'OK',
            inks: [
              { name: 'SpotA', type: 'spot', initialPct: 0, repeat: 63, incrementPct: 1 },
              { name: 'SpotB', type: 'spot', initialPct: 0, repeat: 63, incrementPct: 1 },
            ],
          },
        ],
        spotSwatches,
      ),
    ).toEqual([]);

    // P31-T07: 65 * 65 = 4225 > 4096 rejected
    const overIssues = validateMixedInkGroups(
      [
        {
          id: 'over',
          name: 'Over',
          inks: [
            { name: 'SpotA', type: 'spot', initialPct: 0, repeat: 64, incrementPct: 1 },
            { name: 'SpotB', type: 'spot', initialPct: 0, repeat: 64, incrementPct: 1 },
          ],
        },
      ],
      spotSwatches,
    );
    expect(overIssues.filter((i) => i.code === 'invalid-mixed-ink-group').length).toBe(1);

    // P31-T08: 16 inks with repeat 100 rejected without overflow
    const manySwatches: CMYKColorSet = {};
    const manyInks = Array.from({ length: 16 }, (_, idx) => {
      const name = `S${idx}`;
      manySwatches[name] = makeSpotBase(name);
      return { name, type: 'spot' as const, initialPct: 0, repeat: 100, incrementPct: 0 };
    });
    const extremeIssues = validateMixedInkGroups(
      [{ id: 'ext', name: 'Ext', inks: manyInks }],
      manySwatches,
    );
    expect(extremeIssues.some((i) => i.code === 'invalid-mixed-ink-group')).toBe(true);

    // P31-T09: NFC vs NFD spot plate collision in validateSwatchGraph
    const nfcNfdSet: CMYKColorSet = {
      SwatchA: makeSpotBase('Caf\u00e9'),
      SwatchB: makeSpotBase('Cafe\u0301'),
    };
    expect(issueCodes(nfcNfdSet)).toContain('duplicate-spot-plate-name');

    // P31-T10: NFC vs NFD spot plate collision in validateMixedInkSwatch
    expect(
      issueCodes({
        ...nfcNfdSet,
        Mix: {
          kind: 'mixed-ink',
          components: [
            { name: 'SwatchA', type: 'spot', tint: 50 },
            { name: 'SwatchB', type: 'spot', tint: 50 },
          ],
        },
      }),
    ).toContain('duplicate-mixed-ink-spot-name');

    // P31-T11: NFC vs NFD spot plate collision in validateMixedInkGroups
    const nfcGroupIssues = validateMixedInkGroups(
      [
        {
          id: 'nfc',
          name: 'NFC',
          inks: [
            { name: 'SwatchA', type: 'spot', initialPct: 10, repeat: 0, incrementPct: 0 },
            { name: 'SwatchB', type: 'spot', initialPct: 10, repeat: 0, incrementPct: 0 },
          ],
        },
      ],
      nfcNfdSet,
    );
    expect(nfcGroupIssues.some((i) => i.code === 'duplicate-mixed-ink-spot-name')).toBe(true);
  });

  it('uses single-pass kind snapshot in validateSwatchGraph for stateful kind getters (P32-T04)', () => {
    let kindReads = 0;
    const tricky = {
      c: 0,
      m: 255,
      y: 0,
      k: 0,
      get kind(): undefined | 'base' {
        kindReads += 1;
        return kindReads === 1 ? undefined : 'base';
      },
    } as unknown as ColorSwatchEntry;
    const codes = issueCodes({ Tricky: tricky });
    expect(codes).not.toContain('invalid-swatch-entry');
    expect(kindReads).toBe(1);
  });

  it('reads base entry kind only once in validateSwatchGraph (P33-T03)', () => {
    let kindReads = 0;
    const trickyBase = {
      colorType: 'process',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 0, y: 0, k: 255 },
      systemRole: 'black',
      get kind(): 'base' | 'tint' {
        kindReads += 1;
        return kindReads === 1 ? 'base' : 'tint';
      },
    } as unknown as ColorSwatchEntry;
    const codes = issueCodes({ '[Black]': trickyBase });
    expect(codes).not.toContain('system-swatch-mutation');
    expect(kindReads).toBe(1);
  });

  it('snapshots base swatch fields once inside validateSwatchGraph (P35-T05)', () => {
    let colorTypeReads = 0;
    const trickySpot = {
      kind: 'base',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 0, k: 0 },
      spotName: 'All',
      get colorType(): 'spot' | 'process' {
        colorTypeReads += 1;
        return colorTypeReads === 1 ? 'spot' : 'process';
      },
    } as unknown as ColorSwatchEntry;
    const codes = issueCodes({ BadSpot: trickySpot });
    expect(colorTypeReads).toBe(1);
    expect(codes).toContain('reserved-spot-name');
  });

  it('snapshots swatches once inside validateMixedInkGroups to avoid getter TOCTOU (P36-T01)', () => {
    let reads = 0;
    const swatches = {} as CMYKColorSet;
    Object.defineProperty(swatches, 'SpotA', {
      enumerable: true,
      get() {
        reads += 1;
        return reads === 1 ? makeSpotBase('Pantone 185 C') : undefined;
      },
    });
    const issues = validateMixedInkGroups(
      [
        {
          id: 'g1',
          name: 'Group 1',
          inks: [{ name: 'SpotA', type: 'spot', initialPct: 20, repeat: 1, incrementPct: 10 }],
        },
      ],
      swatches,
    );
    expect(reads).toBe(1);
    expect(issues).toEqual([]);
  });

  it('deep-snapshots nested cmyk and components objects inside validateSwatchGraph (P36-T02)', () => {
    let cReads = 0;
    const cmyk = { m: 0, y: 0, k: 255 } as Record<string, unknown>;
    Object.defineProperty(cmyk, 'c', {
      enumerable: true,
      get() {
        cReads += 1;
        return 0;
      },
    });
    const blackEntry = {
      kind: 'base',
      colorType: 'process',
      colorModel: 'cmyk',
      systemRole: 'black',
      cmyk,
    } as unknown as ColorSwatchEntry;
    expect(issueCodes({ '[Black]': blackEntry })).toEqual([]);
    expect(cReads).toBe(1);

    let tintReads = 0;
    const comp = { name: 'SpotA', type: 'spot' } as Record<string, unknown>;
    Object.defineProperty(comp, 'tint', {
      enumerable: true,
      get() {
        tintReads += 1;
        return 50;
      },
    });
    const mixedEntry = {
      kind: 'mixed-ink',
      components: [comp],
    } as unknown as ColorSwatchEntry;
    expect(issueCodes({ SpotA: makeSpotBase('Pantone 185 C'), Mix: mixedEntry })).toEqual([]);
    expect(tintReads).toBe(1);
  });

  it('reads entry.kind only once inside isSpotSwatch (P36-T03)', () => {
    let kindReads = 0;
    const spotEntry = {
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName: 'Pantone 185 C',
      get kind(): 'base' {
        kindReads += 1;
        return 'base';
      },
    } as unknown as ColorSwatchEntry;
    expect(isSpotSwatch('SpotA', { SpotA: spotEntry })).toBe(true);
    expect(kindReads).toBe(1);
  });

  it('snapshots group, group.inks, and ink fields once inside validateMixedInkGroups (P37-T01)', () => {
    const swatches: CMYKColorSet = {
      SpotA: makeSpotBase('Pantone 185 C'),
    };
    let initialReads = 0;
    let inksReads = 0;
    const ink = { name: 'SpotA', type: 'spot', repeat: 1, incrementPct: 50 } as Record<string, unknown>;
    Object.defineProperty(ink, 'initialPct', {
      enumerable: true,
      get() {
        initialReads += 1;
        return initialReads <= 2 ? 60 : 0;
      },
    });
    const group = { id: 'g1', name: 'Group 1' } as Record<string, unknown>;
    Object.defineProperty(group, 'inks', {
      enumerable: true,
      get() {
        inksReads += 1;
        return inksReads === 1 ? [ink] : [];
      },
    });
    const issues = validateMixedInkGroups([group as unknown as MixedInkGroupDef], swatches);
    expect(inksReads).toBe(1);
    expect(initialReads).toBe(1);
    expect(issues.some((i) => i.message.includes('exceeds 100%'))).toBe(true);
  });

  it('rejects default/surrogate groupId and MixedInkGroupDef id/name, and accepts Brand/Red swatch key with valid spotName (P38-T04, P38-T07)', () => {
    const swatches: CMYKColorSet = {
      'Brand/Red': makeSpotBase('BrandRed'),
      BadMix: {
        kind: 'mixed-ink',
        groupId: 'default',
        components: [{ name: 'Brand/Red', type: 'spot', tint: 50 }],
      },
      SurrogateMix: {
        kind: 'mixed-ink',
        groupId: 'bad\ud800',
        components: [{ name: 'Brand/Red', type: 'spot', tint: 50 }],
      },
    };
    const graphIssues = validateSwatchGraph(swatches);
    expect(graphIssues.some((i) => i.swatchName === 'BadMix' && i.code === 'invalid-swatch-entry')).toBe(true);
    expect(graphIssues.some((i) => i.swatchName === 'SurrogateMix' && i.code === 'invalid-swatch-entry')).toBe(true);

    const groupIssues = validateMixedInkGroups(
      [
        {
          id: 'default',
          name: 'Valid Name',
          inks: [{ name: 'Brand/Red', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 }],
        },
        {
          id: 'valid-id',
          name: 'bad\ud800',
          inks: [{ name: 'Brand/Red', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 }],
        },
        {
          id: 'slash-key-ok',
          name: 'Slash Key OK',
          inks: [{ name: 'Brand/Red', type: 'spot', initialPct: 10, repeat: 1, incrementPct: 10 }],
        },
      ],
      swatches,
    );
    expect(groupIssues.some((i) => i.message.includes('Invalid mixed ink group id "default"'))).toBe(true);
    expect(groupIssues.some((i) => i.message.includes('Invalid mixed ink group name'))).toBe(true);
    expect(groupIssues.some((i) => i.swatchName === 'Slash Key OK')).toBe(false);
  });

  it('rejects control characters and lone UTF-16 surrogates in top-level non-spot swatch keys (P43 / CORE-02)', () => {
    for (const badKey of ['A\x00B', 'A\nB', 'A\x7fB', 'A\uD800B', 'A\uDC00B']) {
      const issues = validateSwatchGraph({
        [badKey]: { c: 0, m: 255, y: 0, k: 0 },
      });
      expect(issues.some((i) => i.code === 'invalid-swatch-entry' && i.swatchName === badKey)).toBe(true);
    }
    // Valid Unicode surrogate pair remains allowed
    expect(
      validateSwatchGraph({
        '별색 😀': { c: 0, m: 255, y: 0, k: 0 },
      }),
    ).toEqual([]);
  });

  it('fails closed in isSpotSwatch for malformed mixed-ink entries (P46 / WU-P46-03)', () => {
    const baseSwatches: CMYKColorSet = {
      SpotA: makeSpotBase('PANTONE 185 C'),
      SpotB: makeSpotBase('pantone 185 c'),
      ValidMix: {
        kind: 'mixed-ink',
        components: [
          { name: 'Cyan', type: 'process', tint: 20 },
          { name: 'SpotA', type: 'spot', tint: 80 },
        ],
      },
      BadProcess: {
        kind: 'mixed-ink',
        components: [
          { name: 'NotProcess', type: 'process', tint: 20 },
          { name: 'SpotA', type: 'spot', tint: 80 },
        ],
      },
      BadSpotRef: {
        kind: 'mixed-ink',
        components: [
          { name: 'MissingSpot', type: 'spot', tint: 50 },
          { name: 'SpotA', type: 'spot', tint: 50 },
        ],
      },
      DupName: {
        kind: 'mixed-ink',
        components: [
          { name: 'SpotA', type: 'spot', tint: 30 },
          { name: 'SpotA', type: 'spot', tint: 50 },
        ],
      },
      DupPlate: {
        kind: 'mixed-ink',
        components: [
          { name: 'SpotA', type: 'spot', tint: 30 },
          { name: 'SpotB', type: 'spot', tint: 50 },
        ],
      },
      BadTint: {
        kind: 'mixed-ink',
        components: [
          { name: 'SpotA', type: 'spot', tint: 120 },
        ],
      },
      MalformedComp: {
        kind: 'mixed-ink',
        components: [
          null as unknown as { name: string; type: 'spot'; tint: number },
          { name: 'SpotA', type: 'spot', tint: 50 },
        ],
      },
      SparseComp: {
        kind: 'mixed-ink',
        components: (() => {
          const arr = new Array<{ name: string; type: 'spot'; tint: number }>(2);
          arr[1] = { name: 'SpotA', type: 'spot', tint: 50 };
          return arr;
        })(),
      },
      TooMany: {
        kind: 'mixed-ink',
        components: Array.from({ length: 17 }, (_, i) => ({
          name: `Spot${i}`,
          type: 'spot' as const,
          tint: 10,
        })),
      },
    };
    expect(isSpotSwatch('ValidMix', baseSwatches)).toBe(true);
    for (const bad of [
      'BadProcess',
      'BadSpotRef',
      'DupName',
      'DupPlate',
      'BadTint',
      'MalformedComp',
      'SparseComp',
      'TooMany',
    ]) {
      expect(isSpotSwatch(bad, baseSwatches)).toBe(false);
    }
  });

  it('unifies isCustomSpotBase and snapshots spotName/kind once (P47 / WU-P47-01, WU-P47-04)', () => {
    // WU-P47-01: mutated [Black] with systemRole:'black' and colorType:'spot' must not pollute seenSpotPlates
    const swatches: CMYKColorSet = {
      '[Black]': {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 0, y: 0, k: 255 },
        systemRole: 'black',
        spotName: 'BrandRed',
      },
      BrandRed: makeSpotBase('BrandRed'),
    };
    const issues = validateSwatchGraph(swatches);
    expect(issues.some((i) => i.swatchName === '[Black]' && i.code === 'system-swatch-mutation')).toBe(true);
    expect(issues.some((i) => i.swatchName === '[Black]' && i.code === 'reserved-spot-name')).toBe(false);
    expect(issues.some((i) => i.swatchName === 'BrandRed' && i.code === 'duplicate-spot-plate-name')).toBe(false);

    // WU-P47-04: single getter read on base.spotName and tint.kind
    let spotNameReads = 0;
    const spotBase: Record<string, unknown> = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 100, y: 100, k: 0 },
    };
    Object.defineProperty(spotBase, 'spotName', {
      enumerable: true,
      get() {
        spotNameReads += 1;
        return spotNameReads === 1 ? 'PANTONE 185 C' : 'Bad/Name';
      },
    });
    expect(isSpotSwatch('SpotGetter', { SpotGetter: spotBase as unknown as BaseColorSwatch })).toBe(true);
    expect(spotNameReads).toBe(1);

    let tintKindReads = 0;
    const tintObj: Record<string, unknown> = { parentName: 'BrandRed', tint: 50 };
    Object.defineProperty(tintObj, 'kind', {
      enumerable: true,
      get() {
        tintKindReads += 1;
        return 'tint';
      },
    });
    expect(
      collectSwatchDependents('BrandRed', {
        BrandRed: makeSpotBase('BrandRed'),
        TintGetter: tintObj as unknown as TintColorSwatch,
      }),
    ).toEqual(['TintGetter']);
    expect(tintKindReads).toBe(1);
  });
});

describe('P48 contract matrix: validateSwatchGraph / isSpotSwatch / collectSwatchDependents parity', () => {
  it('1. rejects legacy CMYK with non-enumerable extra property (L-02)', () => {
    const legacy: Record<string, unknown> = { c: 0, m: 255, y: 0, k: 0 };
    Object.defineProperty(legacy, 'extra', { value: 1, enumerable: false });
    const set = { LegacyBad: legacy } as unknown as CMYKColorSet;
    expect(
      validateSwatchGraph(set).some(
        (i) => i.swatchName === 'LegacyBad' && i.code === 'invalid-swatch-entry',
      ),
    ).toBe(true);
    expect(isSpotSwatch('LegacyBad', set)).toBe(false);
  });

  it('2. rejects legacy CMYK with non-enumerable channel c', () => {
    const legacy: Record<string, unknown> = { m: 0, y: 0, k: 0 };
    Object.defineProperty(legacy, 'c', { value: 0, enumerable: false });
    const set = { LegacyNonEnumC: legacy } as unknown as CMYKColorSet;
    expect(
      validateSwatchGraph(set).some(
        (i) => i.swatchName === 'LegacyNonEnumC' && i.code === 'invalid-swatch-entry',
      ),
    ).toBe(true);
    expect(isSpotSwatch('LegacyNonEnumC', set)).toBe(false);
  });

  it('3. excludes tint with non-enumerable parentName consistently across all 3 APIs (L-03)', () => {
    const tintHidden: Record<string, unknown> = { kind: 'tint', tint: 50 };
    Object.defineProperty(tintHidden, 'parentName', { value: 'SpotA', enumerable: false });
    const set = {
      SpotA: makeSpotBase('SpotA'),
      TintHidden: tintHidden,
    } as unknown as CMYKColorSet;
    const issues = validateSwatchGraph(set);
    expect(
      issues.some(
        (i) =>
          i.swatchName === 'TintHidden' &&
          (i.code === 'invalid-swatch-entry' || i.code === 'missing-parent'),
      ),
    ).toBe(true);
    expect(isSpotSwatch('TintHidden', set)).toBe(false);
    expect(collectSwatchDependents('SpotA', set)).toEqual([]);
  });

  it('4. rejects base spot with non-enumerable colorType or non-enumerable extra', () => {
    const nonEnumExtra: Record<string, unknown> = {
      kind: 'base',
      colorType: 'spot',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 100, y: 100, k: 0 },
    };
    Object.defineProperty(nonEnumExtra, 'extra', { value: true, enumerable: false });
    expect(
      validateSwatchGraph({ SpotExtra: nonEnumExtra } as unknown as CMYKColorSet).length,
    ).toBeGreaterThan(0);

    const nonEnumColorType: Record<string, unknown> = {
      kind: 'base',
      colorModel: 'cmyk',
      cmyk: { c: 0, m: 100, y: 100, k: 0 },
    };
    Object.defineProperty(nonEnumColorType, 'colorType', { value: 'spot', enumerable: false });
    const set2 = { SpotHiddenType: nonEnumColorType } as unknown as CMYKColorSet;
    expect(validateSwatchGraph(set2).length).toBeGreaterThan(0);
    expect(isSpotSwatch('SpotHiddenType', set2)).toBe(false);
  });

  it('5. rejects mixed-ink with sparse components array consistently', () => {
    const sparse = new Array<{ name: string; type: 'spot'; tint: number }>(2);
    sparse[1] = { name: 'SpotA', type: 'spot', tint: 50 };
    const set: CMYKColorSet = {
      SpotA: makeSpotBase('SpotA'),
      MixSparse: { kind: 'mixed-ink', components: sparse },
    };
    expect(
      validateSwatchGraph(set).some(
        (i) => i.swatchName === 'MixSparse' && i.code === 'invalid-mixed-component-ref',
      ),
    ).toBe(true);
    expect(isSpotSwatch('MixSparse', set)).toBe(false);
  });

  it('6. excludes mixed-ink with non-enumerable components consistently', () => {
    const mixHidden: Record<string, unknown> = { kind: 'mixed-ink' };
    Object.defineProperty(mixHidden, 'components', {
      value: [{ name: 'SpotA', type: 'spot', tint: 50 }],
      enumerable: false,
    });
    const set = {
      SpotA: makeSpotBase('SpotA'),
      MixHidden: mixHidden,
    } as unknown as CMYKColorSet;
    expect(validateSwatchGraph(set).length).toBeGreaterThan(0);
    expect(isSpotSwatch('MixHidden', set)).toBe(false);
    expect(collectSwatchDependents('SpotA', set)).toEqual([]);
  });

  it('7. keeps forbidden non-enumerable keys (__proto__, constructor) detected and excluded', () => {
    const set = Object.create(null) as Record<string, unknown>;
    set['SpotA'] = makeSpotBase('SpotA');
    Object.defineProperty(set, '__proto__', {
      value: { kind: 'tint', parentName: 'SpotA', tint: 50 },
      enumerable: false,
    });
    Object.defineProperty(set, 'constructor', {
      value: { kind: 'tint', parentName: 'SpotA', tint: 50 },
      enumerable: false,
    });
    const issues = validateSwatchGraph(set as unknown as CMYKColorSet);
    expect(
      issues.filter((i) => i.code === 'forbidden-swatch-key').map((i) => i.swatchName).sort(),
    ).toEqual(['__proto__', 'constructor']);
    expect(isSpotSwatch('__proto__', set as unknown as CMYKColorSet)).toBe(false);
    expect(isSpotSwatch('constructor', set as unknown as CMYKColorSet)).toBe(false);
    expect(collectSwatchDependents('SpotA', set as unknown as CMYKColorSet)).toEqual([]);
  });
});
