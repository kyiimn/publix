import { describe, expect, it } from 'vitest';
import { getIccProfileId } from '@publix/imaging';
import {
  checkPdfNameRaw,
  checkSubsetFontName,
  checkTextGlyphBytes,
  countTtfCmapEncodings,
  evaluateContentOperations,
  evaluateExtGState,
  evaluateFinalColorSpace,
  evaluateImageAlternates,
  evaluatePdfx4pProfileRef,
  evaluateInlineImage,
  evaluateMetadataStreamDict,
  evaluateStreamRules,
  evaluateViewerPreferences,
  evaluateTrueTypeEncoding,
  inspectColorSpaceForRgb,
  inspectInlineColorSpaceForRgb,
  isFourColorIcc,
  isRgbRuleNode,
  readTtfCmapEncodings,
  readTtfMaxpNumGlyphs,
  validateEmbeddedFontProgramHeader,
  validateIndexedColorSpace,
  type ContentRuleContext,
  type ResolvedColorSpace,
  type ResolvedFont,
  type ResolvedExtGState,
  type RuleNode,
  type RuleViolation,
} from './rules.js';
import { createSpotColorRegistry } from './spot-color-registry.js';
import type { ContentOperand, ContentOperation } from '../pdf-content-reader.js';
import { makeMinimalIcc } from '../__test__/icc-fixture.js';
import { buildMinimalCff, buildMinimalPfa, buildMinimalPfb, buildMinimalTtf } from '../__test__/ttf-fixture.js';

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
const arr = (items: RuleNode[]): RuleNode => ({ kind: 'array', items });

const cmykDevice: ResolvedColorSpace = { kind: 'device', name: 'DeviceCMYK' };
const icc4: ResolvedColorSpace = { kind: 'icc', channels: 4, profileId: 'abcd', colorSpace: 'CMYK' };

const buildTtfBuffer = buildMinimalTtf;

const font = (overrides: Partial<ResolvedFont> = {}): ResolvedFont => ({
  key: 'F1',
  subtype: 'Type0',
  embedded: true,
  encodingKind: 'type0-identity',
  cidToGid: 'identity',
  ...overrides,
});

const op = (opName: string, ...operands: ContentOperand[]): ContentOperation =>
  ({ kind: 'operator', name: opName, operands });

const baseCtx = (overrides: Partial<ContentRuleContext> = {}): ContentRuleContext => ({
  location: 'page',
  fonts: new Map(),
  colorSpaces: new Map(),
  extGStates: new Map(),
  xObjects: new Map(),
  shadings: new Map(),
  ...overrides,
});

describe('rules — 색공간 규칙', () => {
  it('R-CS-DEVICE: DeviceRGB와 DefaultGray/DefaultCMYK는 위반이고 DeviceGray·DeviceCMYK는 통과한다', () => {
    expect(evaluateFinalColorSpace({ kind: 'device', name: 'DeviceRGB' }, { location: 'a' }).some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
    expect(evaluateFinalColorSpace({ kind: 'device', name: 'DefaultGray' }, { location: 'a' }).some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
    expect(evaluateFinalColorSpace({ kind: 'device', name: 'DefaultCMYK' }, { location: 'a' }).some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
    expect(evaluateFinalColorSpace(cmykDevice, { location: 'a' })).toEqual([]);
    expect(evaluateFinalColorSpace({ kind: 'device', name: 'DeviceGray' }, { location: 'a' })).toEqual([]);
  });

  it('R-CS-ICC-IDENT: 4색 ICCBased 프로파일 ID가 OutputIntent와 같으면 위반이다', () => {
    const v = evaluateFinalColorSpace(icc4, { location: 'a', outputIntentProfileId: 'ABCD' });
    expect(v.some((x) => x.ruleId === 'R-CS-ICC-IDENT')).toBe(true);
    expect(evaluateFinalColorSpace(icc4, { location: 'a', outputIntentProfileId: 'other' })).toEqual([]);
  });

  it('R-CS-SPOT: convert-to-process에서는 Separation/DeviceN을 거부한다', () => {
    const sep: ResolvedColorSpace = {
      kind: 'separation',
      name: 'S1',
      alternate: cmykDevice,
      alternateNode: name('DeviceCMYK'),
      tintTransform: num(1),
    };
    expect(evaluateFinalColorSpace(sep, { location: 'a', spotColorPolicy: 'convert-to-process' }).some((v) => v.ruleId === 'R-CS-SPOT')).toBe(true);
  });

  it('isFourColorIcc는 Indexed/Separation/DeviceN/Shading 내부까지 재귀 판정하고 4CLR을 CMYK와 구분한다', () => {
    const icc4Clr: ResolvedColorSpace = { kind: 'icc', channels: 4, profileId: 'abcd', colorSpace: '4CLR' };
    expect(isFourColorIcc({ kind: 'indexed', base: icc4 })).toBe(true);
    expect(isFourColorIcc({ kind: 'shading', colorSpace: icc4 })).toBe(true);
    expect(isFourColorIcc({
      kind: 'separation', name: 'S1', alternate: icc4, alternateNode: name('X'), tintTransform: num(1),
    })).toBe(true);
    expect(isFourColorIcc({
      kind: 'devicen', names: ['S1'], alternate: icc4, alternateNode: name('X'), tintTransform: num(1),
    })).toBe(true);
    expect(isFourColorIcc({ kind: 'indexed', base: cmykDevice })).toBe(false);
    expect(isFourColorIcc(icc4Clr)).toBe(false);
    expect(evaluateFinalColorSpace(icc4Clr, { location: 'a', outputIntentProfileId: 'ABCD' })).toEqual([]);
  });

  it('ICCBased /Alternate가 RGB여도 프로필 channels/profileId를 보존해 R-CS-ICC-IDENT와 R-CS-DEVICE/RGB를 함께 보고한다', () => {
    const cmykIccBytes = makeMinimalIcc('prtr', 'CMYK');
    const cmykIccId = getIccProfileId(cmykIccBytes);
    const iccArray: RuleNode = arr([
      name('ICCBased'),
      {
        kind: 'stream',
        entries: new Map([['N', num(4)], ['Alternate', name('DeviceRGB')]]),
        decodedBytes: cmykIccBytes,
      },
    ]);
    expect(isRgbRuleNode(iccArray)).toBe(true);
    const sepWithIccAlt: ResolvedColorSpace = {
      kind: 'separation',
      name: 'SpotIccAlt',
      alternate: {
        kind: 'icc',
        channels: 4,
        profileId: cmykIccId,
        colorSpace: 'CMYK',
        alternate: { kind: 'device', name: 'DeviceRGB' },
      },
      alternateNode: iccArray,
      tintTransform: dict({ FunctionType: num(2) }),
    };
    const sepViolations = evaluateFinalColorSpace(sepWithIccAlt, {
      location: 'sep-icc-alt',
      outputIntentProfileId: cmykIccId,
      spotColorPolicy: 'preserve',
      spotRegistry: createSpotColorRegistry(),
    });
    expect(sepViolations.some((x) => x.ruleId === 'R-CS-ICC-IDENT')).toBe(true);
    expect(sepViolations.some((x) => x.ruleId === 'R-CS-DEVICE')).toBe(true);

    const devnWithIccAlt: ResolvedColorSpace = {
      kind: 'devicen',
      names: ['SpotIccAlt'],
      alternate: cmykDevice,
      alternateNode: name('DeviceCMYK'),
      tintTransform: num(1),
      attributes: dict({
        Colorants: dict({
          SpotIccAlt: arr([name('Separation'), name('SpotIccAlt'), iccArray, dict({ FunctionType: num(2) })]),
        }),
      }),
    };
    const v = evaluateFinalColorSpace(devnWithIccAlt, {
      location: 'icc-alt',
      outputIntentProfileId: cmykIccId,
      spotColorPolicy: 'preserve',
      spotRegistry: createSpotColorRegistry(),
    });
    expect(v.some((x) => x.ruleId === 'R-CS-ICC-IDENT')).toBe(true);
    expect(v.some((x) => x.ruleId === 'R-CS-DEVICE')).toBe(true);
  });
});

describe('rules — ExtGState·스트림·인라인 이미지', () => {
  it('R-EXTGSTATE / R-HALFTONE / R-BLEND (M3 포함)', () => {
    expect(evaluateExtGState(dict({ TR: name('X') }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ HTP: name('X') }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ TR2: name('Default') }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ TR2: name('Other') }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ SMask: dict({ S: name('Alpha'), G: dict({}), TR: name('Identity') }) }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ SMask: dict({ S: name('Alpha'), G: dict({}), TR: num(1) }) }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ SMask: dict({ TR: name('Identity') }) }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ SMask: dict({ S: name('Bad'), G: dict({}) }) }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ SMask: dict({ S: name('Alpha'), G: dict({}), BC: arr([name('x')]) }) }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ ca: num(1.5) }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ CA: num(-0.1) }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ AIS: num(1) }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ TK: name('true') }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ RI: name('Perceptual') }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ RI: name('Bogus') }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ BM: name('Multiply') }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ BM: name('Bogus') }), 'a').some((v) => v.ruleId === 'R-BLEND')).toBe(true);
    expect(evaluateExtGState(dict({ BM: arr([]) }), 'a').some((v) => v.ruleId === 'R-BLEND')).toBe(true);
    expect(evaluateExtGState(dict({ HT: name('Default') }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ HT: name('CustomHT') }), 'a').some((v) => v.ruleId === 'R-HALFTONE')).toBe(true);
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(1) }) }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(5) }) }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(6) }) }), 'a').some((v) => v.ruleId === 'R-HALFTONE')).toBe(true);
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(1), HalftoneName: name('X') }) }), 'a').some((v) => v.ruleId === 'R-HALFTONE')).toBe(true);
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(1), TransferFunction: name('Identity') }) }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(1), TransferFunction: name('Custom') }) }), 'a').some((v) => v.ruleId === 'R-HALFTONE')).toBe(true);
    // /OPM must be 0 or 1; /OP and /op must be booleans
    expect(evaluateExtGState(dict({ OPM: num(0) }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ OPM: num(1) }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ OPM: num(2) }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE' && v.message.includes('/OPM'))).toBe(true);
    expect(evaluateExtGState(dict({ OPM: name('1') }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE' && v.message.includes('/OPM'))).toBe(true);
    expect(evaluateExtGState(dict({ OP: { kind: 'boolean', value: true }, op: { kind: 'boolean', value: false } }), 'a')).toEqual([]);
    expect(evaluateExtGState(dict({ OP: num(1) }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE' && v.message.includes('/OP'))).toBe(true);
    expect(evaluateExtGState(dict({ op: name('true') }), 'a').some((v) => v.ruleId === 'R-EXTGSTATE' && v.message.includes('/op'))).toBe(true);
  });

  it('R-STREAM-F / R-FILTER / R-XOBJECT / R-IMAGE-INTENT', () => {
    expect(evaluateStreamRules(stream({ F: name('x') }), 'a').some((v) => v.ruleId === 'R-STREAM-F')).toBe(true);
    expect(evaluateStreamRules(stream({ Filter: name('FlateDecode') }), 'a')).toEqual([]);
    expect(evaluateStreamRules(stream({ Filter: name('LZWDecode') }), 'a').some((v) => v.ruleId === 'R-FILTER')).toBe(true);
    expect(evaluateStreamRules(stream({ Filter: name('JPXDecode') }), 'a').some((v) => v.ruleId === 'R-FILTER')).toBe(true);
    const jpxImage = stream({ Subtype: name('Image'), Filter: name('JPXDecode') });
    expect(evaluateStreamRules(jpxImage, 'a', { profile: 'pdfx4' }).some((v) => v.ruleId === 'R-FILTER')).toBe(true);
    expect(evaluateStreamRules(jpxImage, 'a', { profile: 'pdfx4', allowJpxDecode: true })).toEqual([]);
    expect(evaluateStreamRules(stream({ Filter: name('BogusDecode') }), 'a').some((v) => v.ruleId === 'R-FILTER')).toBe(true);
    expect(evaluateStreamRules(stream({ Subtype: name('Bogus') }), 'a', { resourceKind: 'xobject' }).some((v) => v.ruleId === 'R-XOBJECT')).toBe(true);
    expect(evaluateStreamRules(stream({ Subtype: name('Form'), OPI: dict({}) }), 'a', { resourceKind: 'xobject' }).some((v) => v.ruleId === 'R-XOBJECT')).toBe(true);
    expect(evaluateStreamRules(stream({ Subtype: name('Image'), Intent: name('Bogus') }), 'a', { resourceKind: 'xobject' }).some((v) => v.ruleId === 'R-IMAGE-INTENT')).toBe(true);
    expect(evaluateStreamRules(stream({ Subtype: name('Image'), Intent: name('Perceptual') }), 'a', { resourceKind: 'xobject' })).toEqual([]);
  });

  it('evaluateImageAlternates: §6.16은 /DefaultForPrinting true만 금지하고 malformed 구조를 거부한다', () => {
    expect(evaluateImageAlternates({}, 'img')).toEqual([]);
    expect(evaluateImageAlternates({ alternates: [] }, 'img')).toEqual([]);
    expect(evaluateImageAlternates({
      alternates: [{ index: 0, isValidDict: true, defaultForPrinting: false, malformedDefaultForPrinting: false }],
    }, 'img')).toEqual([]);
    expect(evaluateImageAlternates({
      alternates: [{ index: 0, isValidDict: true, defaultForPrinting: true, malformedDefaultForPrinting: false }],
    }, 'img').some((v) => v.ruleId === 'R-IMAGE-ALTERNATES' && v.message.includes('§6.16'))).toBe(true);
    expect(evaluateImageAlternates({
      alternates: [{ index: 0, isValidDict: false, defaultForPrinting: false, malformedDefaultForPrinting: false }],
    }, 'img').some((v) => v.ruleId === 'R-IMAGE-ALTERNATES' && v.message.includes('not a dictionary'))).toBe(true);
    expect(evaluateImageAlternates({
      alternates: [{ index: 1, isValidDict: true, defaultForPrinting: false, malformedDefaultForPrinting: true }],
    }, 'img').some((v) => v.ruleId === 'R-IMAGE-ALTERNATES' && v.message.includes('must be boolean'))).toBe(true);
    expect(evaluateImageAlternates({ malformedAlternates: true }, 'img').some((v) => v.ruleId === 'R-IMAGE-ALTERNATES' && v.message.includes('must be an array'))).toBe(true);
    expect(evaluateStreamRules(stream({ Subtype: name('Image'), Alternates: arr([]) }), 'a', { resourceKind: 'xobject' })).toEqual([]);
    expect(evaluateStreamRules(stream({ Subtype: name('Form'), Alternates: arr([]) }), 'a', { resourceKind: 'xobject' }).some((v) => v.ruleId === 'R-XOBJECT')).toBe(true);
  });

  it('R-FONT-ENCODING: TrueType 비심볼릭/심볼릭·플래그 상호배타·cmapEncodings(3,0/1,0/3,1)', () => {
    const nonSym = evaluateTrueTypeEncoding({
      subtype: 'TrueType',
      fontDict: dict({ Encoding: name('WinAnsiEncoding') }),
      flags: 32,
      cmapEncodingCount: undefined,
      location: 'f',
    });
    expect(nonSym).toEqual([]);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({ Encoding: name('WinAnsiEncoding') }), flags: 36, cmapEncodingCount: undefined, location: 'f',
    }).some((v) => v.ruleId === 'R-FONT-ENCODING')).toBe(true);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({ Encoding: name('WinAnsiEncoding') }), flags: 0, cmapEncodingCount: undefined, location: 'f',
    }).some((v) => v.ruleId === 'R-FONT-ENCODING')).toBe(true);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({ Encoding: name('StandardEncoding') }), flags: 32, cmapEncodingCount: undefined, location: 'f',
    }).some((v) => v.ruleId === 'R-FONT-ENCODING')).toBe(true);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType',
      fontDict: dict({ Encoding: dict({ BaseEncoding: name('WinAnsiEncoding'), Differences: arr([]) }) }),
      flags: 32, cmapEncodingCount: undefined, location: 'f',
    })).toEqual([]);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({}), flags: 4, cmapEncodingCount: 1, location: 'f',
    }).some((v) => v.ruleId === 'R-FONT-ENCODING')).toBe(true);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({}), flags: 4, cmapEncodingCount: 1, cmapEncodings: [{ platformId: 3, encodingId: 0 }], location: 'f',
    })).toEqual([]);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({}), flags: 4, cmapEncodingCount: 1, cmapEncodings: [{ platformId: 1, encodingId: 0 }], location: 'f',
    })).toEqual([]);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({}), flags: 4, cmapEncodingCount: 1, cmapEncodings: [{ platformId: 3, encodingId: 1 }], location: 'f',
    }).some((v) => v.ruleId === 'R-FONT-ENCODING')).toBe(true);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({}), flags: 4, cmapEncodingCount: 2, location: 'f',
    }).some((v) => v.ruleId === 'R-FONT-ENCODING')).toBe(true);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({ Encoding: name('WinAnsiEncoding') }), flags: 4, cmapEncodingCount: 1, location: 'f',
    }).some((v) => v.ruleId === 'R-FONT-ENCODING')).toBe(true);
  });

  it('인라인 이미지 RGB·LZW·지원되지 않는 CCF 필터를 검사한다', () => {
    const dictMap = new Map<string, ContentOperand>([
      ['CS', { kind: 'name', value: 'RGB' }],
      ['F', { kind: 'name', value: 'LZW' }],
    ]);
    const v = evaluateInlineImage(dictMap, { location: 'i', colorSpaces: new Map() });
    expect(v.some((x) => x.ruleId === 'R-INLINE-IMAGE')).toBe(true);
    const v2 = evaluateInlineImage(
      new Map([
        ['CS', { kind: 'name', value: 'CMYK' }],
        ['F', { kind: 'name', value: 'Bogus' }],
      ]),
      { location: 'i', colorSpaces: new Map() },
    );
    expect(v2.some((x) => x.ruleId === 'R-FILTER')).toBe(true);
    const ccf = evaluateInlineImage(
      new Map([
        ['CS', { kind: 'name', value: 'G' }],
        ['F', { kind: 'name', value: 'CCF' }],
      ]),
      { location: 'i', colorSpaces: new Map() },
    );
    expect(ccf.some((x) => x.ruleId === 'R-FILTER')).toBe(true);
  });
});

describe('rules — 텍스트·오버프린트·Name', () => {
  it('R-NOTDEF: Type0 Identity CID 0, maxp 범위 초과, CIDToGIDMap, Type3, 단순 인코딩·Differences', () => {
    expect(checkTextGlyphBytes(font(), Buffer.from([0, 0]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(font(), Buffer.from([0, 1]), 'p')).toEqual([]);
    expect(checkTextGlyphBytes(font({ numGlyphs: 5 }), Buffer.from([0, 5]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(font({ numGlyphs: 5 }), Buffer.from([0, 4]), 'p')).toEqual([]);
    // Odd byte length in Type0 Identity emits R-FONT-MAPPING and returns early (no bogus R-NOTDEF).
    const oddV = checkTextGlyphBytes(font(), Buffer.from([0, 0, 1]), 'p');
    expect(oddV.map((v) => v.ruleId)).toEqual(['R-FONT-MAPPING']);
    const zeroMap = new Uint8Array(512);
    expect(checkTextGlyphBytes(font({ cidToGid: zeroMap }), Buffer.from([0, 1]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(font({ encodingKind: 'type0-unsupported' }), Buffer.from([0, 1]), 'p').some((v) => v.ruleId === 'R-FONT-MAPPING')).toBe(true);

    // Type3 CharProcs verification (H9)
    const type3: ResolvedFont = {
      key: 'T3',
      subtype: 'Type3',
      embedded: true,
      encodingKind: 'simple',
      differences: new Map([[97, 'a'], [98, 'missing'], [99, '.notdef']]),
      charProcNames: new Set(['a']),
    };
    expect(checkTextGlyphBytes(type3, Buffer.from([97]), 'p')).toEqual([]);
    expect(checkTextGlyphBytes(type3, Buffer.from([98]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(type3, Buffer.from([99]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(type3, Buffer.from([100]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);

    const simple: ResolvedFont = {
      key: 'F1', subtype: 'Type1', embedded: true, encodingKind: 'simple', simpleEncoding: 'WinAnsiEncoding',
    };
    expect(checkTextGlyphBytes(simple, Buffer.from([65]), 'p')).toEqual([]);
    expect(checkTextGlyphBytes(simple, Buffer.from([0]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    const simpleDiff = { ...simple, differences: new Map([[65, '.notdef']]) };
    expect(checkTextGlyphBytes(simpleDiff, Buffer.from([65]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
  });

  it('R-CS-ICC-OPM: 같은 ExtGState라도 실제 오버프린트 4색 ICCBased만 위반이고 q/Q가 OPM/op를 복원한다', () => {
    const extGStates = new Map<string, ResolvedExtGState>([
      ['GS', { overprintFill: true, overprintMode: 1 }],
    ]);
    const colorSpaces = new Map<string, ResolvedColorSpace>([
      ['ICC4', icc4],
      ['CMYK', cmykDevice],
    ]);
    const mk = (cs: string): ContentOperation[] => [
      op('q'),
      op('gs', { kind: 'name', value: 'GS' }),
      op('cs', { kind: 'name', value: cs }),
      op('scn', { kind: 'number', value: 0 }, { kind: 'number', value: 0 }, { kind: 'number', value: 0 }, { kind: 'number', value: 1 }),
      op('f'),
      op('Q'),
    ];
    expect(evaluateContentOperations(mk('CMYK'), baseCtx({ extGStates, colorSpaces }))).toEqual([]);
    const iccViolations = evaluateContentOperations(
      [op('q'), op('gs', { kind: 'name', value: 'GS' }), op('cs', { kind: 'name', value: 'ICC4' }), op('f'), op('Q')],
      baseCtx({ extGStates, colorSpaces }),
    );
    expect(iccViolations.some((v) => v.ruleId === 'R-CS-ICC-OPM')).toBe(true);
    // After Q restores OPM=0 / op=false, drawing ICC4 must be clean.
    const restoredViolations = evaluateContentOperations(
      [
        op('q'),
        op('gs', { kind: 'name', value: 'GS' }),
        op('Q'),
        op('cs', { kind: 'name', value: 'ICC4' }),
        op('f'),
      ],
      baseCtx({ extGStates, colorSpaces }),
    );
    expect(restoredViolations).toEqual([]);
    // OPM 0 is allowed
    const opm0 = evaluateContentOperations(
      [op('q'), op('gs', { kind: 'name', value: 'GS0' }), op('cs', { kind: 'name', value: 'ICC4' }), op('f'), op('Q')],
      baseCtx({ extGStates: new Map([['GS0', { overprintFill: true, overprintMode: 0 }]]), colorSpaces }),
    );
    expect(opm0).toEqual([]);
  });

  it('R-OPERATOR / R-OP-RGB / R-RI / unmatched Q / unknown Tf', () => {
    expect(evaluateContentOperations([op('PS')], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('BogusOp')], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('Q')], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    const rgViolations = evaluateContentOperations([
      op('rg', { kind: 'number', value: 0 }, { kind: 'number', value: 0 }, { kind: 'number', value: 0 }),
    ], baseCtx());
    expect(rgViolations.some((v) => v.ruleId === 'R-OP-RGB')).toBe(true);
    expect(rgViolations.some((v) => v.ruleId === 'R-COLORSPACE')).toBe(false);
    const csViolations = evaluateContentOperations([op('cs', { kind: 'name', value: 'DeviceRGB' })], baseCtx());
    expect(csViolations.some((v) => v.ruleId === 'R-OP-RGB')).toBe(true);
    expect(csViolations.some((v) => v.ruleId === 'R-COLORSPACE')).toBe(false);
    expect(evaluateContentOperations([op('ri', { kind: 'name', value: 'Saturation' })], baseCtx())).toEqual([]);
    expect(evaluateContentOperations([op('ri', { kind: 'name', value: 'Bogus' })], baseCtx()).some((v) => v.ruleId === 'R-RI')).toBe(true);
    expect(evaluateContentOperations([op('Tf', { kind: 'name', value: 'Unknown' }, { kind: 'number', value: 12 })], baseCtx()).some((v) => v.ruleId === 'R-FONT-MAPPING')).toBe(true);
  });

  it('MAX_CONTENT_STRING_BYTES (32767/32768) 및 MAX_Q_NESTING_DEPTH (28/29) 경계를 검사한다', () => {
    const simpleFont = font({ subtype: 'Type1', encodingKind: 'simple', simpleEncoding: 'WinAnsiEncoding' });
    const ctx = baseCtx({ fonts: new Map([['F1', simpleFont]]) });
    const okStr = evaluateContentOperations([
      op('BT'),
      op('Tf', { kind: 'name', value: 'F1' }, { kind: 'number', value: 12 }),
      op('Tj', { kind: 'string', bytes: Buffer.alloc(32_767, 0x41) }),
      op('ET'),
    ], ctx);
    expect(okStr).toEqual([]);
    const badStr = evaluateContentOperations([
      op('BT'),
      op('Tf', { kind: 'name', value: 'F1' }, { kind: 'number', value: 12 }),
      op('Tj', { kind: 'string', bytes: Buffer.alloc(32_768, 0x41) }),
      op('ET'),
    ], ctx);
    expect(badStr.some((v) => v.ruleId === 'R-STRUCT-LIMIT')).toBe(true);

    const qs = (n: number): ContentOperation[] => [
      ...Array.from({ length: n }, () => op('q')),
      ...Array.from({ length: n }, () => op('Q')),
    ];
    expect(evaluateContentOperations(qs(28), baseCtx())).toEqual([]);
    expect(evaluateContentOperations(qs(29), baseCtx()).some((v) => v.ruleId === 'R-STRUCT-LIMIT')).toBe(true);
  });

  it('g/G/k/K/RG 장치 색공간 연산자와 DefaultGray/DefaultCMYK/DefaultRGB를 처리한다', () => {
    const num = (value: number): ContentOperand => ({ kind: 'number', value });
    expect(evaluateContentOperations([
      op('RG', { kind: 'number', value: 0 }, { kind: 'number', value: 0 }, { kind: 'number', value: 0 }),
    ], baseCtx()).some((v) => v.ruleId === 'R-OP-RGB')).toBe(true);
    expect(evaluateContentOperations([op('G', num(0.5))], baseCtx())).toEqual([]);
    expect(evaluateContentOperations([op('g', num(0.5))], baseCtx())).toEqual([]);
    expect(evaluateContentOperations([op('K', num(0), num(0), num(0), num(1))], baseCtx())).toEqual([]);
    expect(evaluateContentOperations([op('k', num(0), num(0), num(0), num(1))], baseCtx())).toEqual([]);
    expect(evaluateContentOperations([op('cs', { kind: 'name', value: 'DefaultGray' })], baseCtx()).some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
    expect(evaluateContentOperations([op('cs', { kind: 'name', value: 'DefaultCMYK' })], baseCtx()).some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
    expect(evaluateContentOperations([op('CS', { kind: 'name', value: 'DefaultRGB' })], baseCtx()).some((v) => v.ruleId === 'R-OP-RGB')).toBe(true);
  });

  it('gs/Tf/cs/CS/Do/sh 누락·비이름 피연산자는 R-OPERATOR, 활성 폰트 없는 텍스트 출력은 R-FONT-MAPPING, Tr 범위 초과는 R-OPERATOR를 보고한다', () => {
    expect(evaluateContentOperations([op('gs', { kind: 'name', value: 'Unknown' })], baseCtx()).some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateContentOperations([op('Do', { kind: 'name', value: 'Unknown' })], baseCtx()).some((v) => v.ruleId === 'R-XOBJECT')).toBe(true);
    expect(evaluateContentOperations([op('sh', { kind: 'name', value: 'Unknown' })], baseCtx()).some((v) => v.ruleId === 'R-CS-UNKNOWN')).toBe(true);
    expect(evaluateContentOperations([op('gs', { kind: 'number', value: 1 })], baseCtx()).map((v) => v.ruleId)).toEqual(['R-OPERATOR']);
    expect(evaluateContentOperations([op('Tf', { kind: 'number', value: 12 })], baseCtx()).map((v) => v.ruleId)).toEqual(['R-OPERATOR', 'R-OPERATOR']);
    expect(evaluateContentOperations([op('Tf', { kind: 'number', value: 12 }, { kind: 'number', value: 12 })], baseCtx()).map((v) => v.ruleId)).toEqual(['R-OPERATOR']);
    expect(evaluateContentOperations([op('cs')], baseCtx()).map((v) => v.ruleId)).toEqual(['R-OPERATOR']);
    expect(evaluateContentOperations([op('CS', { kind: 'number', value: 1 })], baseCtx()).map((v) => v.ruleId)).toEqual(['R-OPERATOR']);
    expect(evaluateContentOperations([op('Do')], baseCtx()).map((v) => v.ruleId)).toEqual(['R-OPERATOR']);
    expect(evaluateContentOperations([op('sh', { kind: 'number', value: 1 })], baseCtx()).map((v) => v.ruleId)).toEqual(['R-OPERATOR']);
    expect(evaluateContentOperations([op('BT'), op('Tj', { kind: 'string', bytes: Buffer.from('A') }), op('ET')], baseCtx()).map((v) => v.ruleId)).toEqual(['R-FONT-MAPPING']);
    expect(evaluateContentOperations([op('BT'), op('TJ', { kind: 'array', items: [{ kind: 'string', bytes: Buffer.from('A') }] }), op('ET')], baseCtx()).map((v) => v.ruleId)).toEqual(['R-FONT-MAPPING']);
    expect(evaluateContentOperations([op('BT'), op("'", { kind: 'string', bytes: Buffer.from('A') }), op('ET')], baseCtx()).map((v) => v.ruleId)).toEqual(['R-FONT-MAPPING']);
    expect(evaluateContentOperations([op('BT'), op('"', { kind: 'number', value: 0 }, { kind: 'number', value: 0 }, { kind: 'string', bytes: Buffer.from('A') }), op('ET')], baseCtx()).map((v) => v.ruleId)).toEqual(['R-FONT-MAPPING']);
    // Text-showing operators outside BT/ET must also be flagged with R-OPERATOR
    expect(evaluateContentOperations([op('Tj', { kind: 'string', bytes: Buffer.from('A') })], baseCtx()).map((v) => v.ruleId)).toEqual(['R-OPERATOR', 'R-FONT-MAPPING']);
    expect(evaluateContentOperations([op('Tr', { kind: 'name', value: 'x' })], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('Tr', { kind: 'number', value: 99 })], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('Tr', { kind: 'number', value: 2 })], baseCtx())).toEqual([]);
  });

  it('"와 \' 텍스트 연산자·TJ 비배열 피연산자를 처리한다', () => {
    const ctx = baseCtx({ fonts: new Map([['F1', font()]]) });
    const dbl = evaluateContentOperations([
      op('BT'),
      op('Tf', { kind: 'name', value: 'F1' }, { kind: 'number', value: 12 }),
      op('"', { kind: 'number', value: 0 }, { kind: 'number', value: 0 }, { kind: 'string', bytes: Buffer.from([0, 1]) }),
      op('ET'),
    ], ctx);
    expect(dbl).toEqual([]);
    const sq = evaluateContentOperations([
      op('BT'),
      op('Tf', { kind: 'name', value: 'F1' }, { kind: 'number', value: 12 }),
      op("'", { kind: 'string', bytes: Buffer.from([0, 1]) }),
      op('ET'),
    ], ctx);
    expect(sq).toEqual([]);
    const tjNonArray = evaluateContentOperations([
      op('BT'),
      op('Tf', { kind: 'name', value: 'F1' }, { kind: 'number', value: 12 }),
      op('TJ', { kind: 'string', bytes: Buffer.from([0, 1]) }),
      op('ET'),
    ], ctx);
    expect(tjNonArray.some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
  });

  it('나머지 허용 연산자(경로·그래픽·텍스트 상태)는 위반 없이 통과한다', () => {
    const ops = [
      op('w', { kind: 'number', value: 1 }),
      op('m', { kind: 'number', value: 0 }, { kind: 'number', value: 0 }),
      op('l', { kind: 'number', value: 10 }, { kind: 'number', value: 10 }),
      op('c', { kind: 'number', value: 1 }, { kind: 'number', value: 1 }, { kind: 'number', value: 2 }, { kind: 'number', value: 2 }, { kind: 'number', value: 3 }, { kind: 'number', value: 3 }),
      op('re', { kind: 'number', value: 0 }, { kind: 'number', value: 0 }, { kind: 'number', value: 5 }, { kind: 'number', value: 5 }),
      op('W'),
      op('W*'),
      op('BT'),
      op('ET'),
      op('Tc', { kind: 'number', value: 0 }),
      op('Td', { kind: 'number', value: 0 }, { kind: 'number', value: 0 }),
      op('Tm', { kind: 'number', value: 1 }, { kind: 'number', value: 0 }, { kind: 'number', value: 0 }, { kind: 'number', value: 1 }, { kind: 'number', value: 0 }, { kind: 'number', value: 0 }),
      op('T*'),
      op('BMC'),
      op('EMC'),
      op('BDC', { kind: 'name', value: 'Tag' }),
      op('EMC'),
      op('BX'),
      op('EX'),
    ];
    expect(evaluateContentOperations(ops, baseCtx())).toEqual([]);
  });

  it('inspectColorSpaceForRgb는 모든 색공간 종류를 판정한다', () => {
    expect(inspectColorSpaceForRgb({ kind: 'device', name: 'DeviceRGB' }).rgb).toBe('DeviceRGB');
    expect(inspectColorSpaceForRgb({ kind: 'device', name: 'DeviceCMYK' }).rgb).toBeNull();
    expect(inspectColorSpaceForRgb({ kind: 'calrgb' }).rgb).toBe('CalRGB');
    expect(inspectColorSpaceForRgb({ kind: 'calgray' }).rgb).toBeNull();
    expect(inspectColorSpaceForRgb({ kind: 'lab' }).rgb).toBeNull();
    expect(inspectColorSpaceForRgb({ kind: 'icc', channels: 4, colorSpace: 'RGB ', profileId: 'p' }).rgb).toContain('RGB');
    expect(inspectColorSpaceForRgb({ kind: 'icc', channels: 4, colorSpace: 'CMYK' }).rgb).toBeNull();
    expect(inspectColorSpaceForRgb({ kind: 'icc', channels: 4, colorSpace: 'Bogus' }).undetermined).toContain('unsupported');
    expect(inspectColorSpaceForRgb({ kind: 'indexed', base: { kind: 'device', name: 'DeviceRGB' } }).rgb).toBe('DeviceRGB');
    expect(inspectColorSpaceForRgb({ kind: 'pattern', base: { kind: 'device', name: 'DeviceRGB' } }).rgb).toBe('DeviceRGB');
    expect(inspectColorSpaceForRgb({ kind: 'pattern' }).rgb).toBeNull();
    expect(inspectColorSpaceForRgb({ kind: 'shading', colorSpace: { kind: 'device', name: 'DeviceRGB' } }).rgb).toBe('DeviceRGB');
    expect(inspectColorSpaceForRgb({ kind: 'separation', name: 'S', alternate: { kind: 'device', name: 'DeviceRGB' }, alternateNode: name('x'), tintTransform: num(1) }).rgb).toContain('Separation');
    expect(inspectColorSpaceForRgb({ kind: 'devicen', names: ['Spot1'], alternate: { kind: 'device', name: 'DeviceRGB' }, alternateNode: name('x'), tintTransform: num(1) }).rgb).toContain('DeviceN');
    expect(inspectColorSpaceForRgb({ kind: 'unknown', reason: 'x' }).undetermined).toBe('x');
  });

  it('readTtfCmapEncodings / readTtfMaxpNumGlyphs는 SFNT·cmap 버전·오프셋 범위를 검증한다 (M4/H9)', () => {
    const valid = buildTtfBuffer({
      cmapRecords: [
        { platformId: 3, encodingId: 0 },
        { platformId: 1, encodingId: 0 },
        { platformId: 3, encodingId: 1 },
      ],
      numGlyphs: 42,
    });
    expect(countTtfCmapEncodings(valid)).toBe(3);
    expect(readTtfCmapEncodings(valid)).toEqual([
      { platformId: 3, encodingId: 0 },
      { platformId: 1, encodingId: 0 },
      { platformId: 3, encodingId: 1 },
    ]);
    expect(readTtfMaxpNumGlyphs(valid)).toBe(42);

    // Bad SFNT header version
    expect(readTtfCmapEncodings(buildTtfBuffer({ sfntVersion: 0xdeadbeef, cmapRecords: [{ platformId: 3, encodingId: 0 }] }))).toBeUndefined();
    // Bad cmap version (!= 0)
    expect(readTtfCmapEncodings(buildTtfBuffer({ cmapVersion: 1, cmapRecords: [{ platformId: 3, encodingId: 0 }] }))).toBeUndefined();
    // Out-of-bounds subtable offset
    expect(readTtfCmapEncodings(buildTtfBuffer({ cmapRecords: [{ platformId: 3, encodingId: 0, subtableOffset: 9999 }] }))).toBeUndefined();
    // Subtable offset overlapping encoding record table
    expect(readTtfCmapEncodings(buildTtfBuffer({ cmapRecords: [{ platformId: 3, encodingId: 0, subtableOffset: 4 }] }))).toBeUndefined();
    // Declared subtable length exceeds cmap table bounds (H9)
    expect(readTtfCmapEncodings(buildTtfBuffer({ cmapRecords: [{ platformId: 3, encodingId: 0, declaredLength: 999 }] }))).toBeUndefined();
    // Table directory length overflow (H9)
    expect(readTtfCmapEncodings(buildTtfBuffer({ cmapRecords: [{ platformId: 3, encodingId: 0 }], tableLengthOverflow: true }))).toBeUndefined();
    // Invalid maxp version (H9)
    expect(readTtfMaxpNumGlyphs(buildTtfBuffer({ numGlyphs: 42, maxpVersion: 0xdeadbeef }))).toBeUndefined();
    expect(readTtfMaxpNumGlyphs(buildTtfBuffer({ numGlyphs: 42, maxpVersion: 0x00010000 }))).toBe(42);
    expect(countTtfCmapEncodings(new Uint8Array(4))).toBeUndefined();

    // Subtable minimum header lengths and unknown cmap format rejection
    const buildRawCmapTtf = (subtable: Uint8Array): Uint8Array => {
      const cmap = new Uint8Array(12 + subtable.byteLength);
      const cv = new DataView(cmap.buffer);
      cv.setUint16(0, 0, false); // cmap version 0
      cv.setUint16(2, 1, false); // numRecords 1
      cv.setUint16(4, 3, false); // platformID
      cv.setUint16(6, 0, false); // encodingID
      cv.setUint32(8, 12, false); // subtableOffset
      cmap.set(subtable, 12);
      const buf = new Uint8Array(28 + cmap.byteLength);
      const bv = new DataView(buf.buffer);
      bv.setUint32(0, 0x00010000, false);
      bv.setUint16(4, 1, false);
      buf.set(Buffer.from('cmap', 'latin1'), 12);
      bv.setUint32(20, 28, false);
      bv.setUint32(24, cmap.byteLength, false);
      buf.set(cmap, 28);
      return buf;
    };
    const shortTooSmall = new Uint8Array(4);
    new DataView(shortTooSmall.buffer).setUint16(0, 0, false);
    new DataView(shortTooSmall.buffer).setUint16(2, 4, false);
    expect(readTtfCmapEncodings(buildRawCmapTtf(shortTooSmall))).toBeUndefined();

    const longTooSmall = new Uint8Array(8);
    new DataView(longTooSmall.buffer).setUint16(0, 12, false);
    new DataView(longTooSmall.buffer).setUint32(4, 8, false);
    expect(readTtfCmapEncodings(buildRawCmapTtf(longTooSmall))).toBeUndefined();

    const longValid = new Uint8Array(12);
    new DataView(longValid.buffer).setUint16(0, 12, false);
    new DataView(longValid.buffer).setUint32(4, 12, false);
    expect(readTtfCmapEncodings(buildRawCmapTtf(longValid))).toEqual([{ platformId: 3, encodingId: 0 }]);

    const unknownFormat = new Uint8Array(12);
    new DataView(unknownFormat.buffer).setUint16(0, 99, false);
    expect(readTtfCmapEncodings(buildRawCmapTtf(unknownFormat))).toBeUndefined();
  });

  it('M2: Type3 checkTextGlyphBytes는 CharProcs 존재와 BaseEncoding fallback 글리프 이름을 검증한다', () => {
    const type3WinAnsi: ResolvedFont = {
      key: 'T3W',
      subtype: 'Type3',
      embedded: true,
      encodingKind: 'simple',
      simpleEncoding: 'WinAnsiEncoding',
      differences: new Map([[97, 'a']]),
      charProcNames: new Set(['a', 'A']),
    };
    expect(checkTextGlyphBytes(type3WinAnsi, Buffer.from([97, 65]), 'p')).toEqual([]);
    expect(checkTextGlyphBytes(type3WinAnsi, Buffer.from([66]), 'p').some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('"/B"'))).toBe(true);
    expect(checkTextGlyphBytes(type3WinAnsi, Buffer.from([0]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);

    const type3EmptyProcs: ResolvedFont = {
      key: 'T3E',
      subtype: 'Type3',
      embedded: true,
      encodingKind: 'simple',
      simpleEncoding: 'WinAnsiEncoding',
      charProcNames: new Set(),
    };
    expect(checkTextGlyphBytes(type3EmptyProcs, Buffer.from([65]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(type3EmptyProcs, Buffer.from([0x80]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    // High-byte (>= 0x80) code resolves via PDF 1.6 Table D.2 (0x80 -> Euro in WinAnsiEncoding).
    expect(checkTextGlyphBytes(type3WinAnsi, Buffer.from([0x80]), 'p').some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('"/Euro"'))).toBe(true);
    const type3WinAnsiEuro: ResolvedFont = {
      ...type3WinAnsi,
      charProcNames: new Set(['Euro']),
    };
    expect(checkTextGlyphBytes(type3WinAnsiEuro, Buffer.from([0x80]), 'p')).toEqual([]);
    const type3MacHigh: ResolvedFont = {
      key: 'T3Mac',
      subtype: 'Type3',
      embedded: true,
      encodingKind: 'simple',
      simpleEncoding: 'MacRomanEncoding',
      charProcNames: new Set(['Adieresis']),
    };
    expect(checkTextGlyphBytes(type3MacHigh, Buffer.from([0x80]), 'p')).toEqual([]);
    const type3StdHigh: ResolvedFont = {
      key: 'T3Std',
      subtype: 'Type3',
      embedded: true,
      encodingKind: 'simple',
      simpleEncoding: 'StandardEncoding',
      charProcNames: new Set(['exclamdown']),
    };
    expect(checkTextGlyphBytes(type3StdHigh, Buffer.from([0xa1]), 'p')).toEqual([]);

    const type3MissingProcs: ResolvedFont = {
      key: 'T3M',
      subtype: 'Type3',
      embedded: true,
      encodingKind: 'simple',
      simpleEncoding: 'WinAnsiEncoding',
    };
    expect(checkTextGlyphBytes(type3MissingProcs, Buffer.from([65]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);

    const type3Unsupported: ResolvedFont = {
      key: 'T3U',
      subtype: 'Type3',
      embedded: true,
      encodingKind: 'simple',
      simpleEncoding: 'unsupported',
      charProcNames: new Set(['A']),
    };
    expect(checkTextGlyphBytes(type3Unsupported, Buffer.from([65]), 'p').some((v) => v.ruleId === 'R-FONT-MAPPING')).toBe(true);

    // StandardEncoding maps 0x27 -> quoteright and 0x60 -> quoteleft (PDF 1.6 Table D.2).
    const type3StdQuotes: ResolvedFont = {
      key: 'T3SQ',
      subtype: 'Type3',
      embedded: true,
      encodingKind: 'simple',
      simpleEncoding: 'StandardEncoding',
      charProcNames: new Set(['quoteright', 'quoteleft']),
    };
    expect(checkTextGlyphBytes(type3StdQuotes, Buffer.from([0x27, 0x60]), 'p')).toEqual([]);

    const type3WrongQuotes: ResolvedFont = {
      key: 'T3WQ',
      subtype: 'Type3',
      embedded: true,
      encodingKind: 'simple',
      simpleEncoding: 'StandardEncoding',
      charProcNames: new Set(['quotesingle', 'grave']),
    };
    expect(checkTextGlyphBytes(type3WrongQuotes, Buffer.from([0x27]), 'p').some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('quoteright'))).toBe(true);
    expect(checkTextGlyphBytes(type3WrongQuotes, Buffer.from([0x60]), 'p').some((v) => v.ruleId === 'R-NOTDEF' && v.message.includes('quoteleft'))).toBe(true);
  });

  it('C1/H3/M1/M6: 인라인 Separation/DeviceN alternate 검사·CalRGB spot alternate·#FF 이름 길이·malformed 인라인 CS', () => {
    const fnOp: ContentOperand = { kind: 'dict', entries: new Map([['FunctionType', { kind: 'number', value: 2 }]]) };
    const csOp = (first: string, ...rest: ContentOperand[]): ContentOperand => ({
      kind: 'array',
      items: [{ kind: 'name', value: first }, ...rest],
    });

    // C1: inline Separation with DefaultCMYK, UnknownCS, and resource-name RGB in preserve mode
    const inlineSepDefaultCmyk = evaluateInlineImage(
      new Map([['CS', csOp('Separation', { kind: 'name', value: 'S1' }, { kind: 'name', value: 'DefaultCMYK' }, fnOp)]]),
      { location: 'i', colorSpaces: new Map(), spotColorPolicy: 'preserve', spotRegistry: createSpotColorRegistry() },
    );
    expect(inlineSepDefaultCmyk.some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);

    const inlineSepUnknown = evaluateInlineImage(
      new Map([['CS', csOp('Separation', { kind: 'name', value: 'S2' }, { kind: 'name', value: 'UnknownCS' }, fnOp)]]),
      { location: 'i', colorSpaces: new Map(), spotColorPolicy: 'preserve', spotRegistry: createSpotColorRegistry() },
    );
    expect(inlineSepUnknown.some((v) => v.ruleId === 'R-CS-UNKNOWN')).toBe(true);

    const inlineSepNamedRgb = evaluateInlineImage(
      new Map([['CS', csOp('Separation', { kind: 'name', value: 'S3' }, { kind: 'name', value: 'MyRgb' }, fnOp)]]),
      {
        location: 'i',
        colorSpaces: new Map([['MyRgb', { kind: 'device', name: 'DeviceRGB' }]]),
        spotColorPolicy: 'preserve',
        spotRegistry: createSpotColorRegistry(),
      },
    );
    expect(inlineSepNamedRgb.some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);

    // C1: inline DeviceN with resource-name RGB in preserve mode
    const inlineDevNNamedRgb = evaluateInlineImage(
      new Map([['CS', csOp(
        'DeviceN',
        { kind: 'array', items: [{ kind: 'name', value: 'Cyan' }] },
        { kind: 'name', value: 'MyRgb' },
        fnOp,
      )]]),
      {
        location: 'i',
        colorSpaces: new Map([['MyRgb', { kind: 'device', name: 'DeviceRGB' }]]),
        spotColorPolicy: 'preserve',
        spotRegistry: createSpotColorRegistry(),
      },
    );
    expect(inlineDevNNamedRgb.some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);

    // H3: CalRGB spot alternate rejected in convert-to-process mode AND when spotRegistry is undefined
    const sepCalRgb: ResolvedColorSpace = {
      kind: 'separation',
      name: 'S_Cal',
      alternate: { kind: 'calrgb' },
      alternateNode: arr([name('CalRGB')]),
      tintTransform: num(1),
    };
    expect(evaluateFinalColorSpace(sepCalRgb, { location: 'a', spotColorPolicy: 'convert-to-process' }).some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
    expect(evaluateFinalColorSpace(sepCalRgb, { location: 'a', spotColorPolicy: 'preserve' }).some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);

    const calRgbParamsOp: ContentOperand = {
      kind: 'dict',
      entries: new Map([['WhitePoint', { kind: 'array', items: [{ kind: 'number', value: 0.9505 }, { kind: 'number', value: 1 }, { kind: 'number', value: 1.089 }] }]]),
    };
    const inlineSepCalRgb = evaluateInlineImage(
      new Map([['CS', csOp('Separation', { kind: 'name', value: 'S_Cal' }, csOp('CalRGB', calRgbParamsOp), fnOp)]]),
      { location: 'i', colorSpaces: new Map(), spotColorPolicy: 'convert-to-process' },
    );
    expect(inlineSepCalRgb.some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);

    const inlineSepCalRgbNoReg = evaluateInlineImage(
      new Map([['CS', csOp('Separation', { kind: 'name', value: 'S_Cal' }, csOp('CalRGB', calRgbParamsOp), fnOp)]]),
      { location: 'i', colorSpaces: new Map(), spotColorPolicy: 'preserve' },
    );
    expect(inlineSepCalRgbNoReg.some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);

    // M1: >127-byte name using raw #FF escapes (128 decoded bytes vs 128 latin1 chars)
    const raw128 = '#FF'.repeat(128);
    const decoded128 = Buffer.alloc(128, 0xff).toString('latin1');
    expect(evaluateContentOperations(
      [op('gs', { kind: 'name', value: decoded128, raw: raw128 })],
      baseCtx(),
    ).some((v) => v.ruleId === 'R-STRUCT-LIMIT' && v.message.includes('128'))).toBe(true);

    // M1: 100 decoded bytes with #FF stays <= 127 even though UTF-8 encoding of latin1 \xff would be 200 bytes
    const raw100 = '#FF'.repeat(100);
    const decoded100 = Buffer.alloc(100, 0xff).toString('latin1');
    expect(evaluateContentOperations(
      [op('gs', { kind: 'name', value: decoded100, raw: raw100 })],
      baseCtx(),
    ).some((v) => v.ruleId === 'R-STRUCT-LIMIT')).toBe(false);

    // M6: malformed missing operands in inspectInlineColorSpaceForRgb return undetermined
    expect(inspectInlineColorSpaceForRgb(csOp('Separation', { kind: 'name', value: 'S' }), new Map()).undetermined).not.toBeNull();
    expect(inspectInlineColorSpaceForRgb(csOp('Separation', { kind: 'name', value: 'S' }, { kind: 'name', value: 'DeviceCMYK' }), new Map()).undetermined).not.toBeNull();
    expect(inspectInlineColorSpaceForRgb(csOp('DeviceN', { kind: 'array', items: [{ kind: 'name', value: 'Cyan' }] }), new Map()).undetermined).not.toBeNull();
    expect(inspectInlineColorSpaceForRgb(csOp('DeviceN', { kind: 'array', items: [{ kind: 'name', value: 'Cyan' }] }, { kind: 'name', value: 'DeviceCMYK' }), new Map()).undetermined).not.toBeNull();
    expect(inspectInlineColorSpaceForRgb(csOp('DeviceN', { kind: 'array', items: [{ kind: 'name', value: 'Cyan' }] }, { kind: 'name', value: 'DeviceCMYK' }, fnOp, { kind: 'number', value: 1 }), new Map()).undetermined).toContain('/Attributes');
    expect(inspectInlineColorSpaceForRgb(csOp('DeviceN', { kind: 'array', items: [{ kind: 'name', value: 'Cyan' }] }, { kind: 'name', value: 'DeviceCMYK' }, fnOp, { kind: 'dict', entries: new Map([['Colorants', { kind: 'name', value: 'bad' }]]) }), new Map()).undetermined).toContain('/Colorants');
    expect(inspectInlineColorSpaceForRgb(csOp('Indexed'), new Map()).undetermined).not.toBeNull();

    // §6.6 name encoding checks on inline Separation/DeviceN emit R-FONT-NAME
    const badSepName = evaluateInlineImage(
      new Map([['CS', csOp('Separation', { kind: 'name', value: 'Bad', raw: '#00' }, { kind: 'name', value: 'DeviceCMYK' }, fnOp)]]),
      { location: 'i', colorSpaces: new Map(), spotColorPolicy: 'preserve', spotRegistry: createSpotColorRegistry() },
    );
    expect(badSepName.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    const badDevNName = evaluateInlineImage(
      new Map([['CS', csOp('DeviceN', { kind: 'array', items: [{ kind: 'name', value: 'Bad', raw: '#00' }] }, { kind: 'name', value: 'DeviceCMYK' }, fnOp)]]),
      { location: 'i', colorSpaces: new Map(), spotColorPolicy: 'preserve', spotRegistry: createSpotColorRegistry() },
    );
    expect(badDevNName.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
  });

  it('checkTextGlyphBytes: MacRoman(0xF0)·StandardEncoding 갭·CIDFontType0·CIDToGIDMap 범위를 검사한다', () => {
    const macRoman = { ...font({ encodingKind: 'simple' }), simpleEncoding: 'MacRomanEncoding' };
    expect(checkTextGlyphBytes(macRoman, Buffer.from([0x80]), 'p')).toEqual([]);
    expect(checkTextGlyphBytes(macRoman, Buffer.from([0xf0]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(macRoman, Buffer.from([0x01]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    const standard = { ...font({ encodingKind: 'simple' }), simpleEncoding: 'StandardEncoding' };
    expect(checkTextGlyphBytes(standard, Buffer.from([0xa1]), 'p')).toEqual([]);
    expect(checkTextGlyphBytes(standard, Buffer.from([0x81]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(standard, Buffer.from([0xb0]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(standard, Buffer.from([0xf0]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes({ ...font({ encodingKind: 'simple' }), simpleEncoding: 'unsupported' }, Buffer.from([65]), 'p').some((v) => v.ruleId === 'R-FONT-MAPPING')).toBe(true);
    expect(checkTextGlyphBytes(font({ cidFontType0: true }), Buffer.from([0, 0]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(font({ cidFontType0: true, cidFontType0ValidCids: new Set([1, 2]) }), Buffer.from([0, 1]), 'p')).toEqual([]);
    expect(checkTextGlyphBytes(font({ cidFontType0: true, cidFontType0ValidCids: new Set([1, 2]) }), Buffer.from([0, 5]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
    expect(checkTextGlyphBytes(font({ cidFontType0: true, cidFontType0ParseFailed: true }), Buffer.from([0, 1]), 'p').some((v) => v.ruleId === 'R-FONT-PROGRAM')).toBe(true);
    expect(checkTextGlyphBytes(font({ cidToGid: new Uint8Array([0, 1]) }), Buffer.from([0, 5]), 'p').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);
  });

  it('콘텐츠 피연산자 및 인라인 이미지 사전 제한을 검사한다 (H6)', () => {
    const longName = 'N'.repeat(128);
    expect(evaluateContentOperations([op('gs', { kind: 'name', value: longName })], baseCtx()).some((v) => v.ruleId === 'R-STRUCT-LIMIT')).toBe(true);
    expect(evaluateContentOperations([
      op('Do', { kind: 'dict', entries: new Map([[longName, { kind: 'name', value: 'x' }]]) }),
    ], baseCtx()).some((v) => v.ruleId === 'R-STRUCT-LIMIT')).toBe(true);
    expect(evaluateContentOperations([
      op('TJ', { kind: 'array', items: [{ kind: 'name', value: longName }] }),
    ], baseCtx()).some((v) => v.ruleId === 'R-STRUCT-LIMIT')).toBe(true);
    const inlineWithLongKey: ContentOperation = {
      kind: 'inlineImage',
      dict: new Map([[longName, { kind: 'name', value: 'x' }], ['CS', { kind: 'name', value: 'G' }]]),
      data: Buffer.from([0]),
    };
    expect(evaluateContentOperations([inlineWithLongKey], baseCtx()).some((v) => v.ruleId === 'R-STRUCT-LIMIT')).toBe(true);
  });

  it('Name 인코딩(#00/#01 포함)·서브셋 태그(ABCDEF+ 포함)', () => {
    const ok = checkPdfNameRaw('A#20B', 'x');
    expect(ok.decoded).toBe('A B');
    expect(ok.violations).toEqual([]);
    expect(checkPdfNameRaw('#00', 'x').violations.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    expect(checkPdfNameRaw('#01', 'x').violations.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    expect(checkPdfNameRaw('#D5#5C', 'x').violations.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    expect(checkPdfNameRaw('bad\u0001', 'x').violations.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    expect(checkPdfNameRaw('A#G1', 'x').violations.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    expect(checkPdfNameRaw('A#', 'x').violations.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    // Unescaped PDF delimiters (PDF 1.6 §3.2.4) are rejected
    for (const delim of ['(', ')', '<', '>', '[', ']', '{', '}', '/', '%']) {
      expect(checkPdfNameRaw(`A${delim}B`, 'x').violations.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    }
    const tags = new Map<string, string>();
    expect(checkSubsetFontName('ABCDEF+MyFont', 'obj1', tags, 'x')).toEqual([]);
    expect(checkSubsetFontName('ABCDEF+', 'obj5', tags, 'x').some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    expect(checkSubsetFontName('abcDEF+MyFont', 'obj2', tags, 'x').some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    expect(checkSubsetFontName('ABCDEF+OtherFont', 'obj3', tags, 'x').some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    expect(checkSubsetFontName('SabmlM-1234', 'obj4', tags, 'x').some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
  });

  it('Do ImageMask / sh 오버프린트 및 Tr 텍스트 렌더 모드(0~7)', () => {
    const ctx = baseCtx({
      fonts: new Map([['F1', font()]]),
      colorSpaces: new Map([['ICC4', icc4]]),
      xObjects: new Map([
        ['Img', { kind: 'image', colorSpace: icc4 }],
        ['Mask', { kind: 'image', imageMask: true }],
      ]),
      shadings: new Map([['Sh1', icc4]]),
      extGStates: new Map([
        ['GS', { overprintFill: true, overprintStroke: true, overprintMode: 1 }],
        ['GS0', { overprintFill: true, overprintStroke: true, overprintMode: 0 }],
      ]),
    });
    const maskV = evaluateContentOperations([
      op('gs', { kind: 'name', value: 'GS' }),
      op('cs', { kind: 'name', value: 'ICC4' }),
      op('Do', { kind: 'name', value: 'Mask' }),
    ], ctx);
    expect(maskV.some((x) => x.ruleId === 'R-CS-ICC-OPM')).toBe(true);
    const shV = evaluateContentOperations([
      op('gs', { kind: 'name', value: 'GS' }),
      op('sh', { kind: 'name', value: 'Sh1' }),
    ], ctx);
    expect(shV.some((x) => x.ruleId === 'R-CS-ICC-OPM')).toBe(true);
    // Clean OPM=0 negative cases for ImageMask and sh
    expect(evaluateContentOperations([
      op('gs', { kind: 'name', value: 'GS0' }),
      op('cs', { kind: 'name', value: 'ICC4' }),
      op('Do', { kind: 'name', value: 'Mask' }),
      op('sh', { kind: 'name', value: 'Sh1' }),
    ], ctx)).toEqual([]);
    // Tr mode 3 paints neither fill nor stroke
    expect(evaluateContentOperations([
      op('BT'),
      op('Tf', { kind: 'name', value: 'F1' }, { kind: 'number', value: 12 }),
      op('gs', { kind: 'name', value: 'GS' }),
      op('cs', { kind: 'name', value: 'ICC4' }),
      op('CS', { kind: 'name', value: 'ICC4' }),
      op('Tr', { kind: 'number', value: 3 }),
      op('Tj', { kind: 'string', bytes: Buffer.from([0, 1]) }),
      op('ET'),
    ], ctx)).toEqual([]);
    // Tr mode 1 paints stroke only
    expect(evaluateContentOperations([
      op('BT'),
      op('Tf', { kind: 'name', value: 'F1' }, { kind: 'number', value: 12 }),
      op('gs', { kind: 'name', value: 'GS' }),
      op('CS', { kind: 'name', value: 'ICC4' }),
      op('Tr', { kind: 'number', value: 1 }),
      op('Tj', { kind: 'string', bytes: Buffer.from([0, 1]) }),
      op('ET'),
    ], ctx).map((v) => v.ruleId)).toEqual(['R-CS-ICC-OPM']);
    // Tr mode 2 paints both fill and stroke (2 violations)
    expect(evaluateContentOperations([
      op('BT'),
      op('Tf', { kind: 'name', value: 'F1' }, { kind: 'number', value: 12 }),
      op('gs', { kind: 'name', value: 'GS' }),
      op('cs', { kind: 'name', value: 'ICC4' }),
      op('CS', { kind: 'name', value: 'ICC4' }),
      op('Tr', { kind: 'number', value: 2 }),
      op('Tj', { kind: 'string', bytes: Buffer.from([0, 1]) }),
      op('ET'),
    ], ctx).map((v) => v.ruleId)).toEqual(['R-CS-ICC-OPM', 'R-CS-ICC-OPM']);
    // Tr modes 4-7: 4 (fill+clip), 5 (stroke+clip), 6 (fill+stroke+clip), 7 (clip only)
    for (const [mode, expectedCount] of [[4, 1], [5, 1], [6, 2], [7, 0]] as const) {
      const modeV = evaluateContentOperations([
        op('BT'),
        op('Tf', { kind: 'name', value: 'F1' }, { kind: 'number', value: 12 }),
        op('gs', { kind: 'name', value: 'GS' }),
        op('cs', { kind: 'name', value: 'ICC4' }),
        op('CS', { kind: 'name', value: 'ICC4' }),
        op('Tr', { kind: 'number', value: mode }),
        op('Tj', { kind: 'string', bytes: Buffer.from([0, 1]) }),
        op('ET'),
      ], ctx);
      expect(modeV.map((v) => v.ruleId)).toEqual(Array(expectedCount).fill('R-CS-ICC-OPM'));
    }

    // PDF Reference 1.6 Table 4.24: SC/sc are permitted for ICCBased colour spaces
    const icc1Ctx = baseCtx({
      colorSpaces: new Map([
        ['ICC1', { kind: 'icc', channels: 1, profileId: 'gray-id', colorSpace: 'GRAY' }],
      ]),
    });
    expect(evaluateContentOperations([
      op('cs', { kind: 'name', value: 'ICC1' }),
      op('sc', { kind: 'number', value: 0.5 }),
      op('CS', { kind: 'name', value: 'ICC1' }),
      op('SC', { kind: 'number', value: 0.2 }),
      op('S'),
    ], icc1Ctx)).toEqual([]);
  });

  it('인라인 이미지: 배열 색공간·preserve DeviceN·DefaultGray/CMYK·Intent를 검사한다', () => {
    const csOp = (first: string, ...rest: ContentOperand[]): ContentOperand => ({
      kind: 'array',
      items: [{ kind: 'name', value: first }, ...rest],
    });
    const run = (
      cs: ContentOperand,
      spotColorPolicy: 'convert-to-process' | 'preserve' = 'convert-to-process',
      spotRegistry = spotColorPolicy === 'preserve' ? createSpotColorRegistry() : undefined,
    ): RuleViolation[] =>
      evaluateInlineImage(new Map([['CS', cs]]), {
        location: 'i',
        colorSpaces: new Map(),
        spotColorPolicy,
        ...(spotRegistry !== undefined && { spotRegistry }),
      });
    const validWhitePoint: ContentOperand = {
      kind: 'dict',
      entries: new Map([
        ['WhitePoint', { kind: 'array', items: [{ kind: 'number', value: 0.95 }, { kind: 'number', value: 1 }, { kind: 'number', value: 1.09 }] }],
      ]),
    };
    expect(run(csOp('CalRGB', validWhitePoint))).toEqual([]);
    expect(run(csOp('CalRGB')).some((x) => x.ruleId === 'R-CS-UNKNOWN')).toBe(true);
    expect(run(csOp('Indexed', { kind: 'name', value: 'RGB' })).some((x) => x.ruleId === 'R-INLINE-IMAGE')).toBe(true);
    // Pattern colour spaces are prohibited in inline images (PDF 1.6 §4.8.6)
    expect(run({ kind: 'name', value: 'Pattern' }).some((x) => x.ruleId === 'R-INLINE-IMAGE')).toBe(true);
    expect(run(csOp('Pattern', { kind: 'name', value: 'DeviceCMYK' })).some((x) => x.ruleId === 'R-INLINE-IMAGE')).toBe(true);
    expect(run(csOp('Pattern', { kind: 'name', value: 'RGB' })).some((x) => x.ruleId === 'R-INLINE-IMAGE')).toBe(true);
    expect(inspectInlineColorSpaceForRgb({ kind: 'name', value: 'Pattern' }, new Map()).undetermined).toContain('Pattern');
    expect(inspectInlineColorSpaceForRgb(csOp('Pattern', { kind: 'name', value: 'DeviceCMYK' }), new Map()).undetermined).toContain('Pattern');
    // Inline abbreviations (RGB/G/CMYK) are NOT allowed nested inside Separation/DeviceN alternates
    expect(inspectInlineColorSpaceForRgb(
      csOp('Separation', { kind: 'name', value: 'S' }, { kind: 'name', value: 'RGB' }, { kind: 'dict', entries: new Map() }),
      new Map(),
    ).undetermined).toContain('unresolved');
    expect(inspectInlineColorSpaceForRgb(
      csOp('Separation', { kind: 'name', value: 'S' }, { kind: 'name', value: 'CMYK' }, { kind: 'dict', entries: new Map() }),
      new Map(),
    ).undetermined).toContain('unresolved');
    expect(run({ kind: 'name', value: 'DefaultGray' }).some((x) => x.ruleId === 'R-CS-DEVICE')).toBe(true);
    expect(run({ kind: 'name', value: 'DefaultCMYK' }).some((x) => x.ruleId === 'R-CS-DEVICE')).toBe(true);
    expect(run(csOp('Separation', { kind: 'name', value: 'S' }, { kind: 'name', value: 'DeviceCMYK' })).some((x) => x.ruleId === 'R-CS-SPOT')).toBe(true);
    expect(run(csOp('CalGray', validWhitePoint))).toEqual([]);
    expect(run(csOp('Lab', validWhitePoint))).toEqual([]);
    expect(run(csOp('CalGray')).some((x) => x.ruleId === 'R-CS-UNKNOWN')).toBe(true);
    expect(run(csOp('Lab')).some((x) => x.ruleId === 'R-CS-UNKNOWN')).toBe(true);
    // Valid inline DeviceN in preserve mode with a real spotRegistry
    const validDeviceN = csOp(
      'DeviceN',
      { kind: 'array', items: [{ kind: 'name', value: 'Cyan' }] },
      { kind: 'name', value: 'DeviceCMYK' },
      { kind: 'dict', entries: new Map([['FunctionType', { kind: 'number', value: 2 }]]) },
    );
    expect(run(validDeviceN, 'preserve', createSpotColorRegistry())).toEqual([]);
    // Missing spotRegistry in preserve mode still runs stateless DeviceN checks AND flags R-CS-SPOT-CONSISTENCY
    const noRegValid = evaluateInlineImage(new Map([['CS', validDeviceN]]), {
      location: 'i',
      colorSpaces: new Map(),
      spotColorPolicy: 'preserve',
    });
    expect(noRegValid.some((x) => x.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);
    const noRegBadDeviceN = evaluateInlineImage(new Map([['CS', csOp(
      'DeviceN',
      { kind: 'array', items: [{ kind: 'name', value: 'All' }] },
      { kind: 'name', value: 'DeviceCMYK' },
      { kind: 'dict', entries: new Map([['FunctionType', { kind: 'number', value: 2 }]]) },
    )]]), {
      location: 'i',
      colorSpaces: new Map(),
      spotColorPolicy: 'preserve',
    });
    expect(noRegBadDeviceN.some((x) => x.ruleId === 'R-CS-DEVICEN')).toBe(true);
    expect(noRegBadDeviceN.some((x) => x.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);
    // Invalid inline DeviceN (missing tintTransform)
    const missingTint = csOp(
      'DeviceN',
      { kind: 'array', items: [{ kind: 'name', value: 'Cyan' }] },
      { kind: 'name', value: 'DeviceCMYK' },
    );
    expect(run(missingTint, 'preserve').some((x) => x.ruleId === 'R-CS-DEVICEN')).toBe(true);
    expect(run({ kind: 'name', value: 'NoSuchCS' }).some((x) => x.ruleId === 'R-CS-UNKNOWN')).toBe(true);
  });

  it('인라인 이미지: F/Filter 배열·Intent·등록된 색공간 이름을 검사한다', () => {
    const filterArray: ContentOperand = { kind: 'array', items: [{ kind: 'name', value: 'LZW' }, { kind: 'name', value: 'FlateDecode' }] };
    const v = evaluateInlineImage(new Map([['Filter', filterArray]]), { location: 'i', colorSpaces: new Map() });
    expect(v.some((x) => x.ruleId === 'R-INLINE-IMAGE')).toBe(true);
    const jpx = evaluateInlineImage(new Map([['F', { kind: 'name', value: 'JPXDecode' }]]), { location: 'i', colorSpaces: new Map() });
    expect(jpx.some((x) => x.ruleId === 'R-FILTER')).toBe(true);
    const intentBad = evaluateInlineImage(new Map([['Intent', { kind: 'name', value: 'Bogus' }]]), { location: 'i', colorSpaces: new Map() });
    expect(intentBad.some((x) => x.ruleId === 'R-IMAGE-INTENT')).toBe(true);
    const intentOk = evaluateInlineImage(
      new Map([['Intent', { kind: 'name', value: 'Perceptual' }], ['CS', { kind: 'name', value: 'G' }]]),
      { location: 'i', colorSpaces: new Map() },
    );
    expect(intentOk).toEqual([]);
    const ctx = { location: 'i', colorSpaces: new Map([['ICC4', icc4]]), outputIntentProfileId: 'ABCD' };
    const named = evaluateInlineImage(new Map([['CS', { kind: 'name', value: 'ICC4' }]]), ctx);
    expect(named.some((x) => x.ruleId === 'R-CS-ICC-IDENT')).toBe(true);
    // Long-form /ColorSpace key
    const longCs = evaluateInlineImage(new Map([['ColorSpace', { kind: 'name', value: 'ICC4' }]]), ctx);
    expect(longCs.some((x) => x.ruleId === 'R-CS-ICC-IDENT')).toBe(true);
  });

  it('H2: 오버프린트(op=true, OPM=1) 인라인 이미지 /CS /ICC4 및 /IM true(fillCS=ICC4)는 R-CS-ICC-OPM을 보고한다', () => {
    const gs: ResolvedExtGState = { overprintFill: true, overprintMode: 1 };
    const ctx = {
      location: 'p',
      fonts: new Map<string, ResolvedFont>(),
      colorSpaces: new Map([['ICC4', icc4]]),
      extGStates: new Map([['GS1', gs]]),
      xObjects: new Map(),
      shadings: new Map(),
    };
    const iccInline: ContentOperation = {
      kind: 'inlineImage',
      dict: new Map<string, ContentOperand>([
        ['W', { kind: 'number', value: 1 }],
        ['H', { kind: 'number', value: 1 }],
        ['BPC', { kind: 'number', value: 8 }],
        ['CS', { kind: 'name', value: 'ICC4' }],
      ]),
      data: Buffer.from([0, 0, 0, 0]),
    };
    const v1 = evaluateContentOperations([op('gs', { kind: 'name', value: 'GS1' }), iccInline], ctx);
    expect(v1.some((x) => x.ruleId === 'R-CS-ICC-OPM')).toBe(true);

    const imInline: ContentOperation = {
      kind: 'inlineImage',
      dict: new Map<string, ContentOperand>([
        ['W', { kind: 'number', value: 1 }],
        ['H', { kind: 'number', value: 1 }],
        ['BPC', { kind: 'number', value: 1 }],
        ['IM', { kind: 'boolean', value: true }],
      ]),
      data: Buffer.from([0xff]),
    };
    const v2 = evaluateContentOperations([
      op('gs', { kind: 'name', value: 'GS1' }),
      op('cs', { kind: 'name', value: 'ICC4' }),
      imInline,
    ], ctx);
    expect(v2.some((x) => x.ruleId === 'R-CS-ICC-OPM')).toBe(true);
  });

  it('L7/m6/추가: mixed BM, 필수 HalftoneType, Type3 MacRoman(0xF0), checkPdfNameRaw >255 코드유닛을 검증한다', () => {
    expect(evaluateExtGState(dict({ BM: arr([name('Multiply'), name('Bogus')]) }), 'a').some((v) => v.ruleId === 'R-BLEND')).toBe(true);
    expect(evaluateExtGState(dict({ HT: dict({}) }), 'a').some((v) => v.ruleId === 'R-HALFTONE')).toBe(true);
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(5), Cyan: dict({}) }) }), 'a').some((v) => v.ruleId === 'R-HALFTONE')).toBe(true);
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(1), SpotFunction: dict({ FunctionType: num(2) }) }) }), 'a')).toEqual([]);

    const t3MacRoman = font({
      subtype: 'Type3',
      encodingKind: 'simple',
      simpleEncoding: 'MacRomanEncoding',
      charProcNames: new Set(['A']),
    });
    expect(checkTextGlyphBytes(t3MacRoman, Buffer.from([0xf0]), 't3').some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);

    const nonLatin1 = checkPdfNameRaw('A\u0141B', 'x');
    expect(nonLatin1.violations.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
    expect(nonLatin1.decoded).toBe('AB');
  });

  it('Track 1 회귀: 누락 /CS, 중첩 Indexed/Pattern/특수 alternate, 중첩 HalftoneType 5, /SMask /Bogus, null 금지키, 비정수 Flags, 연산자 균형, OTTO/format0', () => {
    // Missing /CS on non-ImageMask inline image emits R-CS-UNKNOWN; /IM true passes.
    expect(evaluateInlineImage(new Map(), { location: 'im0', colorSpaces: new Map() }).some((v) => v.ruleId === 'R-CS-UNKNOWN')).toBe(true);
    expect(evaluateInlineImage(new Map([['IM', { kind: 'boolean', value: true }]]), { location: 'im1', colorSpaces: new Map() })).toEqual([]);

    const csOp = (first: string, ...rest: ContentOperand[]): ContentOperand => ({
      kind: 'array',
      items: [{ kind: 'name', value: first }, ...rest],
    });
    const fnOp: ContentOperand = { kind: 'dict', entries: new Map([['FunctionType', { kind: 'number', value: 2 }]]) };

    // Prohibited nested Indexed/Pattern and Separation/DeviceN special alternates
    const nestedIdx = csOp('Indexed', csOp('Indexed', { kind: 'name', value: 'G' }, { kind: 'number', value: 0 }, { kind: 'string', bytes: Buffer.from([0]) }), { kind: 'number', value: 0 }, { kind: 'string', bytes: Buffer.from([0]) });
    expect(inspectInlineColorSpaceForRgb(nestedIdx, new Map()).undetermined).toContain('must not be Indexed');
    expect(evaluateInlineImage(new Map([['CS', nestedIdx]]), { location: 'idx', colorSpaces: new Map() }).some((v) => v.ruleId === 'R-CS-UNKNOWN')).toBe(true);
    const idxPat = csOp('Indexed', { kind: 'name', value: 'Pattern' }, { kind: 'number', value: 0 }, { kind: 'string', bytes: Buffer.from([0]) });
    expect(inspectInlineColorSpaceForRgb(idxPat, new Map()).undetermined).toContain('must not be Pattern');
    const sepIdx = csOp('Separation', { kind: 'name', value: 'S' }, csOp('Indexed', { kind: 'name', value: 'DeviceCMYK' }), fnOp);
    expect(inspectInlineColorSpaceForRgb(sepIdx, new Map()).undetermined).toContain('special colour space');
    expect(evaluateInlineImage(new Map([['CS', sepIdx]]), { location: 'sep-idx', colorSpaces: new Map(), spotColorPolicy: 'preserve', spotRegistry: createSpotColorRegistry() }).some((v) => v.ruleId === 'R-CS-SPOT')).toBe(true);
    const dnPat = csOp('DeviceN', { kind: 'array', items: [{ kind: 'name', value: 'Cyan' }] }, { kind: 'name', value: 'Pattern' }, fnOp);
    expect(inspectInlineColorSpaceForRgb(dnPat, new Map()).undetermined).toContain('special colour space');
    expect(evaluateInlineImage(new Map([['CS', dnPat]]), { location: 'dn-pat', colorSpaces: new Map(), spotColorPolicy: 'preserve', spotRegistry: createSpotColorRegistry() }).some((v) => v.ruleId === 'R-CS-DEVICEN')).toBe(true);

    // Invalid Indexed hival/lookup
    expect(evaluateInlineImage(new Map([['CS', csOp('Indexed', { kind: 'name', value: 'G' }, { kind: 'number', value: 300 }, { kind: 'string', bytes: Buffer.from([0]) })]]), { location: 'hi', colorSpaces: new Map() }).some((v) => v.ruleId === 'R-CS-UNKNOWN')).toBe(true);
    expect(evaluateInlineImage(new Map([['CS', csOp('Indexed', { kind: 'name', value: 'G' }, { kind: 'number', value: 0 }, { kind: 'number', value: 1 })]]), { location: 'lk', colorSpaces: new Map() }).some((v) => v.ruleId === 'R-CS-UNKNOWN')).toBe(true);

    // Deeply nested inline CS bounded by MAX_CS_DEPTH
    let deepCs: ContentOperand = { kind: 'name', value: 'G' };
    for (let i = 0; i < 18; i++) deepCs = csOp('Separation', { kind: 'name', value: 'S' }, deepCs, fnOp);
    expect(inspectInlineColorSpaceForRgb(deepCs, new Map()).undetermined).not.toBeNull();

    // Nested HalftoneType 5 rejected (only HalftoneType 1 allowed inside Type 5)
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(5), Cyan: dict({ HalftoneType: num(5) }) }) }), 'ht').some((v) => v.ruleId === 'R-HALFTONE')).toBe(true);
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(5), Cyan: dict({ HalftoneType: num(1) }) }) }), 'ht')).toEqual([]);

    // ExtGState /SMask name must be /None; explicit null banned keys treated as absent unless danglingRef
    expect(evaluateExtGState(dict({ SMask: name('None') }), 'sm')).toEqual([]);
    expect(evaluateExtGState(dict({ SMask: name('Bogus') }), 'sm').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ TR: { kind: 'null' }, HTP: { kind: 'null' } }), 'n')).toEqual([]);
    expect(evaluateExtGState(dict({ TR: { kind: 'null', danglingRef: true } }), 'dn').some((v) => v.ruleId === 'R-EXTGSTATE')).toBe(true);
    expect(evaluateExtGState(dict({ HT: dict({ HalftoneType: num(1), HalftoneName: { kind: 'null' } }) }), 'hn')).toEqual([]);

    // Non-integer Flags in evaluateTrueTypeEncoding
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({ Encoding: name('WinAnsiEncoding') }), flags: 32.5, cmapEncodingCount: undefined, location: 'f',
    }).some((v) => v.ruleId === 'R-FONT-ENCODING')).toBe(true);
    expect(evaluateTrueTypeEncoding({
      subtype: 'TrueType', fontDict: dict({ Encoding: name('WinAnsiEncoding') }), flags: undefined, cmapEncodingCount: undefined, location: 'f',
    }).some((v) => v.ruleId === 'R-FONT-ENCODING')).toBe(true);

    // Operator balance & d0/d1 & unknown pattern
    expect(evaluateContentOperations([op('d0')], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('d1')], baseCtx({ inType3CharProc: true }))).toEqual([]);
    expect(evaluateContentOperations([op('q')], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('BT'), op('BT'), op('ET'), op('ET')], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('ET')], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('BT')], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('BMC')], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('BX')], baseCtx()).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([
      op('cs', { kind: 'name', value: 'Pattern' }),
      op('scn', { kind: 'name', value: 'MissingPat' }),
    ], baseCtx({ patterns: new Set(['P1']) })).some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);

    // SFNT 'OTTO' accepted & format 0 < 262 rejected
    const ottoBuf = buildTtfBuffer({ sfntVersion: 0x4f54544f, cmapRecords: [{ platformId: 3, encodingId: 0 }], numGlyphs: 4 });
    expect(readTtfCmapEncodings(ottoBuf)).toEqual([{ platformId: 3, encodingId: 0 }]);
    expect(readTtfMaxpNumGlyphs(ottoBuf)).toBe(4);
    const shortFmt0 = buildTtfBuffer({ cmapRecords: [{ platformId: 3, encodingId: 0, declaredLength: 6 }] });
    expect(readTtfCmapEncodings(shortFmt0)).toBeUndefined();
  });

  it('validateEmbeddedFontProgramHeader: Type1 PFB/PFA, TrueType, CFF, OpenType 바이너리 헤더를 검증한다', () => {
    expect(validateEmbeddedFontProgramHeader('FontFile', buildMinimalPfb())).toBeUndefined();
    expect(validateEmbeddedFontProgramHeader('FontFile', buildMinimalPfa())).toBeUndefined();
    expect(validateEmbeddedFontProgramHeader('FontFile', Buffer.from('%!FontType1-1.0: Demo\ncurrentfile eexec\ncleartomark\n', 'latin1'))).toBeUndefined();
    expect(validateEmbeddedFontProgramHeader('FontFile', Buffer.from('%!FontType1-1.0: Demo\neexec\n', 'latin1'))).toContain('truncated');
    expect(validateEmbeddedFontProgramHeader('FontFile', Buffer.from('%!PS-AdobeFont-1.0: Trunc\n', 'latin1'))).toContain('truncated');
    expect(validateEmbeddedFontProgramHeader('FontFile', Buffer.from('garbage'))).toContain('PFB');
    expect(validateEmbeddedFontProgramHeader('FontFile', Buffer.from([0x80, 0x01, 0x00]))).toContain('truncated');
    expect(validateEmbeddedFontProgramHeader('FontFile', Buffer.from([0x80, 0x03, 0x01, 0x00, 0x00, 0x00, 0x00]))).toContain('segment type');
    expect(validateEmbeddedFontProgramHeader('FontFile', Buffer.from([0x80, 0x01, 0x20, 0x00, 0x00, 0x00, 0x00]))).toContain('exceeds');
    const noEofPayload = Buffer.from('%!PS-AdobeFont-1.0: NoEof\ncleartomark\n', 'latin1');
    const noEofHdr = Buffer.from([0x80, 0x01, 0, 0, 0, 0]);
    noEofHdr.writeUInt32LE(noEofPayload.byteLength, 2);
    expect(validateEmbeddedFontProgramHeader('FontFile', Buffer.concat([noEofHdr, noEofPayload]))).toContain('EOF');
    expect(validateEmbeddedFontProgramHeader('FontFile', Buffer.alloc(0))).toContain('empty');

    expect(validateEmbeddedFontProgramHeader('FontFile2', buildMinimalTtf({ numGlyphs: 4 }))).toBeUndefined();
    expect(validateEmbeddedFontProgramHeader('FontFile2', Buffer.from([0x00]))).toContain('truncated');
    expect(validateEmbeddedFontProgramHeader('FontFile2', buildMinimalTtf({}))).toContain('empty');

    expect(validateEmbeddedFontProgramHeader('FontFile3', buildMinimalCff(), 'CIDFontType0C')).toBeUndefined();
    expect(validateEmbeddedFontProgramHeader('FontFile3', buildMinimalCff(), 'Type1C')).toBeUndefined();
    expect(validateEmbeddedFontProgramHeader('FontFile3', Buffer.from([1, 0, 4]), 'Type1C')).toContain('truncated');
    expect(validateEmbeddedFontProgramHeader('FontFile3', Buffer.from([2, 0, 4, 1, 0, 0]), 'Type1C')).toContain('major version');
    expect(validateEmbeddedFontProgramHeader('FontFile3', Buffer.from([1, 0, 3, 1, 0, 0]), 'Type1C')).toContain('hdrSize');
    expect(validateEmbeddedFontProgramHeader('FontFile3', Buffer.from([1, 0, 4, 5, 0, 0]), 'Type1C')).toContain('offSize');
    expect(validateEmbeddedFontProgramHeader('FontFile3', Buffer.from([1, 0, 4, 1, 0]), 'Type1C')).toContain('Name INDEX');
    expect(validateEmbeddedFontProgramHeader('FontFile3', Buffer.from([1, 0, 4, 1, 0, 0]), 'Type1C')).toContain('at least 1');

    expect(validateEmbeddedFontProgramHeader('FontFile3', buildMinimalTtf({ numGlyphs: 4 }), 'OpenType')).toBeUndefined();
    expect(validateEmbeddedFontProgramHeader('FontFile3', buildMinimalTtf({}), 'OpenType')).toContain('empty');
    expect(validateEmbeddedFontProgramHeader('FontFile3', buildMinimalTtf({ numGlyphs: 4, tableLengthOverflow: true }), 'OpenType')).toContain('exceeds stream size');
    expect(validateEmbeddedFontProgramHeader('FontFile3', Buffer.from('bad'), 'OpenType')).toContain('truncated');
    expect(validateEmbeddedFontProgramHeader('FontFile3', Buffer.alloc(12, 0xff), 'OpenType')).toContain('SFNT version');
    const badDir = Buffer.alloc(12, 0);
    badDir.writeUInt32BE(0x00010000, 0);
    badDir.writeUInt16BE(5, 4);
    expect(validateEmbeddedFontProgramHeader('FontFile3', badDir, 'OpenType')).toContain('table directory');

    // M-2: PFA uses lastIndexOf('cleartomark') so a cleartomark before eexec still passes if a real one follows
    expect(
      validateEmbeddedFontProgramHeader(
        'FontFile',
        Buffer.from('%!FontType1-1.0: Demo\n% cleartomark\ncurrentfile eexec\nabcd\ncleartomark\n', 'latin1'),
      ),
    ).toBeUndefined();
    expect(
      validateEmbeddedFontProgramHeader(
        'FontFile',
        Buffer.from('%!FontType1-1.0: Demo\n% cleartomark\ncurrentfile eexec\nabcd\n', 'latin1'),
      ),
    ).toContain('truncated');

    // M-3: unknown or omitted FontFile3 /Subtype returns a descriptive error
    expect(validateEmbeddedFontProgramHeader('FontFile3', buildMinimalCff())).toContain('unsupported or missing');
    expect(validateEmbeddedFontProgramHeader('FontFile3', buildMinimalCff(), 'UnknownSubtype')).toContain('UnknownSubtype');

    // M-4: OTTO (OpenType CFF) is rejected for TrueType / CIDFontType2 font subtypes
    const ottoBuf = Buffer.from(buildMinimalTtf({ numGlyphs: 4 }));
    ottoBuf.writeUInt32BE(0x4f54544f, 0);
    expect(validateEmbeddedFontProgramHeader('FontFile3', ottoBuf, 'OpenType', 'TrueType')).toContain('OTTO');
    expect(validateEmbeddedFontProgramHeader('FontFile3', ottoBuf, 'OpenType', 'CIDFontType2')).toContain('OTTO');
    expect(validateEmbeddedFontProgramHeader('FontFile3', ottoBuf, 'OpenType', 'CIDFontType0')).toBeUndefined();
  });

  it('H-1: validateIndexedColorSpace rejects prohibited base, invalid hival, and missing/invalid lookup', () => {
    const validLookup = { kind: 'string' as const, bytes: Buffer.from([0, 0, 0, 0]) };
    const streamLookup = stream({});
    expect(validateIndexedColorSpace([name('Indexed'), name('DeviceCMYK'), num(1), validLookup], { allowStreamLookup: true })).toBeUndefined();
    expect(validateIndexedColorSpace([name('Indexed'), name('DeviceCMYK'), num(1), streamLookup], { allowStreamLookup: true })).toBeUndefined();
    expect(validateIndexedColorSpace([name('Indexed'), name('DeviceCMYK'), num(1), streamLookup], { allowStreamLookup: false })).toContain('string lookup table');
    expect(validateIndexedColorSpace([name('Indexed'), name('Pattern'), num(1), validLookup], { allowStreamLookup: true })).toContain('Pattern');
    expect(validateIndexedColorSpace([name('Indexed'), { kind: 'array', items: [name('Indexed'), name('DeviceGray')] }, num(1), validLookup], { allowStreamLookup: true })).toContain('Indexed');
    expect(validateIndexedColorSpace([name('Indexed'), name('DeviceCMYK'), num(256), validLookup], { allowStreamLookup: true })).toContain('hival');
    expect(validateIndexedColorSpace([name('Indexed'), name('DeviceCMYK'), num(1.5), validLookup], { allowStreamLookup: true })).toContain('hival');
    expect(validateIndexedColorSpace([name('Indexed'), name('DeviceCMYK'), num(1)], { allowStreamLookup: true })).toContain('lookup table');
  });

  it('H-2: DeviceN /Attributes /Process /ColorSpace accepts a named alias to DeviceCMYK', () => {
    const registry = createSpotColorRegistry();
    const deviceN: ResolvedColorSpace = {
      kind: 'devicen',
      names: ['Cyan', 'Magenta', 'Yellow', 'Black', 'Pantone 185 C'],
      alternate: { kind: 'device', name: 'DeviceCMYK' },
      alternateNode: name('DeviceCMYK'),
      tintTransform: {
        kind: 'stream',
        entries: new Map(Object.entries({
          FunctionType: num(4),
          Domain: { kind: 'array', items: [num(0), num(1), num(0), num(1), num(0), num(1), num(0), num(1), num(0), num(1)] },
          Range: { kind: 'array', items: [num(0), num(1), num(0), num(1), num(0), num(1), num(0), num(1)] },
        })),
        decodedBytes: Buffer.from('{}'),
      },
      attributes: dict({
        Subtype: name('NChannel'),
        Colorants: dict({
          'Pantone 185 C': {
            kind: 'array',
            items: [
              name('Separation'),
              name('Pantone 185 C'),
              name('DeviceCMYK'),
              {
                kind: 'stream',
                entries: new Map(Object.entries({ FunctionType: num(2), Domain: { kind: 'array', items: [num(0), num(1)] }, N: num(1) })),
                decodedBytes: Buffer.alloc(0),
              },
            ],
          },
        }),
        Process: dict({
          ColorSpace: name('MyCMYK'),
          Components: { kind: 'array', items: [name('Cyan'), name('Magenta'), name('Yellow'), name('Black')] },
        }),
      }),
    };
    const violations = evaluateFinalColorSpace(deviceN, {
      location: 'test',
      spotColorPolicy: 'preserve',
      spotRegistry: registry,
      colorSpaces: new Map<string, ResolvedColorSpace>([['MyCMYK', { kind: 'device', name: 'DeviceCMYK' }]]),
    });
    expect(violations.filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
  });

  it('L-3: evaluateContentOperations validates scn/SCN operand counts for non-Pattern colour spaces', () => {
    const colorSpaces = new Map<string, ResolvedColorSpace>([
      ['CSGray', { kind: 'device', name: 'DeviceGray' }],
      ['CSCMYK', { kind: 'device', name: 'DeviceCMYK' }],
      ['CSIdx', { kind: 'indexed', base: { kind: 'device', name: 'DeviceCMYK' } }],
      [
        'CSSpot',
        {
          kind: 'separation',
          name: 'Spot1',
          alternate: { kind: 'device', name: 'DeviceCMYK' },
          alternateNode: name('DeviceCMYK'),
          tintTransform: stream({}),
        },
      ],
      ['CSDevN', { kind: 'devicen', names: ['A', 'B'], alternate: { kind: 'device', name: 'DeviceCMYK' }, alternateNode: name('DeviceCMYK'), tintTransform: stream({}) }],
    ]);
    const makeCtx = (): ContentRuleContext => ({
      location: 'page:1',
      fonts: new Map(),
      colorSpaces,
      extGStates: new Map(),
      xObjects: new Map(),
      shadings: new Map(),
    });
    const op = (opName: string, ...operands: ContentOperand[]): ContentOperation => ({
      kind: 'operator',
      name: opName,
      operands,
    });
    const n = (value: number): ContentOperand => ({ kind: 'number', value });
    const nm = (value: string): ContentOperand => ({ kind: 'name', value });

    // Valid counts produce no R-OPERATOR violations
    expect(
      evaluateContentOperations(
        [
          op('cs', nm('CSGray')), op('scn', n(0.5)),
          op('cs', nm('CSCMYK')), op('scn', n(0), n(0), n(0), n(1)),
          op('cs', nm('CSIdx')), op('scn', n(0)),
          op('cs', nm('CSSpot')), op('scn', n(0.5)),
          op('CS', nm('CSDevN')), op('SCN', n(0.2), n(0.8)),
        ],
        makeCtx(),
      ).filter((v) => v.ruleId === 'R-OPERATOR'),
    ).toEqual([]);

    // Mismatched counts produce R-OPERATOR violations
    expect(
      evaluateContentOperations(
        [
          op('cs', nm('CSCMYK')), op('scn', n(0.5)),
          op('CS', nm('CSDevN')), op('SCN', n(0.2)),
        ],
        makeCtx(),
      ).filter((v) => v.ruleId === 'R-OPERATOR'),
    ).toHaveLength(2);
  });

  it('PFA 헤더 검증은 eexec/cleartomark 토큰 경계를 요구한다', () => {
    const fakeTokens = Buffer.from('%!PS-AdobeFont-1.0 MyeexecFont\ncleartomark_fake\n', 'latin1');
    expect(validateEmbeddedFontProgramHeader('FontFile', fakeTokens)).toContain('truncated');
    const validTokens = Buffer.from('%!PS-AdobeFont-1.0 ValidFont\ncurrentfile eexec\n0000\ncleartomark\n', 'latin1');
    expect(validateEmbeddedFontProgramHeader('FontFile', validTokens)).toBeUndefined();
  });

  it('sc/SC, 비숫자 scn/SCN, Pattern scn/SCN 이름 누락, #7F 제어 이스케이프, 인라인 Separation/DeviceN 길이를 검증한다', () => {
    const nm = (value: string) => ({ kind: 'name' as const, value });
    const n = (value: number) => ({ kind: 'number' as const, value });
    const baseCtx = {
      location: 'p1',
      fonts: new Map(),
      colorSpaces: new Map<string, ResolvedColorSpace>([
        ['CSCMYK', { kind: 'device', name: 'DeviceCMYK' }],
        [
          'CSSep',
          {
            kind: 'separation',
            name: 'Spot1',
            alternate: { kind: 'device', name: 'DeviceCMYK' },
            alternateNode: { kind: 'name', value: 'DeviceCMYK' },
            tintTransform: { kind: 'dict', entries: new Map() },
          },
        ],
        ['CSPat', { kind: 'pattern', base: { kind: 'device', name: 'DeviceCMYK' } }],
      ]),
      extGStates: new Map(),
      xObjects: new Map(),
      shadings: new Map(),
      spotColorPolicy: 'preserve' as const,
      spotRegistry: createSpotColorRegistry(),
    };
    // g/G/k/K enforce operand count and finite numeric operands
    expect(
      evaluateContentOperations([op('g', n(0.1), n(0.2))], baseCtx)
        .some((v) => v.ruleId === 'R-OPERATOR' && v.message.includes('g expects 1')),
    ).toBe(true);
    expect(
      evaluateContentOperations([op('G', nm('bad'))], baseCtx)
        .some((v) => v.ruleId === 'R-OPERATOR' && v.message.includes('finite numbers')),
    ).toBe(true);
    expect(
      evaluateContentOperations([op('k', n(0.1), n(0.2))], baseCtx)
        .some((v) => v.ruleId === 'R-OPERATOR' && v.message.includes('k expects 4')),
    ).toBe(true);
    expect(
      evaluateContentOperations([op('K', n(0), n(0), n(0), nm('bad'))], baseCtx)
        .some((v) => v.ruleId === 'R-OPERATOR' && v.message.includes('finite numbers')),
    ).toBe(true);
    // sc/SC disallowed on Separation, and operand count + numeric type enforced on DeviceCMYK
    expect(
      evaluateContentOperations([op('cs', nm('CSSep')), op('sc', n(0.5))], baseCtx)
        .some((v) => v.ruleId === 'R-OPERATOR' && v.message.includes('not permitted')),
    ).toBe(true);
    expect(
      evaluateContentOperations([op('cs', nm('CSCMYK')), op('sc', n(0.1), n(0.2))], baseCtx)
        .some((v) => v.ruleId === 'R-OPERATOR' && v.message.includes('expects 4')),
    ).toBe(true);
    expect(
      evaluateContentOperations([op('cs', nm('CSCMYK')), op('sc', n(0), n(0), n(0), nm('bad'))], baseCtx)
        .some((v) => v.ruleId === 'R-OPERATOR' && v.message.includes('finite numbers')),
    ).toBe(true);
    // Non-numeric scn operand & Pattern scn without name operand
    expect(
      evaluateContentOperations([op('cs', nm('CSCMYK')), op('scn', n(0), n(0), n(0), nm('bad'))], baseCtx)
        .some((v) => v.ruleId === 'R-OPERATOR' && v.message.includes('finite numbers')),
    ).toBe(true);
    expect(
      evaluateContentOperations([op('cs', nm('CSPat')), op('scn', n(0), n(0), n(0), n(1))], baseCtx)
        .some((v) => v.ruleId === 'R-OPERATOR' && v.message.includes('pattern name')),
    ).toBe(true);
    // #7F DEL escape rejected
    expect(
      checkPdfNameRaw('Bad#7FName', 'p1').violations.some((v) => v.ruleId === 'R-FONT-NAME'),
    ).toBe(true);
    // Tf reports unknown font even when font size operand is invalid
    const tfViolations = evaluateContentOperations([op('Tf', nm('MissingFont'), nm('notANum'))], baseCtx);
    expect(tfViolations.some((v) => v.ruleId === 'R-OPERATOR' && v.message.includes('finite number'))).toBe(true);
    expect(tfViolations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('MissingFont'))).toBe(true);
  });
});

describe('rules — ViewerPreferences (ISO 15930-7 §6.21)', () => {
  it('accepts absent keys, /MediaBox, and /BleedBox when all pages have a BleedBox', () => {
    expect(evaluateViewerPreferences({}, false)).toEqual([]);
    expect(evaluateViewerPreferences({ PrintArea: 'MediaBox' }, false)).toEqual([]);
    expect(evaluateViewerPreferences({ PrintArea: 'BleedBox', ViewArea: 'MediaBox' }, true)).toEqual([]);
  });

  it('rejects /BleedBox when any page lacks a BleedBox', () => {
    const violations = evaluateViewerPreferences({ PrintArea: 'BleedBox' }, false);
    expect(violations.some((v) => v.ruleId === 'R-VIEWER-PREFS' && v.message.includes('not all pages define a BleedBox'))).toBe(true);
  });

  it('rejects /CropBox, /TrimBox, /ArtBox and other values for all four keys', () => {
    for (const [key, value] of [
      ['ViewArea', 'CropBox'],
      ['ViewClip', 'TrimBox'],
      ['PrintArea', 'ArtBox'],
      ['PrintClip', 'OtherBox'],
    ] as const) {
      const violations = evaluateViewerPreferences({ [key]: value }, true);
      expect(violations).toHaveLength(1);
      expect(violations[0]?.ruleId).toBe('R-VIEWER-PREFS');
      expect(violations[0]?.message).toContain(`/${key}`);
      expect(violations[0]?.message).toContain(`/${value}`);
    }
  });
});


describe('EX-F08: OutputIntent-driven DeviceN process colour space and RGB spot alternate', () => {
  const makeTintTransform = (rangeChannels = 4, inputChannels = 1): Extract<RuleNode, { kind: 'stream' }> => ({
    kind: 'stream',
    entries: new Map(Object.entries({
      FunctionType: num(2),
      Domain: arr(Array.from({ length: inputChannels }, () => [num(0), num(1)]).flat()),
      Range: arr(Array.from({ length: rangeChannels }, () => [num(0), num(1)]).flat()),
      C0: arr(Array.from({ length: rangeChannels }, () => num(0))),
      C1: arr(Array.from({ length: rangeChannels }, () => num(1))),
      N: num(1),
    })),
    decodedBytes: Buffer.alloc(0),
  });

  const makeDeviceN = (
    processColorSpace: RuleNode,
    alternate: ResolvedColorSpace = cmykDevice,
    alternateNode: RuleNode = name('DeviceCMYK'),
  ): ResolvedColorSpace => {
    const processName = processColorSpace.kind === 'name' ? processColorSpace.value : 'DeviceCMYK';
    const names = processName === 'DeviceGray'
      ? ['Black']
      : processName === 'DeviceRGB'
        ? ['Red', 'Green', 'Blue']
        : ['Cyan', 'Magenta', 'Yellow', 'Black'];
    return {
      kind: 'devicen',
      names,
      alternate,
      alternateNode,
      tintTransform: makeTintTransform(
        alternate.kind === 'device'
          ? (alternate.name === 'DeviceGray' ? 1 : alternate.name === 'DeviceRGB' ? 3 : 4)
          : 4,
        names.length,
      ),
      attributes: dict({
        Process: dict({
          ColorSpace: processColorSpace,
          Components: arr(names.map(name)),
        }),
      }),
    };
  };

  it('accepts DeviceCMYK process colour space under CMYK OutputIntent', () => {
    const violations = evaluateFinalColorSpace(
      makeDeviceN(name('DeviceCMYK')),
      {
        location: 'test',
        outputIntentColorSpace: 'CMYK',
        spotColorPolicy: 'preserve',
        spotRegistry: createSpotColorRegistry(),
      },
    );
    expect(violations.filter((v) => v.ruleId === 'R-CS-DEVICEN' || v.ruleId === 'R-CS-DEVICE')).toEqual([]);
  });

  it('accepts DeviceGray process colour space under Gray OutputIntent', () => {
    const violations = evaluateFinalColorSpace(
      makeDeviceN(name('DeviceGray'), { kind: 'device', name: 'DeviceGray' }, name('DeviceGray')),
      {
        location: 'test',
        outputIntentColorSpace: 'Gray',
        spotColorPolicy: 'preserve',
        spotRegistry: createSpotColorRegistry(),
      },
    );
    expect(violations.filter((v) => v.ruleId === 'R-CS-DEVICEN' || v.ruleId === 'R-CS-DEVICE')).toEqual([]);
  });

  it('accepts DeviceRGB process colour space under RGB OutputIntent', () => {
    const violations = evaluateFinalColorSpace(
      makeDeviceN(name('DeviceRGB'), { kind: 'device', name: 'DeviceRGB' }, name('DeviceRGB')),
      {
        location: 'test',
        outputIntentColorSpace: 'RGB',
        spotColorPolicy: 'preserve',
        spotRegistry: createSpotColorRegistry(),
      },
    );
    expect(violations.filter((v) => v.ruleId === 'R-CS-DEVICEN' || v.ruleId === 'R-CS-DEVICE')).toEqual([]);
  });

  it('rejects DeviceCMYK process colour space under Gray/RGB OutputIntent', () => {
    for (const outputIntentColorSpace of ['Gray', 'RGB']) {
      const violations = evaluateFinalColorSpace(
        makeDeviceN(name('DeviceCMYK')),
        {
          location: 'test',
          outputIntentColorSpace,
          spotColorPolicy: 'preserve',
          spotRegistry: createSpotColorRegistry(),
        },
      );
      const devicenViolation = violations.find((v) => v.ruleId === 'R-CS-DEVICEN');
      expect(devicenViolation).toBeDefined();
      expect(devicenViolation?.message).toContain('OutputIntent printing condition');
      expect(devicenViolation?.message).not.toContain('CMYK printing condition');
    }
  });

  it('allows RGB spot alternate under RGB OutputIntent but rejects it under CMYK', () => {
    const makeSpot = (): ResolvedColorSpace => ({
      kind: 'separation',
      name: 'SpotRGB',
      alternate: { kind: 'device', name: 'DeviceRGB' },
      alternateNode: name('DeviceRGB'),
      tintTransform: makeTintTransform(3),
    });
    const rgbIntent = evaluateFinalColorSpace(makeSpot(), {
      location: 'test',
      outputIntentColorSpace: 'RGB',
      spotColorPolicy: 'preserve',
      spotRegistry: createSpotColorRegistry(),
    });
    expect(rgbIntent).toEqual([]);
    const cmykIntent = evaluateFinalColorSpace(makeSpot(), {
      location: 'test',
      outputIntentColorSpace: 'CMYK',
      spotColorPolicy: 'preserve',
      spotRegistry: createSpotColorRegistry(),
    });
    expect(cmykIntent.some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
  });
});


describe('EX-H01: rg/RG operand count and finite-number validation', () => {
  const rgbCtx = baseCtx({ outputIntentColorSpace: 'RGB' });
  const n = (value: number): ContentOperand => ({ kind: 'number', value });

  it('rejects wrong operand count and non-finite numbers while allowing valid RGB operands', () => {
    const twoOperands = evaluateContentOperations([op('rg', n(1), n(0))], rgbCtx);
    expect(twoOperands.some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    const nanOperand = evaluateContentOperations([op('RG', n(0), n(0), n(Number.NaN))], rgbCtx);
    expect(nanOperand.some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
    expect(evaluateContentOperations([op('rg', n(0.1), n(0.2), n(0.3))], rgbCtx)).toEqual([]);
  });
});


describe('EX-H06: evaluatePdfx4pProfileRef ICCVersion and URL validation', () => {
  const baseRef = () => ({
    present: true,
    isDict: true,
    profileName: 'Profile',
    profileCs: 'CMYK',
    checkSumBytes: Buffer.alloc(16),
    iccVersionBytes: Buffer.from([2, 0x10, 0, 0]),
    urls: [{ hasUrlFs: true, url: 'https://example.com/profile.icc' }],
  });

  it('rejects ICCVersion major 0 and accepts 1..4', () => {
    const zero = evaluatePdfx4pProfileRef({
      ...baseRef(),
      iccVersionBytes: Buffer.from([0, 0, 0, 0]),
    });
    expect(zero.some(
      (v) => v.ruleId === 'R-PDFX4P-PROFILE-REF' && v.message.includes('major version must be 1..4 (got 0)'),
    )).toBe(true);
    expect(evaluatePdfx4pProfileRef(baseRef())).toEqual([]);
  });

  it('rejects malformed or single-label URLs and accepts uppercase scheme and IPv6', () => {
    for (const url of ['http:///foo', 'https://x']) {
      const report = evaluatePdfx4pProfileRef({
        ...baseRef(),
        urls: [{ hasUrlFs: true, url }],
      });
      expect(report.some(
        (v) => v.ruleId === 'R-PDFX4P-PROFILE-REF' && v.message.includes('/URLs[0]'),
      )).toBe(true);
    }
    for (const url of ['HTTPS://example.com/profile.icc', 'http://[::1]/profile.icc']) {
      expect(evaluatePdfx4pProfileRef({
        ...baseRef(),
        urls: [{ hasUrlFs: true, url }],
      })).toEqual([]);
    }
  });
});


describe('WU-04: evaluateMetadataStreamDict', () => {
  it('accepts an uncompressed /Type /Metadata /Subtype /XML stream', () => {
    const metadataStream = stream({
      Type: name('Metadata'),
      Subtype: name('XML'),
    });
    expect(evaluateMetadataStreamDict({
      stream: metadataStream,
      resolvedType: name('Metadata'),
      resolvedSubtype: name('XML'),
      location: 'Catalog/Metadata',
    })).toEqual([]);
  });

  it('rejects /Filter /FlateDecode, /Filter [] and resolvedFilter-only input', () => {
    const flateStream = stream({
      Type: name('Metadata'),
      Subtype: name('XML'),
      Filter: name('FlateDecode'),
    });
    const flateViolations = evaluateMetadataStreamDict({
      stream: flateStream,
      resolvedType: name('Metadata'),
      resolvedSubtype: name('XML'),
      resolvedFilter: name('FlateDecode'),
      location: 'Page[0]/XObject/Im1/Metadata',
    });
    expect(flateViolations.some(
      (v) => v.ruleId === 'V-XMP'
        && v.message.includes('Metadata stream must not contain /Filter')
        && v.objectRef === 'Page[0]/XObject/Im1/Metadata',
    )).toBe(true);

    const emptyFilterStream = stream({
      Type: name('Metadata'),
      Subtype: name('XML'),
      Filter: arr([]),
    });
    const emptyViolations = evaluateMetadataStreamDict({
      stream: emptyFilterStream,
      resolvedType: name('Metadata'),
      resolvedSubtype: name('XML'),
      resolvedFilter: arr([]),
      location: 'Catalog/Metadata',
    });
    expect(emptyViolations.some(
      (v) => v.ruleId === 'V-XMP' && v.message.includes('Metadata stream must not contain /Filter'),
    )).toBe(true);

    const resolvedOnly = evaluateMetadataStreamDict({
      stream: stream({ Type: name('Metadata'), Subtype: name('XML') }),
      resolvedType: name('Metadata'),
      resolvedSubtype: name('XML'),
      resolvedFilter: name('FlateDecode'),
      location: '12 0 R',
    });
    expect(resolvedOnly.some(
      (v) => v.ruleId === 'V-XMP' && v.objectRef === '12 0 R' && v.message.includes('/Filter'),
    )).toBe(true);
  });

  it('reports wrong /Type, wrong /Subtype, and external stream keys', () => {
    const wrongType = evaluateMetadataStreamDict({
      stream: stream({ Type: name('Wrong'), Subtype: name('XML') }),
      resolvedType: name('Wrong'),
      resolvedSubtype: name('XML'),
      location: 'Catalog/Metadata',
    });
    expect(wrongType.some(
      (v) => v.ruleId === 'V-XMP' && v.message === 'Metadata /Type must be /Metadata',
    )).toBe(true);

    const wrongSubtype = evaluateMetadataStreamDict({
      stream: stream({ Type: name('Metadata'), Subtype: name('Text') }),
      resolvedType: name('Metadata'),
      resolvedSubtype: name('Text'),
      location: 'Catalog/Metadata',
    });
    expect(wrongSubtype.some(
      (v) => v.ruleId === 'V-XMP' && v.message === 'Metadata /Subtype must be /XML',
    )).toBe(true);

    const externalFile = evaluateMetadataStreamDict({
      stream: stream({
        Type: name('Metadata'),
        Subtype: name('XML'),
        F: { kind: 'string', bytes: Buffer.from('ext.xml', 'latin1') },
      }),
      resolvedType: name('Metadata'),
      resolvedSubtype: name('XML'),
      location: 'Catalog/Metadata',
    });
    expect(externalFile.some((v) => v.ruleId === 'R-STREAM-F')).toBe(true);

    const forbiddenFilter = evaluateMetadataStreamDict({
      stream: stream({
        Type: name('Metadata'),
        Subtype: name('XML'),
        Filter: name('LZWDecode'),
      }),
      resolvedType: name('Metadata'),
      resolvedSubtype: name('XML'),
      resolvedFilter: name('LZWDecode'),
      location: 'Catalog/Metadata',
    });
    expect(forbiddenFilter.some((v) => v.ruleId === 'R-FILTER')).toBe(true);
  });
});
