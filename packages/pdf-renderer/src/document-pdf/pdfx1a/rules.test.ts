import { describe, expect, it } from 'vitest';
import {
  evaluateContentOperations,
  evaluateExtGState,
  evaluateFilterValue,
  evaluateInlineColorSpaceOperand,
  evaluateInlineImage,
  evaluateStreamRules,
  type ContentRuleContext,
  type ResolvedColorSpace,
  type RuleNode,
  type RuleViolation,
} from '../pdfx4/rules.js';
import { createSpotColorRegistry } from '../pdfx4/spot-color-registry.js';
import { readContentOperations } from '../pdf-content-reader.js';
import {
  evaluateX1aCatalog,
  evaluateX1aColorSpace,
  evaluateX1aFinalColorSpace,
  evaluateX1aFontFile3,
  evaluateX1aImage,
  evaluateX1aShading,
  evaluateX1aTransparency,
  evaluateX1aXObject,
} from './rules.js';
import type { ContentOperand, ContentOperation } from '../pdf-content-reader.js';

const name = (value: string): RuleNode => ({ kind: 'name', value });
const num = (value: number): RuleNode => ({ kind: 'number', value });
const dict = (entries: Record<string, RuleNode>): RuleNode => ({
  kind: 'dict',
  entries: new Map(Object.entries(entries)),
});
const stream = (entries: Record<string, RuleNode> = {}): Extract<RuleNode, { kind: 'stream' }> => ({
  kind: 'stream',
  entries: new Map(Object.entries(entries)),
});

const device = (n: string): ResolvedColorSpace => ({ kind: 'device', name: n });
const separation = (alternate: ResolvedColorSpace): ResolvedColorSpace => ({
  kind: 'separation',
  name: 'Spot',
  alternate,
  alternateNode: { kind: 'name', value: 'DeviceCMYK' },
  tintTransform: { kind: 'name', value: 'Identity' },
});
const indexed = (base: ResolvedColorSpace): ResolvedColorSpace => ({ kind: 'indexed', base });
const pattern = (base?: ResolvedColorSpace): ResolvedColorSpace => ({ kind: 'pattern', ...(base !== undefined && { base }) });

const op = (opName: string, ...operands: ContentOperand[]): ContentOperation =>
  ({ kind: 'operator', name: opName, operands });

const strOperand = (value: string): ContentOperand => ({ kind: 'string', bytes: Buffer.from(value, 'latin1') });
const cnum = (value: number): ContentOperand => ({ kind: 'number', value });
const cname = (value: string): ContentOperand => ({ kind: 'name', value });

const baseCtx = (overrides: Partial<ContentRuleContext> = {}): ContentRuleContext => ({
  location: 'page',
  fonts: new Map(),
  colorSpaces: new Map(),
  extGStates: new Map(),
  xObjects: new Map(),
  shadings: new Map(),
  ...overrides,
});

const ruleIds = (violations: readonly { ruleId: string }[]): string[] =>
  violations.map((v) => v.ruleId);

describe('pdfx1a rules — R-X1A-CS-ALLOW/ALT/BASE', () => {
  it('DeviceGray·DeviceCMYK는 허용하고 DeviceRGB·Default*·CalRGB·CalGray·Lab·ICCBased는 위반이다', () => {
    expect(evaluateX1aColorSpace(device('DeviceGray'), 'a')).toEqual([]);
    expect(evaluateX1aColorSpace(device('DeviceCMYK'), 'a')).toEqual([]);
    for (const bad of ['DeviceRGB', 'DefaultRGB', 'DefaultGray', 'DefaultCMYK']) {
      expect(ruleIds(evaluateX1aColorSpace(device(bad), 'a'))).toContain('R-X1A-CS-ALLOW');
    }
    expect(ruleIds(evaluateX1aColorSpace({ kind: 'calrgb' }, 'a'))).toContain('R-X1A-CS-ALLOW');
    expect(ruleIds(evaluateX1aColorSpace({ kind: 'calgray' }, 'a'))).toContain('R-X1A-CS-ALLOW');
    expect(ruleIds(evaluateX1aColorSpace({ kind: 'lab' }, 'a'))).toContain('R-X1A-CS-ALLOW');
    expect(ruleIds(evaluateX1aColorSpace({ kind: 'icc', channels: 4, profileId: 'x', colorSpace: 'CMYK' }, 'a'))).toContain('R-X1A-CS-ALLOW');
  });

  it('Separation/DeviceN alternateSpace는 DeviceGray 또는 DeviceCMYK여야 한다 (R-X1A-CS-ALT)', () => {
    expect(evaluateX1aColorSpace(separation(device('DeviceCMYK')), 'a')).toEqual([]);
    expect(ruleIds(evaluateX1aColorSpace(separation(device('DeviceRGB')), 'a'))).toContain('R-X1A-CS-ALT');
    expect(ruleIds(evaluateX1aColorSpace(separation({ kind: 'lab' }), 'a'))).toContain('R-X1A-CS-ALT');
    expect(ruleIds(evaluateX1aColorSpace(
      { kind: 'devicen', names: ['C'], alternate: device('DeviceGray'), alternateNode: name('DeviceGray'), tintTransform: name('Identity') },
      'a',
    ))).not.toContain('R-X1A-CS-ALT');
  });

  it('Indexed/Pattern/Shading 바탕은 DeviceGray·DeviceCMYK·DeviceN·Separation만 허용한다 (R-X1A-CS-BASE)', () => {
    expect(evaluateX1aColorSpace(indexed(device('DeviceCMYK')), 'a')).toEqual([]);
    expect(evaluateX1aColorSpace(pattern(device('DeviceGray')), 'a')).toEqual([]);
    expect(ruleIds(evaluateX1aColorSpace(indexed(device('DeviceRGB')), 'a'))).toContain('R-X1A-CS-BASE');
    expect(ruleIds(evaluateX1aColorSpace(pattern({ kind: 'icc', channels: 4, profileId: 'x', colorSpace: 'CMYK' }), 'a'))).toContain('R-X1A-CS-BASE');
    expect(ruleIds(evaluateX1aColorSpace({ kind: 'shading', colorSpace: device('DeviceRGB') }, 'a'))).toContain('R-X1A-CS-BASE');
    // Separation 바탕은 허용되지만 그 대체 공간은 DeviceGray/DeviceCMYK여야 한다.
    expect(ruleIds(evaluateX1aColorSpace(indexed(separation(device('DeviceRGB'))), 'a'))).toContain('R-X1A-CS-ALT');
  });
});

describe('pdfx1a rules — R-X1A-TRANSPARENCY', () => {
  it('페이지/Form /Group과 Image /SMask·/Matte를 위반으로 본다', () => {
    expect(ruleIds(evaluateX1aTransparency(dict({ Group: dict({ S: name('Transparency') }) }), 'a', 'page'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateX1aTransparency(dict({ Group: dict({}) }), 'a', 'form'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateX1aTransparency(dict({ SMask: name('X') }), 'a', 'image'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateX1aTransparency(dict({ Matte: num(1) }), 'a', 'image'))).toContain('R-X1A-TRANSPARENCY');
    expect(evaluateX1aTransparency(dict({}), 'a', 'page')).toEqual([]);
    expect(evaluateX1aTransparency(dict({ SMask: { kind: 'null' } }), 'a', 'image')).toEqual([]);
  });

  it('X1A-G02: Image /SMaskInData는 위반이고 명시적 null은 허용한다', () => {
    const violations = evaluateX1aTransparency(dict({ SMaskInData: num(1) }), 'a', 'image');
    expect(violations).toContainEqual({
      ruleId: 'R-X1A-TRANSPARENCY',
      message: 'Image XObject must not contain /SMaskInData',
      objectRef: 'a',
    });
    expect(evaluateX1aTransparency(dict({ SMaskInData: { kind: 'null' } }), 'a', 'image')).toEqual([]);
  });
});

describe('pdfx1a rules — R-X1A-IMAGE / R-X1A-XOBJECT / R-X1A-SHADING / R-X1A-FONT-OPENTYPE', () => {
  it('Image /BitsPerComponent는 1·2·4·8만 허용하고 /Alternates·/Ref·/OPI를 금지한다', () => {
    for (const bpc of [1, 2, 4, 8]) {
      expect(evaluateX1aImage(stream({ BitsPerComponent: num(bpc) }), 'a')).toEqual([]);
    }
    expect(ruleIds(evaluateX1aImage(stream({ BitsPerComponent: num(16) }), 'a'))).toContain('R-X1A-IMAGE');
    expect(ruleIds(evaluateX1aImage(stream({ Alternates: name('X') }), 'a'))).toContain('R-X1A-IMAGE');
    expect(ruleIds(evaluateX1aImage(stream({ Ref: name('X') }), 'a'))).toContain('R-X1A-IMAGE');
    expect(ruleIds(evaluateX1aImage(stream({ OPI: name('X') }), 'a'))).toContain('R-X1A-IMAGE');
  });

  it('XObject /Subtype는 Form·Image만 허용하고 /OPI를 금지한다', () => {
    expect(evaluateX1aXObject(stream({ Subtype: name('Form') }), 'a')).toEqual([]);
    expect(evaluateX1aXObject(stream({ Subtype: name('Image') }), 'a')).toEqual([]);
    expect(ruleIds(evaluateX1aXObject(stream({ Subtype: name('PS') }), 'a'))).toContain('R-X1A-XOBJECT');
    expect(ruleIds(evaluateX1aXObject(stream({ Subtype: name('Form'), OPI: name('X') }), 'a'))).toContain('R-X1A-XOBJECT');
  });

  it('Shading /ShadingType는 1·2·3만 허용한다', () => {
    for (const t of [1, 2, 3]) expect(evaluateX1aShading(dict({ ShadingType: num(t) }), 'a')).toEqual([]);
    expect(ruleIds(evaluateX1aShading(dict({ ShadingType: num(4) }), 'a'))).toContain('R-X1A-SHADING');
    expect(ruleIds(evaluateX1aShading(dict({ ShadingType: num(7) }), 'a'))).toContain('R-X1A-SHADING');
  });

  it('/FontFile3 /Subtype /OpenType은 위반이고 Type1C·CIDFontType0C는 허용이다', () => {
    expect(ruleIds(evaluateX1aFontFile3('OpenType', 'a'))).toContain('R-X1A-FONT-OPENTYPE');
    expect(evaluateX1aFontFile3('Type1C', 'a')).toEqual([]);
    expect(evaluateX1aFontFile3('CIDFontType0C', 'a')).toEqual([]);
    expect(evaluateX1aFontFile3(undefined, 'a')).toEqual([]);
  });
});

describe('pdfx1a rules — R-X1A-CATALOG', () => {
  it('금지 카탈로그 키와 1.3 초과 /Version, /Names JavaScript를 위반으로 본다', () => {
    expect(evaluateX1aCatalog(dict({}), 'a')).toEqual([]);
    for (const key of ['Metadata', 'OCProperties', 'AcroForm', 'OpenAction', 'AA']) {
      expect(ruleIds(evaluateX1aCatalog(dict({ [key]: name('X') }), 'a'))).toContain('R-X1A-CATALOG');
    }
    expect(ruleIds(evaluateX1aCatalog(dict({ Version: name('1.6') }), 'a'))).toContain('R-X1A-CATALOG');
    expect(ruleIds(evaluateX1aCatalog(dict({ Version: name('1.10') }), 'a'))).toContain('R-X1A-CATALOG');
    expect(ruleIds(evaluateX1aCatalog(dict({ Version: name('1.3') }), 'a'))).not.toContain('R-X1A-CATALOG');
    expect(ruleIds(evaluateX1aCatalog(dict({ Names: dict({ JavaScript: name('X') }) }), 'a'))).toContain('R-X1A-CATALOG');
    expect(ruleIds(evaluateX1aCatalog(dict({ Names: dict({ AlternatePresentations: name('X') }) }), 'a'))).toContain('R-X1A-CATALOG');
    expect(ruleIds(evaluateX1aCatalog(dict({ Names: dict({ EmbeddedFiles: name('X') }) }), 'a'))).toContain('R-X1A-CATALOG');
  });
});

describe('pdfx1a rules — ExtGState profile 분기 (R-X1A-TRANSPARENCY/R-X1A-EXTGSTATE)', () => {
  it('ExtGState /ca·/CA·/BM·/SMask·/HTP는 R-X1A-TRANSPARENCY, /TR·/TR2·/HT·/RI는 R-X1A-EXTGSTATE다', () => {
    for (const key of ['ca', 'CA', 'BM', 'SMask', 'HTP']) {
      expect(ruleIds(evaluateExtGState(dict({ [key]: num(1) }), 'a', 'pdfx1a'))).toContain('R-X1A-TRANSPARENCY');
    }
    for (const key of ['TR', 'TR2', 'HT', 'RI']) {
      expect(ruleIds(evaluateExtGState(dict({ [key]: name('Default') }), 'a', 'pdfx1a'))).toContain('R-X1A-EXTGSTATE');
    }
    // X-4는 /TR2 /Default를 허용하지만 X-1a는 금지한다.
    expect(ruleIds(evaluateExtGState(dict({ TR2: name('Default') }), 'a', 'pdfx4'))).not.toContain('R-X1A-EXTGSTATE');
    expect(ruleIds(evaluateExtGState(dict({ TR2: name('Default') }), 'a', 'pdfx1a'))).toContain('R-X1A-EXTGSTATE');
  });

  it('X1A-F05: ExtGState /TK true·false는 R-X1A-TRANSPARENCY 위반이다', () => {
    for (const value of [true, false]) {
      const violations = evaluateExtGState(
        dict({ TK: { kind: 'boolean', value } }),
        'GS1',
        'pdfx1a',
      );
      expect(
        violations.some(
          (v) => v.ruleId === 'R-X1A-TRANSPARENCY' && v.message === 'ExtGState must not contain /TK',
        ),
      ).toBe(true);
    }
  });
});

describe('pdfx1a rules — 콘텐츠 연산자 profile 분기 (R-X1A-OPERATOR)', () => {
  it('PS·rg·RG·ri는 R-X1A-OPERATOR이고 문자열 안의 "rg"는 위반이 아니다', () => {
    expect(ruleIds(evaluateContentOperations([op('rg', cnum(0), cnum(0), cnum(0))], baseCtx(), 'pdfx1a'))).toContain('R-X1A-OPERATOR');
    expect(ruleIds(evaluateContentOperations([op('RG', cnum(0), cnum(0), cnum(0))], baseCtx(), 'pdfx1a'))).toContain('R-X1A-OPERATOR');
    expect(ruleIds(evaluateContentOperations([op('ri', cname('RelativeColorimetric'))], baseCtx(), 'pdfx1a'))).toContain('R-X1A-OPERATOR');
    expect(ruleIds(evaluateContentOperations([op('PS')], baseCtx(), 'pdfx1a'))).toContain('R-X1A-OPERATOR');
    // 문자열 피연산자로 등장한 "rg"는 연산자가 아니므로 위반이 아니다.
    expect(ruleIds(evaluateContentOperations([op('Tj', strOperand('rg'))], baseCtx(), 'pdfx1a'))).not.toContain('R-X1A-OPERATOR');
    // X-4에서는 rg가 R-OP-RGB로 위반이다.
    expect(ruleIds(evaluateContentOperations([op('rg', cnum(0), cnum(0), cnum(0))], baseCtx()))).toContain('R-OP-RGB');
  });
});

describe('pdfx1a rules — 필터 profile 분기 (R-X1A-FILTER)', () => {
  it('LZWDecode·JPXDecode·JBIG2Decode·Crypt·ASCIIHex/ASCII85는 R-X1A-FILTER다', () => {
    for (const f of ['LZWDecode', 'JPXDecode', 'JBIG2Decode', 'Crypt', 'ASCIIHexDecode', 'ASCII85Decode']) {
      expect(ruleIds(evaluateFilterValue(name(f), 'a', { profile: 'pdfx1a' }))).toContain('R-X1A-FILTER');
    }
    expect(evaluateFilterValue(name('FlateDecode'), 'a', { profile: 'pdfx1a' })).toEqual([]);
    // DCTDecode는 비-이미지 스트림에서 허용되지 않는다.
    expect(ruleIds(evaluateFilterValue(name('DCTDecode'), 'a', { profile: 'pdfx1a' }))).toContain('R-X1A-FILTER');
  });

  it('Image XObject는 DCTDecode를 허용하고 그 외 스트림은 Flate/RunLength만 허용한다', () => {
    expect(evaluateStreamRules(stream({ Subtype: name('Image'), Filter: name('DCTDecode') }), 'a', { resourceKind: 'xobject', profile: 'pdfx1a' })).toEqual([]);
    expect(ruleIds(evaluateStreamRules(stream({ Subtype: name('Form'), Filter: name('DCTDecode') }), 'a', { resourceKind: 'xobject', profile: 'pdfx1a' }))).toContain('R-X1A-FILTER');
  });
});

describe('pdfx1a rules — R-X1A-CS-ALLOW과 X-4 특별색 정책의 결합', () => {
  it('convert-to-process에서 Separation은 R-CS-SPOT, 대체 RGB는 R-X1A-CS-ALT 둘 다 위반이다', () => {
    const v = evaluateX1aFinalColorSpace(separation(device('DeviceRGB')), { location: 'a', spotColorPolicy: 'convert-to-process' });
    expect(ruleIds(v)).toContain('R-CS-SPOT');
    expect(ruleIds(v)).toContain('R-X1A-CS-ALT');
  });

  it('ICCBased는 R-X1A-CS-ALLOW로 위반이다', () => {
    const v = evaluateX1aFinalColorSpace(
      { kind: 'icc', channels: 4, profileId: 'abcd', colorSpace: 'CMYK' },
      { location: 'a' },
    );
    expect(ruleIds(v)).toContain('R-X1A-CS-ALLOW');
  });
});

describe('WU-XP4-15/16 inline colour-space regressions', () => {
  it('T-8: defaults the inline profile argument from ctx.profile', () => {
    const violations: RuleViolation[] = [];
    evaluateInlineColorSpaceOperand(
      { kind: 'name', value: 'RGB' },
      { location: 'i', colorSpaces: new Map(), profile: 'pdfx1a' },
      violations,
    );
    expect(ruleIds(violations)).toContain('R-X1A-CS-ALLOW');
  });

  it('T-5: canonicalizes a PDF/X-1a inline Indexed Separation alternate before resolution', () => {
    const calls: Array<{ node: RuleNode; location: string }> = [];
    const operand: ContentOperand = {
      kind: 'array',
      items: [
        { kind: 'name', value: 'Indexed' },
        {
          kind: 'array',
          items: [
            { kind: 'name', value: 'Separation' },
            { kind: 'name', value: 'SpotA' },
            { kind: 'name', value: 'MyCmykRef' },
            { kind: 'dict', entries: new Map([['FunctionType', { kind: 'number', value: 2 }]]) },
          ],
        },
        { kind: 'number', value: 1 },
        { kind: 'string', bytes: Buffer.from([0, 0]) },
      ],
    };
    const violations: RuleViolation[] = [];
    evaluateInlineColorSpaceOperand(
      operand,
      {
        location: 'i',
        colorSpaces: new Map(),
        profile: 'pdfx1a',
        spotColorPolicy: 'preserve',
        spotRegistry: createSpotColorRegistry(),
        canonicalizeAlternate: (node, location) => {
          calls.push({ node, location });
          return { kind: 'name', value: 'DeviceCMYK' };
        },
      },
      violations,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.location).toBe('i/Indexed/base/Separation/alternate');
    expect(calls[0]?.node).toEqual({ kind: 'name', value: 'MyCmykRef' });
  });

  it('T-7: evaluates the alternate of a malformed inline DeviceN array before early return', () => {
    const operand: ContentOperand = {
      kind: 'array',
      items: [
        { kind: 'name', value: 'DeviceN' },
        { kind: 'array', items: [{ kind: 'name', value: 'Cyan' }] },
        { kind: 'name', value: 'DeviceRGB' },
      ],
    };
    const violations: RuleViolation[] = [];
    evaluateInlineColorSpaceOperand(
      operand,
      {
        location: 'i',
        colorSpaces: new Map(),
        profile: 'pdfx1a',
        spotColorPolicy: 'preserve',
        spotRegistry: createSpotColorRegistry(),
      },
      violations,
    );
    const ids = ruleIds(violations);
    expect(ids).toContain('R-CS-DEVICEN');
    expect(ids.some((id) => id === 'R-CS-DEVICE' || id === 'R-X1A-CS-ALT')).toBe(true);
  });
});

describe('pdfx1a rules — 감사 보완 회귀 테스트', () => {
  it('주석(% rg)은 연산자로 오인되지 않는다', () => {
    const ops = readContentOperations(Buffer.from('% 1 0 0 rg\n0 0 0 1 k\n', 'latin1'));
    expect(ruleIds(evaluateContentOperations(ops, baseCtx(), 'pdfx1a'))).not.toContain('R-X1A-OPERATOR');
  });

  it('BX/EX 블록 안의 미지 연산자와 PS 연산자도 위반으로 잡는다', () => {
    const ops = [op('BX'), op('PS'), op('BOGUS_OP'), op('EX')];
    const ids = ruleIds(evaluateContentOperations(ops, baseCtx(), 'pdfx1a'));
    expect(ids).toContain('R-X1A-OPERATOR');
    expect(ids).toContain('R-OPERATOR');
  });

  it('ExtGState /AIS는 R-X1A-TRANSPARENCY이고 OPM/OP/op 검증도 X-1a에서 수행된다', () => {
    expect(ruleIds(evaluateExtGState(dict({ AIS: { kind: 'boolean', value: false } }), 'a', 'pdfx1a')))
      .toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateExtGState(dict({ OPM: num(2) }), 'a', 'pdfx1a')))
      .toContain('R-EXTGSTATE');
    expect(ruleIds(evaluateExtGState(dict({ OP: name('true') }), 'a', 'pdfx1a')))
      .toContain('R-EXTGSTATE');
    expect(ruleIds(evaluateExtGState(dict({ op: num(1) }), 'a', 'pdfx1a')))
      .toContain('R-EXTGSTATE');
    expect(evaluateExtGState(dict({ OPM: num(1), OP: { kind: 'boolean', value: true }, op: { kind: 'boolean', value: false } }), 'a', 'pdfx1a'))
      .toEqual([]);
  });

  it('Catalog /Version은 엄격한 N.N 형식만 허용한다', () => {
    expect(evaluateX1aCatalog(dict({ Version: name('1.3') }), 'a')).toEqual([]);
    expect(ruleIds(evaluateX1aCatalog(dict({ Version: name('1.3foo') }), 'a'))).toContain('R-X1A-CATALOG');
    expect(ruleIds(evaluateX1aCatalog(dict({ Version: name('1.3.1') }), 'a'))).toContain('R-X1A-CATALOG');
    expect(ruleIds(evaluateX1aCatalog(dict({ Version: name('1.4') }), 'a'))).toContain('R-X1A-CATALOG');
    expect(ruleIds(evaluateX1aCatalog(dict({ Version: num(1.3) }), 'a'))).toContain('R-X1A-CATALOG');
    // 2003 (ISO 15930-4 §5): /Metadata and any Catalog /Version are allowed.
    expect(evaluateX1aCatalog(dict({ Metadata: num(1), Version: name('1.4') }), 'a', '2003')).toEqual([]);
    expect(ruleIds(evaluateX1aCatalog(dict({ Metadata: num(1) }), 'a', '2001'))).toContain('R-X1A-CATALOG');
    expect(evaluateX1aCatalog(dict({ Version: name('1.5') }), 'a', '2003')).toEqual([]);
    expect(evaluateX1aCatalog(dict({ Version: name('1.5') }), 'a', '2001')).toContainEqual(expect.objectContaining({ ruleId: 'R-X1A-CATALOG' }));
  });

  it('Image XObject /Type /XObject 생략 시에도 CCITTFaxDecode 1-bit 제약을 적용한다', () => {
    // 8-bit CCITTFaxDecode without ImageMask -> R-X1A-FILTER
    expect(ruleIds(evaluateStreamRules(
      stream({ Subtype: name('Image'), Filter: name('CCITTFaxDecode'), BitsPerComponent: num(8) }),
      'img',
      { profile: 'pdfx1a' },
    ))).toContain('R-X1A-FILTER');
    // 1-bit CCITTFaxDecode -> valid
    expect(evaluateStreamRules(
      stream({ Subtype: name('Image'), Filter: name('CCITTFaxDecode'), BitsPerComponent: num(1) }),
      'img',
      { profile: 'pdfx1a' },
    )).toEqual([]);
    // ImageMask true CCITTFaxDecode -> valid
    expect(evaluateStreamRules(
      stream({ Subtype: name('Image'), Filter: name('CCITTFaxDecode'), ImageMask: { kind: 'boolean', value: true } }),
      'img',
      { profile: 'pdfx1a' },
    )).toEqual([]);
  });

  it('Image XObject /Group과 Pattern /Group 라벨을 정확히 보고한다', () => {
    expect(ruleIds(evaluateX1aTransparency(dict({ Group: dict({ S: name('Transparency') }) }), 'img', 'image')))
      .toContain('R-X1A-TRANSPARENCY');
    const patViolations = evaluateX1aTransparency(dict({ Group: dict({ S: name('Transparency') }) }), 'pat', 'pattern');
    expect(patViolations[0]?.ruleId).toBe('R-X1A-TRANSPARENCY');
    expect(patViolations[0]?.message).toContain('Pattern');
    expect(patViolations[0]?.message).not.toContain('Form XObject');
  });

  it('인라인 이미지 필터·BPC·색공간을 X-1a 규칙으로 검증한다', () => {
    const inlineDict = (entries: Record<string, ContentOperand>): Map<string, ContentOperand> =>
      new Map(Object.entries(entries));

    // Prohibited inline filters
    for (const f of ['AHx', 'A85', 'LZW']) {
      expect(ruleIds(evaluateInlineImage(inlineDict({ F: cname(f), CS: cname('CMYK'), BPC: cnum(8) }), baseCtx(), 'pdfx1a')))
        .toContain('R-X1A-FILTER');
    }
    // Allowed inline filters
    for (const f of ['DCT', 'Fl', 'RL']) {
      expect(evaluateInlineImage(inlineDict({ F: cname(f), CS: cname('CMYK'), BPC: cnum(8) }), baseCtx(), 'pdfx1a'))
        .toEqual([]);
    }
    // CCF requires BPC=1 or ImageMask=true
    expect(ruleIds(evaluateInlineImage(inlineDict({ F: cname('CCF'), CS: cname('G'), BPC: cnum(8) }), baseCtx(), 'pdfx1a')))
      .toContain('R-X1A-FILTER');
    expect(evaluateInlineImage(inlineDict({ F: cname('CCF'), CS: cname('G'), BPC: cnum(1) }), baseCtx(), 'pdfx1a'))
      .toEqual([]);
    expect(evaluateInlineImage(inlineDict({ F: cname('CCF'), IM: { kind: 'boolean', value: true } }), baseCtx(), 'pdfx1a'))
      .toEqual([]);

    // Invalid BPC 16
    expect(ruleIds(evaluateInlineImage(inlineDict({ CS: cname('CMYK'), BPC: cnum(16) }), baseCtx(), 'pdfx1a')))
      .toContain('R-X1A-IMAGE');

    // Forbidden colour spaces
    for (const badName of ['RGB', 'DeviceRGB', 'DefaultRGB', 'DefaultGray', 'DefaultCMYK']) {
      expect(ruleIds(evaluateInlineImage(inlineDict({ CS: cname(badName), BPC: cnum(8) }), baseCtx(), 'pdfx1a')))
        .toContain('R-X1A-CS-ALLOW');
    }
    for (const csOp of [
      { kind: 'array', items: [cname('CalRGB'), { kind: 'dict', entries: new Map() }] } as ContentOperand,
      { kind: 'array', items: [cname('CalGray'), { kind: 'dict', entries: new Map() }] } as ContentOperand,
      { kind: 'array', items: [cname('Lab'), { kind: 'dict', entries: new Map() }] } as ContentOperand,
      { kind: 'array', items: [cname('ICCBased'), cnum(1)] } as ContentOperand,
    ]) {
      expect(ruleIds(evaluateInlineImage(inlineDict({ CS: csOp, BPC: cnum(8) }), baseCtx(), 'pdfx1a')))
        .toContain('R-X1A-CS-ALLOW');
    }
    // Named CS resolved to ICCBased
    const iccCtx = baseCtx({
      colorSpaces: new Map([['CS1', { kind: 'icc', channels: 4, profileId: 'abc', colorSpace: 'CMYK' }]]),
    });
    expect(ruleIds(evaluateInlineImage(inlineDict({ CS: cname('CS1'), BPC: cnum(8) }), iccCtx, 'pdfx1a')))
      .toContain('R-X1A-CS-ALLOW');
    // Indexed with invalid RGB base
    const indexedBad: ContentOperand = {
      kind: 'array',
      items: [cname('Indexed'), cname('DeviceRGB'), cnum(1), strOperand('\x00\x00\x00\xff\xff\xff')],
    };
    expect(ruleIds(evaluateInlineImage(inlineDict({ CS: indexedBad, BPC: cnum(8) }), baseCtx(), 'pdfx1a')))
      .toContain('R-X1A-CS-BASE');
  });

  it('2003 모드: ISO 15930-4 §6.16 중립 투명도 키와 §6.5 필터, Annex A 연산자를 허용한다', () => {
    expect(evaluateExtGState(dict({ SMask: name('None') }), 'a', 'pdfx1a', '2003')).toEqual([]);
    expect(evaluateExtGState(dict({ BM: name('Normal') }), 'a', 'pdfx1a', '2003')).toEqual([]);
    expect(evaluateExtGState(dict({ BM: name('Compatible') }), 'a', 'pdfx1a', '2003')).toEqual([]);
    expect(evaluateExtGState(dict({ CA: num(1), ca: num(1) }), 'a', 'pdfx1a', '2003')).toEqual([]);
    expect(evaluateExtGState(
      dict({ AIS: { kind: 'boolean', value: true }, TK: { kind: 'boolean', value: true } }),
      'a',
      'pdfx1a',
      '2003',
    )).toEqual([]);
    expect(ruleIds(evaluateExtGState(dict({ BM: name('Multiply') }), 'a', 'pdfx1a', '2003'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateExtGState(dict({ ca: num(0.5) }), 'a', 'pdfx1a', '2003'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateExtGState(dict({ HTP: name('X') }), 'a', 'pdfx1a', '2003'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateExtGState(dict({ SMask: dict({ S: name('Alpha') }) }), 'a', 'pdfx1a', '2003')))
      .toContain('R-X1A-TRANSPARENCY');

    expect(evaluateX1aTransparency(dict({ SMask: name('None') }), 'a', 'image', '2003')).toEqual([]);
    expect(ruleIds(evaluateX1aTransparency(dict({ SMask: name('X') }), 'a', 'image', '2003'))).toContain('R-X1A-TRANSPARENCY');
    expect(evaluateX1aTransparency(dict({ SMaskInData: num(0) }), 'a', 'image', '2003')).toEqual([]);
    expect(ruleIds(evaluateX1aTransparency(dict({ SMaskInData: num(1) }), 'a', 'image', '2003'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateX1aTransparency(dict({ Matte: num(1) }), 'a', 'image', '2003'))).toContain('R-X1A-TRANSPARENCY');
    expect(evaluateX1aTransparency(dict({ Group: dict({ S: name('Normal') }) }), 'a', 'page', '2003')).toEqual([]);
    expect(evaluateX1aTransparency(dict({ Group: dict({}) }), 'a', 'form', '2003')).toEqual([]);
    expect(ruleIds(evaluateX1aTransparency(dict({ Group: dict({ S: name('Transparency') }) }), 'a', 'page', '2003')))
      .toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateX1aTransparency(dict({ Group: dict({ S: name('Transparency') }) }), 'a', 'form', '2003')))
      .toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateX1aTransparency(dict({ Group: dict({ S: name('Transparency') }) }), 'a', 'pattern', '2003')))
      .toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateX1aTransparency(dict({ Group: dict({ S: name('Transparency') }) }), 'a', 'image', '2003')))
      .toContain('R-X1A-TRANSPARENCY');

    // 2001 회귀: 같은 항목이 모두 위반이다.
    expect(ruleIds(evaluateExtGState(dict({ SMask: name('None') }), 'a', 'pdfx1a'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateExtGState(dict({ BM: name('Normal') }), 'a', 'pdfx1a'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateExtGState(dict({ CA: num(1) }), 'a', 'pdfx1a'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateX1aTransparency(dict({ SMask: name('None') }), 'a', 'image'))).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(evaluateX1aTransparency(dict({ Group: dict({ S: name('Normal') }) }), 'a', 'page'))).toContain('R-X1A-TRANSPARENCY');

    for (const f of ['ASCIIHexDecode', 'AHx', 'ASCII85Decode', 'A85', 'FlateDecode', 'RunLengthDecode']) {
      expect(evaluateFilterValue(name(f), 'a', { profile: 'pdfx1a', pdfx1aVersion: '2003' })).toEqual([]);
    }
    for (const f of ['LZWDecode', 'LZW', 'JBIG2Decode', 'JPXDecode', 'JPX', 'Crypt']) {
      expect(ruleIds(evaluateFilterValue(name(f), 'a', { profile: 'pdfx1a', pdfx1aVersion: '2003' }))).toContain('R-X1A-FILTER');
    }
    expect(ruleIds(evaluateFilterValue(name('ASCII85Decode'), 'a', { profile: 'pdfx1a' }))).toContain('R-X1A-FILTER');
    expect(evaluateStreamRules(
      stream({ Subtype: name('Form'), Filter: name('ASCII85Decode') }),
      'a',
      { resourceKind: 'xobject', profile: 'pdfx1a', pdfx1aVersion: '2003' },
    )).toEqual([]);
    const inlineDict = (entries: Record<string, ContentOperand>): Map<string, ContentOperand> =>
      new Map(Object.entries(entries));
    expect(evaluateInlineImage(
      inlineDict({ F: cname('A85'), CS: cname('CMYK'), BPC: cnum(8) }),
      baseCtx(),
      'pdfx1a',
      '2003',
    )).toEqual([]);
    expect(ruleIds(evaluateInlineImage(
      inlineDict({ F: cname('LZW'), CS: cname('CMYK'), BPC: cnum(8) }),
      baseCtx(),
      'pdfx1a',
      '2003',
    ))).toContain('R-X1A-FILTER');

    expect(ruleIds(evaluateContentOperations([op('ri', cname('RelativeColorimetric'))], baseCtx(), 'pdfx1a', '2003')))
      .not.toContain('R-X1A-OPERATOR');
    expect(ruleIds(evaluateContentOperations([op('rg', cnum(0), cnum(0), cnum(0))], baseCtx(), 'pdfx1a', '2003')))
      .toContain('R-X1A-OPERATOR');
    expect(ruleIds(evaluateContentOperations([op('PS')], baseCtx(), 'pdfx1a', '2003'))).toContain('R-X1A-OPERATOR');
    expect(ruleIds(evaluateContentOperations([op('ri', cname('RelativeColorimetric'))], baseCtx(), 'pdfx1a')))
      .toContain('R-X1A-OPERATOR');
  });

  it('X1A-F08: 인라인 Indexed(Separation)는 convert-to-process 정책에서 R-CS-SPOT 위반이다', () => {
    const inlineDict = (entries: Record<string, ContentOperand>): Map<string, ContentOperand> =>
      new Map(Object.entries(entries));
    const indexedSeparation: ContentOperand = {
      kind: 'array',
      items: [
        cname('Indexed'),
        {
          kind: 'array',
          items: [
            cname('Separation'),
            cname('Spot'),
            cname('DeviceCMYK'),
            { kind: 'dict', entries: new Map([['FunctionType', cnum(2)]]) },
          ],
        },
        cnum(1),
        strOperand('\x00\xff'),
      ],
    };
    expect(ruleIds(evaluateInlineImage(
      inlineDict({ CS: indexedSeparation, BPC: cnum(8) }),
      baseCtx({ spotColorPolicy: 'convert-to-process' }),
      'pdfx1a',
    ))).toContain('R-CS-SPOT');
    expect(ruleIds(evaluateInlineImage(
      inlineDict({ CS: indexedSeparation, BPC: cnum(8) }),
      baseCtx({ spotColorPolicy: 'preserve' }),
      'pdfx1a',
    ))).not.toContain('R-CS-SPOT');
  });
});
