import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getIccProfileId } from '@publix/imaging';
import {
  checkDeviceNColorSpace,
  createSpotColorRegistry,
  normalizeRuleNode,
  registerSpotColorSeparation,
} from './spot-color-registry.js';
import {
  checkPdfNameRaw,
  evaluateFinalColorSpace,
  evaluateInlineImage,
  isRgbRuleNode,
  type RuleNode,
  type RuleViolation,
} from './rules.js';
import { makeMinimalIcc } from '../__test__/icc-fixture.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_PATH = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc/ISOcoated_v2_eci.icc');
const ICC_BYTES = readFileSync(ICC_PATH);
const ICC_PROFILE_ID = getIccProfileId(ICC_BYTES);

const name = (value: string): RuleNode => ({ kind: 'name', value });
const num = (value: number): RuleNode => ({ kind: 'number', value });
const dict = (entries: Record<string, RuleNode>): RuleNode => ({
  kind: 'dict',
  entries: new Map(Object.entries(entries)),
});
const fn = (c1: number): RuleNode => dict({
  FunctionType: num(2),
  Domain: { kind: 'array', items: [num(0), num(1)] },
  C0: { kind: 'array', items: [num(0), num(0), num(0), num(0)] },
  C1: { kind: 'array', items: [num(0), num(0), num(0), num(c1)] },
  N: num(1),
});

describe('spot-color-registry — 특별색 일관성·DeviceN', () => {
  it('같은 이름 특별색이 같은 alternateSpace·tintTransform이면 통과한다', () => {
    const state = createSpotColorRegistry();
    const v1 = registerSpotColorSeparation(state, {
      name: 'SpotA', alternateSpace: name('DeviceCMYK'), tintTransform: fn(1), location: 'a',
    });
    const v2 = registerSpotColorSeparation(state, {
      name: 'SpotA', alternateSpace: name('DeviceCMYK'), tintTransform: fn(1), location: 'b',
    });
    expect(v1).toEqual([]);
    expect(v2).toEqual([]);
  });

  it('같은 이름 특별색이 다른 alternateSpace 또는 다른 tintTransform이면 R-CS-SPOT-CONSISTENCY 실패다', () => {
    const state = createSpotColorRegistry();
    registerSpotColorSeparation(state, {
      name: 'SpotA', alternateSpace: name('DeviceCMYK'), tintTransform: fn(1), location: 'a',
    });
    const alt = registerSpotColorSeparation(state, {
      name: 'SpotA', alternateSpace: name('DeviceGray'), tintTransform: fn(1), location: 'b',
    });
    expect(alt.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);
    const tint = registerSpotColorSeparation(state, {
      name: 'SpotA', alternateSpace: name('DeviceCMYK'), tintTransform: fn(0.5), location: 'c',
    });
    expect(tint.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);
  });

  it('All·None 예약 이름은 충돌 검사에서 제외하되 RGB alternateSpace는 거부한다', () => {
    const state = createSpotColorRegistry();
    expect(registerSpotColorSeparation(state, {
      name: 'All', alternateSpace: name('DeviceCMYK'), tintTransform: fn(1), location: 'a', isRgbAlternateSpace: isRgbRuleNode,
    })).toEqual([]);
    expect(registerSpotColorSeparation(state, {
      name: 'All', alternateSpace: name('DeviceGray'), tintTransform: fn(0.5), location: 'b', isRgbAlternateSpace: isRgbRuleNode,
    })).toEqual([]);
    const noneRgb = registerSpotColorSeparation(state, {
      name: 'None', alternateSpace: name('DeviceRGB'), tintTransform: fn(1), location: 'c', isRgbAlternateSpace: isRgbRuleNode,
    });
    expect(noneRgb.some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
  });

  it('H2: decodedBytes가 없는 tintTransform 스트림(rawBytes만 있어도)과 익명 unavailable 스트림을 거부/구분한다', () => {
    const state = createSpotColorRegistry();
    const corruptStream: RuleNode = {
      kind: 'stream',
      entries: new Map([['FunctionType', num(4)]]),
      rawBytes: Buffer.from('corrupt-raw-bytes'),
    };
    const res = registerSpotColorSeparation(state, {
      name: 'SpotCorrupt',
      alternateSpace: name('DeviceCMYK'),
      tintTransform: corruptStream,
      location: 'h2',
    });
    expect(res.map((v) => v.ruleId)).toEqual(['R-CS-SPOT-CONSISTENCY']);

    // Two distinct anonymous unavailable streams must never compare equal.
    const u1: RuleNode = { kind: 'stream', entries: new Map() };
    const u2: RuleNode = { kind: 'stream', entries: new Map() };
    expect(normalizeRuleNode(u1, new Set(), state)).not.toBe(normalizeRuleNode(u2, new Set(), state));
    expect(() => normalizeRuleNode(u1)).toThrow('SpotColorRegistryState is required');
  });

  it('FunctionType 4 스트림은 필터가 달라도 decodedBytes가 같으면 동일하다', () => {
    const state = createSpotColorRegistry();
    const decoded = Buffer.from('{ dup 0.5 mul }', 'latin1');
    const s1: RuleNode = {
      kind: 'stream',
      entries: new Map([['FunctionType', num(4)], ['Filter', name('FlateDecode')], ['Length', num(10)]]),
      decodedBytes: decoded,
    };
    const s2: RuleNode = {
      kind: 'stream',
      entries: new Map([['FunctionType', num(4)], ['Filter', name('ASCIIHexDecode')], ['Length', num(30)]]),
      decodedBytes: decoded,
    };
    expect(registerSpotColorSeparation(state, {
      name: 'Fn4Spot', alternateSpace: name('DeviceCMYK'), tintTransform: s1, location: 's1',
    })).toEqual([]);
    expect(registerSpotColorSeparation(state, {
      name: 'Fn4Spot', alternateSpace: name('DeviceCMYK'), tintTransform: s2, location: 's2',
    })).toEqual([]);
  });

  it('DeviceN Colorants 누락·키 불일치·기존 Separation 충돌·DotGain·PrintingOrder·Solidities·NChannel을 검사한다', () => {
    const state = createSpotColorRegistry();
    const missing = checkDeviceNColorSpace(state, {
      names: ['Cyan', 'SpotA'],
      alternateSpace: name('DeviceCMYK'),
      location: 'd1',
    });
    expect(missing.some((v) => v.ruleId === 'R-CS-DEVICEN')).toBe(true);

    // Key mismatch
    const mismatch = checkDeviceNColorSpace(state, {
      names: ['Cyan', 'SpotX'],
      attributes: dict({
        Colorants: dict({
          SpotX: { kind: 'array', items: [name('Separation'), name('SpotY'), name('DeviceCMYK'), fn(1)] },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'dm',
    });
    expect(mismatch.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('does not match'))).toBe(true);

    // Prior Separation conflict via DeviceN /Colorants
    registerSpotColorSeparation(state, {
      name: 'SpotConflict', alternateSpace: name('DeviceCMYK'), tintTransform: fn(1), location: 'prior',
    });
    const conflictSep = checkDeviceNColorSpace(state, {
      names: ['SpotConflict'],
      attributes: dict({
        Colorants: dict({
          SpotConflict: { kind: 'array', items: [name('Separation'), name('SpotConflict'), name('DeviceCMYK'), fn(0.2)] },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'dn-conflict',
    });
    expect(conflictSep.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);

    // NChannel with spot-only colorants (no process colorants) does not require /Process.
    const spotOnlyNChannel = checkDeviceNColorSpace(state, {
      names: ['SpotOnly'],
      attributes: dict({
        Subtype: name('NChannel'),
        Colorants: dict({
          SpotOnly: { kind: 'array', items: [name('Separation'), name('SpotOnly'), name('DeviceCMYK'), fn(1)] },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'nc-spot-only',
    });
    expect(spotOnlyNChannel.filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);

    // NChannel containing process colorant missing /Process
    const nchanNoProcess = checkDeviceNColorSpace(state, {
      names: ['Cyan'],
      attributes: dict({ Subtype: name('NChannel') }),
      alternateSpace: name('DeviceCMYK'),
      location: 'nc1',
    });
    expect(nchanNoProcess.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('/Process'))).toBe(true);

    const nchanBadComponents = checkDeviceNColorSpace(state, {
      names: ['Cyan', 'Magenta'],
      attributes: dict({
        Subtype: name('NChannel'),
        Process: dict({ ColorSpace: name('DeviceCMYK'), Components: { kind: 'array', items: [name('Cyan')] } }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'nc2',
    });
    expect(nchanBadComponents.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('Magenta'))).toBe(true);

    const nchanNonNameComponent = checkDeviceNColorSpace(state, {
      names: ['Cyan'],
      attributes: dict({
        Subtype: name('NChannel'),
        Process: dict({ ColorSpace: name('DeviceCMYK'), Components: { kind: 'array', items: [num(1)] } }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'nc3',
    });
    expect(nchanNonNameComponent.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('only name'))).toBe(true);

    // DotGain, PrintingOrder, Solidities
    const order1 = dict({
      Colorants: dict({ SpotA: { kind: 'array', items: [name('Separation'), name('SpotA'), name('DeviceCMYK'), fn(1)] } }),
      Process: dict({
        ColorSpace: name('DeviceCMYK'),
        Components: { kind: 'array', items: [name('Cyan'), name('Magenta'), name('Yellow'), name('Black')] },
      }),
      MixingHints: dict({
        PrintingOrder: { kind: 'array', items: [name('Cyan'), name('SpotA')] },
        Solidities: dict({ SpotA: num(0.9) }),
      }),
    });
    expect(checkDeviceNColorSpace(state, {
      names: ['Cyan', 'SpotA'], attributes: order1, alternateSpace: name('DeviceCMYK'), location: 'd3',
    }).filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);

    const order2 = dict({
      Colorants: dict({ SpotA: { kind: 'array', items: [name('Separation'), name('SpotA'), name('DeviceCMYK'), fn(1)] } }),
      Process: dict({
        ColorSpace: name('DeviceCMYK'),
        Components: { kind: 'array', items: [name('Cyan'), name('Magenta'), name('Yellow'), name('Black')] },
      }),
      MixingHints: dict({
        DotGain: dict({ SpotA: num(0.1) }),
        PrintingOrder: { kind: 'array', items: [name('SpotA'), name('Cyan')] },
        Solidities: dict({ SpotA: num(0.5) }),
      }),
    });
    const conflict = checkDeviceNColorSpace(state, {
      names: ['Cyan', 'SpotA'], attributes: order2, alternateSpace: name('DeviceCMYK'), location: 'd4',
    });
    expect(conflict.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('DotGain'))).toBe(true);
    expect(conflict.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('PrintingOrder'))).toBe(true);
    expect(conflict.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('Solidities'))).toBe(true);

    // Non-name item in PrintingOrder
    const badOrder = checkDeviceNColorSpace(state, {
      names: ['Cyan'],
      attributes: dict({
        MixingHints: dict({ PrintingOrder: { kind: 'array', items: [num(1)] } }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'd5',
    });
    expect(badOrder.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('PrintingOrder'))).toBe(true);

    // Duplicate ink names in PrintingOrder do not poison state.printingOrderKey
    const dupOrderState = createSpotColorRegistry();
    const dupOrder = checkDeviceNColorSpace(dupOrderState, {
      names: ['Cyan'],
      attributes: dict({
        MixingHints: dict({ PrintingOrder: { kind: 'array', items: [name('Cyan'), name('Cyan')] } }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'd6',
    });
    expect(dupOrder.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('duplicate'))).toBe(true);
    expect(dupOrderState.printingOrderKey).toBeUndefined();
    const validAfterDup = checkDeviceNColorSpace(dupOrderState, {
      names: ['Cyan', 'Magenta'],
      attributes: dict({
        MixingHints: dict({ PrintingOrder: { kind: 'array', items: [name('Cyan'), name('Magenta')] } }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'd6b',
    });
    expect(validAfterDup.filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);

    // Empty DeviceN names array emits R-CS-DEVICEN
    const emptyNames = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: [],
      alternateSpace: name('DeviceCMYK'),
      location: 'd6-empty',
    });
    expect(emptyNames.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('must not be empty'))).toBe(true);

    // Duplicate colorant names in DeviceN names array (excluding /None)
    const dupColorants = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan', 'Cyan'],
      alternateSpace: name('DeviceCMYK'),
      location: 'd6c',
    });
    expect(dupColorants.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('duplicate name "Cyan"'))).toBe(true);
    const dupNoneAllowed = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['None', 'None'],
      alternateSpace: name('DeviceCMYK'),
      location: 'd6d',
    });
    expect(dupNoneAllowed.filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);

    // Invalid raw PDF name in /Colorants emits R-FONT-NAME
    const badColorantRawName = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Bad'],
      attributes: dict({
        Colorants: {
          kind: 'dict',
          entries: new Map([
            ['Bad', {
              kind: 'array',
              items: [name('Separation'), { kind: 'name', value: 'Bad', raw: 'Bad#00' }, name('DeviceCMYK'), fn(1)],
            }],
          ]),
          rawKeys: new Map([['Bad', 'Bad#00']]),
        },
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'd6e',
      checkNameRaw: checkPdfNameRaw,
    });
    expect(badColorantRawName.some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);

    // Non-dict /Attributes, /Colorants, /Process emit distinct messages
    const nonDictAttrs = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: name('NotADict'),
      alternateSpace: name('DeviceCMYK'),
      location: 'd7',
    });
    expect(nonDictAttrs.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('/Attributes must be a dictionary'))).toBe(true);

    const nonDictColorants = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({ Colorants: name('NotADict') }),
      alternateSpace: name('DeviceCMYK'),
      location: 'd8',
    });
    expect(nonDictColorants.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('Colorants must be a dictionary'))).toBe(true);

    const nonDictProcess = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({ Process: name('NotADict') }),
      alternateSpace: name('DeviceCMYK'),
      location: 'd9',
    });
    expect(nonDictProcess.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('/Process must be a dictionary'))).toBe(true);

    // Undecoded stream in alternateSpace reports R-CS-SPOT-CONSISTENCY
    const undecodedAlt = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      alternateSpace: { kind: 'array', items: [name('ICCBased'), { kind: 'stream', entries: new Map([['N', num(4)]]) }] },
      location: 'd10',
    });
    expect(undecodedAlt.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY' && v.message.includes('alternateSpace'))).toBe(true);
  });

  it('C1/C2: 실제 ICCBased 스트림의 profileId로 Colorants 내부 R-CS-ICC-IDENT를 잡고 alternateSpaceIsRgb: false로 우회되지 않는다', () => {
    const iccStream: RuleNode = {
      kind: 'stream',
      entries: new Map([['N', num(4)]]),
      decodedBytes: Buffer.from(ICC_BYTES),
    };
    const iccArray: RuleNode = { kind: 'array', items: [name('ICCBased'), iccStream] };
    const state = createSpotColorRegistry();
    const res = evaluateInlineImage(
      new Map([
        ['CS', {
          kind: 'array',
          items: [
            { kind: 'name', value: 'DeviceN' },
            { kind: 'array', items: [{ kind: 'name', value: 'SpotIcc' }] },
            { kind: 'name', value: 'DeviceCMYK' },
            { kind: 'dict', entries: new Map([['FunctionType', { kind: 'number', value: 2 }]]) },
            {
              kind: 'dict',
              entries: new Map([
                ['Colorants', {
                  kind: 'dict',
                  entries: new Map([
                    ['SpotIcc', {
                      kind: 'array',
                      items: [
                        { kind: 'name', value: 'Separation' },
                        { kind: 'name', value: 'SpotIcc' },
                        { kind: 'name', value: 'IccRef' },
                        { kind: 'dict', entries: new Map([['FunctionType', { kind: 'number', value: 2 }]]) },
                      ],
                    }],
                  ]),
                }],
              ]),
            },
          ],
        }],
      ]),
      {
        location: 'c2-inline',
        colorSpaces: new Map([
          ['IccRef', { kind: 'icc', channels: 4, colorSpace: 'CMYK', profileId: ICC_PROFILE_ID }],
        ]),
        outputIntentProfileId: ICC_PROFILE_ID,
        spotColorPolicy: 'preserve',
        spotRegistry: state,
      },
    );
    expect(res.some((v) => v.ruleId === 'R-CS-ICC-IDENT')).toBe(true);

    // Direct checkDeviceNColorSpace with real ICC stream inside /Colorants AND alternateSpaceIsRgb: false
    const directState = createSpotColorRegistry();
    let topAltEvaluated = false;
    const directRes = checkDeviceNColorSpace(directState, {
      names: ['SpotReal'],
      attributes: dict({
        Colorants: dict({
          SpotReal: { kind: 'array', items: [name('Separation'), name('SpotReal'), iccArray, fn(1)] },
        }),
      }),
      alternateSpace: iccArray,
      alternateSpaceIsRgb: false,
      location: 'c1-direct',
      evaluateAlternateSpace: (altNode, loc) => {
        if (altNode === iccArray && loc === 'c1-direct') topAltEvaluated = true;
        if (altNode.kind === 'array' && altNode.items[0]?.kind === 'name' && altNode.items[0].value === 'ICCBased') {
          const s = altNode.items[1];
          if (s?.kind === 'stream' && s.decodedBytes !== undefined && getIccProfileId(s.decodedBytes) === ICC_PROFILE_ID) {
            return [{ ruleId: 'R-CS-ICC-IDENT', message: 'identical ICC profile', objectRef: loc }];
          }
        }
        return [];
      },
    });
    expect(topAltEvaluated).toBe(true);
    expect(directRes.some((v) => v.ruleId === 'R-CS-ICC-IDENT' && v.objectRef === 'c1-direct/Colorants/SpotReal')).toBe(true);

    // Real ICCBased inside DeviceN /Attributes /Colorants via evaluateFinalColorSpace
    const finalEvalRes = evaluateFinalColorSpace(
      {
        kind: 'devicen',
        names: ['SpotFinal'],
        alternate: { kind: 'device', name: 'DeviceCMYK' },
        alternateNode: name('DeviceCMYK'),
        tintTransform: fn(1),
        attributes: dict({
          Colorants: dict({
            SpotFinal: { kind: 'array', items: [name('Separation'), name('SpotFinal'), iccArray, fn(1)] },
          }),
        }),
      },
      {
        location: 'c1-final',
        outputIntentProfileId: ICC_PROFILE_ID,
        spotColorPolicy: 'preserve',
        spotRegistry: createSpotColorRegistry(),
      },
    );
    expect(finalEvalRes.some((v) => v.ruleId === 'R-CS-ICC-IDENT' && v.objectRef === 'c1-final/Colorants/SpotFinal')).toBe(true);
  });

  it('M3/M4: DeviceN의 /All 거부·추가 /Colorants 항목 검사·잘못된 MixingHints/Solidities를 보고한다', () => {
    const state = createSpotColorRegistry();
    const withAll = checkDeviceNColorSpace(state, {
      names: ['Cyan', 'All'],
      alternateSpace: name('DeviceCMYK'),
      location: 'dn-all',
    });
    expect(withAll.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('All'))).toBe(true);

    const extraBadColorant = checkDeviceNColorSpace(state, {
      names: ['Cyan'],
      attributes: dict({
        Colorants: dict({
          UnlistedBad: name('NotASeparation'),
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'dn-extra',
    });
    expect(extraBadColorant.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('UnlistedBad'))).toBe(true);

    const badMixingHints = checkDeviceNColorSpace(state, {
      names: ['Cyan'],
      attributes: dict({ MixingHints: name('NotADict') }),
      alternateSpace: name('DeviceCMYK'),
      location: 'dn-mh',
    });
    expect(badMixingHints.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('MixingHints'))).toBe(true);

    const badSoliditiesType = checkDeviceNColorSpace(state, {
      names: ['Cyan'],
      attributes: dict({ MixingHints: dict({ Solidities: name('NotADict') }) }),
      alternateSpace: name('DeviceCMYK'),
      location: 'dn-sol-type',
    });
    expect(badSoliditiesType.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('Solidities'))).toBe(true);

    const outOfRangeSolidity = checkDeviceNColorSpace(state, {
      names: ['Cyan'],
      attributes: dict({
        MixingHints: dict({
          Solidities: dict({ SpotA: num(1.5), SpotB: num(-0.1), SpotC: name('bad') }),
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'dn-sol-range',
    });
    expect(outOfRangeSolidity.filter((v) => v.ruleId === 'R-CS-DEVICEN')).toHaveLength(4);
    expect(outOfRangeSolidity.some((v) => v.message.includes('Solidities requires /PrintingOrder'))).toBe(true);
  });

  it('isRgbRuleNode는 배열/스트림의 RGB 변형을 탐지한다 (M13)', () => {
    expect(isRgbRuleNode(name('DefaultRGB'))).toBe(true);
    expect(isRgbRuleNode(name('DeviceRGB'))).toBe(true);
    // Inline image alias /RGB and bare CalRGB/CalGray/Lab names are rejected per PDF 1.6 §4.5.4.
    expect(isRgbRuleNode(name('RGB'))).toBe(false);
    expect(isRgbRuleNode(name('CalRGB'))).toBe(false);
    const calRgbWp: RuleNode = {
      kind: 'dict',
      entries: new Map([['WhitePoint', { kind: 'array', items: [{ kind: 'number', value: 0.9505 }, { kind: 'number', value: 1 }, { kind: 'number', value: 1.089 }] }]]),
    };
    expect(isRgbRuleNode({ kind: 'array', items: [name('CalRGB'), calRgbWp] })).toBe(true);
    expect(isRgbRuleNode({ kind: 'array', items: [name('CalRGB')] })).toBe(false);
    expect(isRgbRuleNode(name('DeviceGray'))).toBe(false);
    const rgbStream = (bytes: Uint8Array, channels: number): RuleNode => ({
      kind: 'stream',
      entries: new Map([['N', { kind: 'number', value: channels }]]),
      decodedBytes: Buffer.from(bytes),
    });
    const rgbIccBytes = makeMinimalIcc('mntr', 'RGB ');
    expect(isRgbRuleNode(rgbStream(rgbIccBytes, 3))).toBe(true);
    expect(isRgbRuleNode(rgbStream(ICC_BYTES, 4))).toBe(false);
    expect(isRgbRuleNode({ kind: 'array', items: [name('Indexed'), name('DeviceRGB')] })).toBe(true);
    expect(isRgbRuleNode({ kind: 'array', items: [name('Pattern'), name('DeviceRGB')] })).toBe(true);
    expect(isRgbRuleNode({ kind: 'array', items: [name('Separation'), name('S'), name('DeviceRGB'), fn(1)] })).toBe(true);
    expect(isRgbRuleNode({ kind: 'array', items: [name('DeviceN'), { kind: 'array', items: [] }, name('DeviceRGB'), fn(1)] })).toBe(true);
    expect(isRgbRuleNode({ kind: 'array', items: [name('ICCBased'), rgbStream(rgbIccBytes, 3)] })).toBe(true);
    expect(isRgbRuleNode({ kind: 'array', items: [name('ICCBased'), rgbStream(ICC_BYTES, 4)] })).toBe(false);
    expect(isRgbRuleNode({ kind: 'array', items: [name('Unknown')] })).toBe(false);
  });

  it('권장하지 않는 영문/한글/혼합 대소문자 특별색 이름은 warning을 남기되 DeviceN /Colorants의 표준 프로세스 잉크는 경고하지 않는다', () => {
    const state = createSpotColorRegistry();
    for (const spotName of ['Red', 'mAgEnTa', ' 시안 ', '노랑', '청록', 'process cyan']) {
      const v = registerSpotColorSeparation(state, {
        name: spotName, alternateSpace: name('DeviceCMYK'), tintTransform: fn(1), location: 'w',
      });
      expect(v).toEqual([]);
    }
    expect(state.warnings.map((w) => w.name)).toEqual(['Red', 'mAgEnTa', ' 시안 ', '노랑', '청록', 'process cyan']);

    const dnState = createSpotColorRegistry();
    const dnRes = checkDeviceNColorSpace(dnState, {
      names: ['Cyan', 'Magenta', 'Yellow', 'Black'],
      attributes: dict({
        Colorants: dict({
          Cyan: { kind: 'array', items: [name('Separation'), name('Cyan'), name('DeviceCMYK'), fn(1)] },
          Magenta: { kind: 'array', items: [name('Separation'), name('Magenta'), name('DeviceCMYK'), fn(1)] },
          Yellow: { kind: 'array', items: [name('Separation'), name('Yellow'), name('DeviceCMYK'), fn(1)] },
          Black: { kind: 'array', items: [name('Separation'), name('Black'), name('DeviceCMYK'), fn(1)] },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'dn-process',
    });
    expect(dnRes).toEqual([]);
    expect(dnState.warnings).toEqual([]);

    // Standalone /Separation with process colorant name still warns.
    const sepState = createSpotColorRegistry();
    registerSpotColorSeparation(sepState, {
      name: 'Cyan', alternateSpace: name('DeviceCMYK'), tintTransform: fn(1), location: 'sep-cyan',
    });
    expect(sepState.warnings.map((w) => w.name)).toEqual(['Cyan']);
  });

  it('normalizeRuleNode는 모든 종류·스트림·순환 참조를 결정적으로 직렬화한다', () => {
    expect(normalizeRuleNode(name('A'))).toBe('name:1:A');
    expect(normalizeRuleNode(num(1.5))).toBe('num:3:1.5');
    expect(normalizeRuleNode({ kind: 'boolean', value: true })).toBe('bool:4:true');
    expect(normalizeRuleNode({ kind: 'null' })).toBe('null');
    expect(normalizeRuleNode({ kind: 'string', bytes: Buffer.from('ab', 'latin1') })).toBe('str:4:6162');
    expect(normalizeRuleNode({ kind: 'ref', id: '3 0 R' })).toBe('ref:5:3 0 R');
    expect(normalizeRuleNode({ kind: 'array', items: [num(1), num(2)] })).toBe('arr:2[7:num:1:17:num:1:2]');
    expect(normalizeRuleNode(dict({ B: num(2), A: num(1) }))).toBe('dict{k:1:A=7:num:1:1;k:1:B=7:num:1:2}');
    expect(normalizeRuleNode(name('a;b'))).not.toBe(normalizeRuleNode(dict({ a: name('b') })));

    const streamNode: RuleNode = {
      kind: 'stream',
      entries: new Map<string, RuleNode>([
        ['Length', num(10)],
        ['Filter', name('FlateDecode')],
        ['DecodeParms', dict({})],
        ['N', num(4)],
      ]),
      decodedBytes: Buffer.from('payload', 'latin1'),
    };
    const payloadHash = createHash('sha256').update('payload').digest('hex');
    expect(normalizeRuleNode(streamNode)).toBe(`stream{k:1:N=7:num:1:4};stream=${payloadHash}`);
    const normState = createSpotColorRegistry();
    const rawOnly: RuleNode = { kind: 'stream', entries: new Map(), rawBytes: Buffer.from('raw') };
    expect(normalizeRuleNode(rawOnly, new Set(), normState)).toBe('stream{};unavailable=anon-1');
    const noBytes: RuleNode = { kind: 'stream', entries: new Map(), id: '42 0 R' };
    expect(normalizeRuleNode(noBytes)).toBe('stream{};unavailable=42 0 R');

    const cycleItems: RuleNode[] = [];
    const arrNode: RuleNode = { kind: 'array', items: cycleItems };
    cycleItems.push(arrNode);
    expect(normalizeRuleNode(arrNode)).toBe('arr:1[7:<cycle>]');
  });

  it('L5/추가: 빈 PrintingOrder, Process/Components 중복, 원시 Name 검사, alternateSpace 미디코드 스트림, Solidities NaN/Infinity를 거부한다', () => {
    const emptyOrder = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({
        MixingHints: dict({ PrintingOrder: { kind: 'array', items: [] } }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'po-empty',
    });
    expect(emptyOrder.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('must not be empty'))).toBe(true);

    const dupProc = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({
        Subtype: name('NChannel'),
        Process: dict({ ColorSpace: name('DeviceCMYK'), Components: { kind: 'array', items: [name('Cyan'), name('Cyan')] } }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'proc-dup',
    });
    expect(dupProc.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('duplicate'))).toBe(true);

    const badNames = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({
        MixingHints: dict({
          PrintingOrder: { kind: 'array', items: [{ kind: 'name', value: 'Cyan', raw: 'Cyan#00' }] },
          Solidities: {
            kind: 'dict',
            entries: new Map([['Spot', num(0.5)]]),
            rawKeys: new Map([['Spot', 'Spot#00']]),
          },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'mh-names',
      checkNameRaw: checkPdfNameRaw,
    });
    expect(badNames.filter((v) => v.ruleId === 'R-FONT-NAME')).toHaveLength(2);

    const undecodedAlt = registerSpotColorSeparation(createSpotColorRegistry(), {
      name: 'SpotAltUndecoded',
      alternateSpace: { kind: 'array', items: [name('ICCBased'), { kind: 'stream', entries: new Map([['N', num(4)]]) }] },
      tintTransform: fn(1),
      location: 'alt-undecoded',
    });
    expect(undecodedAlt.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY' && v.message.includes('alternateSpace'))).toBe(true);

    const nonFiniteSol = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({
        MixingHints: dict({ Solidities: dict({ NanInk: num(Number.NaN), InfInk: num(Number.POSITIVE_INFINITY) }) }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'sol-nonfinite',
    });
    expect(nonFiniteSol.filter((v) => v.ruleId === 'R-CS-DEVICEN')).toHaveLength(3);
    expect(nonFiniteSol.some((v) => v.message.includes('Solidities requires /PrintingOrder'))).toBe(true);
  });

  it('Track 1 회귀: Colorants 키 불일치는 state.separations를 오염시키지 않고, Process/ColorSpace CMYK ICCBased 및 Attributes/Subtype을 검증한다', () => {
    const state = createSpotColorRegistry();
    const mismatch = checkDeviceNColorSpace(state, {
      names: ['SpotKey'],
      attributes: dict({
        Colorants: dict({
          SpotKey: { kind: 'array', items: [name('Separation'), name('InnerName'), name('DeviceRGB'), fn(1)] },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'mismatch-no-poison',
      isRgbAlternateSpace: isRgbRuleNode,
    });
    expect(mismatch.some((v) => v.ruleId === 'R-CS-DEVICEN')).toBe(true);
    expect(mismatch.some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
    expect(state.separations.has('InnerName')).toBe(false);
    // Registering InnerName later with its own tintTransform succeeds cleanly.
    expect(registerSpotColorSeparation(state, {
      name: 'InnerName', alternateSpace: name('DeviceCMYK'), tintTransform: fn(0.3), location: 'after',
    })).toEqual([]);

    // 4-channel CMYK ICCBased allowed for /Process /ColorSpace; RGB ICC rejected
    const cmykIccStream: RuleNode = {
      kind: 'stream',
      entries: new Map([['N', num(4)]]),
      decodedBytes: makeMinimalIcc('prtr', 'CMYK'),
    };
    const rgbIccStream: RuleNode = {
      kind: 'stream',
      entries: new Map([['N', num(3)]]),
      decodedBytes: makeMinimalIcc('mntr', 'RGB '),
    };
    expect(checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({
        Subtype: name('NChannel'),
        Process: dict({
          ColorSpace: { kind: 'array', items: [name('ICCBased'), cmykIccStream] },
          Components: { kind: 'array', items: [name('Cyan'), name('Magenta'), name('Yellow'), name('Black')] },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'proc-icc-ok',
    })).toEqual([]);
    expect(checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({
        Process: dict({
          ColorSpace: { kind: 'array', items: [name('ICCBased'), rgbIccStream] },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'proc-icc-bad',
    }).some((v) => v.ruleId === 'R-CS-DEVICEN')).toBe(true);

    // /Attributes /Subtype restricted to /DeviceN or /NChannel
    expect(checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({ Subtype: name('DeviceN') }),
      alternateSpace: name('DeviceCMYK'),
      location: 'st-dn',
    })).toEqual([]);
    expect(checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({ Subtype: name('BogusSubtype') }),
      alternateSpace: name('DeviceCMYK'),
      location: 'st-bad',
    }).some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('/Subtype'))).toBe(true);
  });
});

describe('spot-color-registry — PrintingOrder direction graph consistency (WU-P8-13)', () => {
  const processNames = new Set(['Cyan', 'Magenta', 'Yellow', 'Black']);
  const orderNode = (...names: string[]): RuleNode => {
    const spots = names.filter((ink) => !processNames.has(ink));
    return dict({
      ...(spots.length > 0 && {
        Colorants: dict(Object.fromEntries(spots.map((ink) => [
          ink,
          { kind: 'array', items: [name('Separation'), name(ink), name('DeviceCMYK'), fn(1)] } as RuleNode,
        ]))),
      }),
      Process: dict({
        ColorSpace: name('DeviceCMYK'),
        Components: { kind: 'array', items: [name('Cyan'), name('Magenta'), name('Yellow'), name('Black')] },
      }),
      MixingHints: dict({
        PrintingOrder: { kind: 'array', items: names.map(name) },
      }),
    });
  };
  const checkOrder = (
    state: ReturnType<typeof createSpotColorRegistry>,
    order: string[],
    location: string,
  ) => checkDeviceNColorSpace(state, {
    names: order,
    attributes: orderNode(...order),
    alternateSpace: name('DeviceCMYK'),
    location,
  });

  it('accepts compatible partial orders with shared process/spot inks', () => {
    const state = createSpotColorRegistry();
    expect(checkOrder(state, ['Cyan', 'SpotA'], 'o1').filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
    expect(checkOrder(state, ['Cyan', 'SpotB'], 'o2').filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
    expect(state.printingOrderEdges.get('Cyan')?.has('SpotA')).toBe(true);
    expect(state.printingOrderEdges.get('Cyan')?.has('SpotB')).toBe(true);
  });

  it('accepts a sub-order consistent with an earlier total order', () => {
    const state = createSpotColorRegistry();
    expect(
      checkOrder(state, ['Cyan', 'SpotA', 'SpotB'], 'o1').filter((v) => v.ruleId === 'R-CS-DEVICEN'),
    ).toEqual([]);
    expect(
      checkOrder(state, ['SpotA', 'SpotB'], 'o2').filter((v) => v.ruleId === 'R-CS-DEVICEN'),
    ).toEqual([]);
  });

  it('does not commit partial edges from a conflicting PrintingOrder declaration', () => {
    const state = createSpotColorRegistry();
    expect(
      checkOrder(state, ['SpotC', 'SpotA'], 'a1').filter((v) => v.ruleId === 'R-CS-DEVICEN'),
    ).toEqual([]);
    const conflict = checkOrder(state, ['SpotA', 'SpotB', 'SpotC'], 'a2')
      .filter((v) => v.ruleId === 'R-CS-DEVICEN');
    expect(conflict).toHaveLength(1);
    expect(conflict[0]?.message).toContain('PrintingOrder');
    expect(state.printingOrderEdges.get('SpotA')?.has('SpotB')).not.toBe(true);
    expect(
      checkOrder(state, ['SpotB', 'SpotA'], 'a3').filter((v) => v.ruleId === 'R-CS-DEVICEN'),
    ).toEqual([]);
  });

  it('rejects a reversed pair and a transitive 3-ink contradiction with one violation', () => {
    const pairState = createSpotColorRegistry();
    expect(checkOrder(pairState, ['SpotA', 'SpotB'], 'p1').filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
    const reversed = checkOrder(pairState, ['SpotB', 'SpotA'], 'p2').filter((v) => v.ruleId === 'R-CS-DEVICEN');
    expect(reversed).toHaveLength(1);
    expect(reversed[0]?.message).toContain('PrintingOrder');

    const cycleState = createSpotColorRegistry();
    expect(checkOrder(cycleState, ['SpotA', 'SpotB'], 'c1').filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
    expect(checkOrder(cycleState, ['SpotB', 'SpotC'], 'c2').filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
    const contradiction = checkOrder(cycleState, ['SpotC', 'SpotA'], 'c3')
      .filter((v) => v.ruleId === 'R-CS-DEVICEN');
    expect(contradiction).toHaveLength(1);
    expect(contradiction[0]?.message).toContain('PrintingOrder');
  });
});

describe('spot-color-registry — CalGray/CalRGB/Lab alternate Range length (WU-P8-15)', () => {
  const rangeArray = (count: number): RuleNode => ({
    kind: 'array',
    items: Array.from({ length: count }, (_, index) => num(index % 2)),
  });
  const checkAltRange = (altTag: string, rangeLength: number): RuleViolation[] => {
    const state = createSpotColorRegistry();
    const altSpace: RuleNode = {
      kind: 'array',
      items: [
        name(altTag),
        dict({
          WhitePoint: { kind: 'array', items: [num(0.9505), num(1), num(1.089)] },
        }),
      ],
    };
    return checkDeviceNColorSpace(state, {
      names: ['SpotA'],
      attributes: dict({
        Colorants: dict({
          SpotA: { kind: 'array', items: [name('Separation'), name('SpotA'), name('DeviceCMYK'), fn(1)] },
        }),
      }),
      alternateSpace: altSpace,
      tintTransform: dict({
        FunctionType: num(4),
        Domain: { kind: 'array', items: [num(0), num(1)] },
        Range: rangeArray(rangeLength),
      }),
      location: `alt-${altTag}-${rangeLength}`,
    });
  };

  it('reports R-CS-DEVICEN when Lab/CalRGB Range has fewer than 6 elements', () => {
    for (const tag of ['Lab', 'CalRGB']) {
      const invalid = checkAltRange(tag, 4);
      expect(invalid.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('/Range length'))).toBe(true);
      const valid = checkAltRange(tag, 6);
      expect(valid.filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
    }
    const calGrayInvalid = checkAltRange('CalGray', 4);
    expect(calGrayInvalid.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('/Range length'))).toBe(true);
    const calGrayValid = checkAltRange('CalGray', 2);
    expect(calGrayValid.filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
  });
});

describe('spot-color-registry — ISO 32000-1 Table 72 Process Components (WU-10-07)', () => {
  it('rejects partial or reordered DeviceCMYK /Process /Components for plain DeviceN', () => {
    const partial = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan', 'SpotA'],
      attributes: dict({
        Colorants: dict({
          SpotA: { kind: 'array', items: [name('Separation'), name('SpotA'), name('DeviceCMYK'), fn(1)] },
        }),
        Process: dict({
          ColorSpace: name('DeviceCMYK'),
          Components: { kind: 'array', items: [name('Cyan')] },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'partial-process',
    });
    expect(partial.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('ISO 32000-1 §8.6.6.5 Table 72'))).toBe(true);

    const reordered = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan', 'SpotA'],
      attributes: dict({
        Colorants: dict({
          SpotA: { kind: 'array', items: [name('Separation'), name('SpotA'), name('DeviceCMYK'), fn(1)] },
        }),
        Process: dict({
          ColorSpace: name('DeviceCMYK'),
          Components: { kind: 'array', items: [name('Black'), name('Yellow'), name('Magenta'), name('Cyan')] },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'reordered-process',
    });
    expect(reordered.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('[/Cyan /Magenta /Yellow /Black]'))).toBe(true);
  });

  it('accepts DeviceGray/DeviceRGB standard process component lists and rejects wrong lengths/names', () => {
    const acceptProcessSpace = (node: RuleNode, loc: string): { valid: boolean; violations: RuleViolation[] } => ({
      valid: node.kind === 'name' && (node.value === 'DeviceGray' || node.value === 'DeviceRGB'),
      ...(node.kind !== 'name' ? { reason: `${loc} expected DeviceGray/DeviceRGB` } : {}),
      violations: [],
    });
    const grayOk = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Black'],
      attributes: dict({ Process: dict({ ColorSpace: name('DeviceGray'), Components: { kind: 'array', items: [name('Black')] } }) }),
      alternateSpace: name('DeviceCMYK'),
      location: 'gray-ok',
      evaluateProcessColorSpace: acceptProcessSpace,
    });
    expect(grayOk.filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
    const grayBad = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Cyan'],
      attributes: dict({ Process: dict({ ColorSpace: name('DeviceGray'), Components: { kind: 'array', items: [name('Gray'), name('Black')] } }) }),
      alternateSpace: name('DeviceCMYK'),
      location: 'gray-bad',
      evaluateProcessColorSpace: acceptProcessSpace,
    });
    expect(grayBad.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('/DeviceGray'))).toBe(true);
    const rgbBad = checkDeviceNColorSpace(createSpotColorRegistry(), {
      names: ['Red'],
      attributes: dict({ Process: dict({ ColorSpace: name('DeviceRGB'), Components: { kind: 'array', items: [name('Red'), name('Green')] } }) }),
      alternateSpace: name('DeviceCMYK'),
      location: 'rgb-bad',
      evaluateProcessColorSpace: acceptProcessSpace,
    });
    expect(rgbBad.some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('/DeviceRGB'))).toBe(true);
  });

  it('WU-10.1-06: allows third-party custom process names and rejects wrong counts/reordered standard names', () => {
    const mk = (components: string[], names: string[] = ['ProcessC', 'SpotA']) => checkDeviceNColorSpace(
      createSpotColorRegistry(),
      {
        names,
        attributes: dict({
          Colorants: dict({
            SpotA: { kind: 'array', items: [name('Separation'), name('SpotA'), name('DeviceCMYK'), fn(1)] },
          }),
          Process: dict({
            ColorSpace: name('DeviceCMYK'),
            Components: { kind: 'array', items: components.map((v) => name(v)) },
          }),
        }),
        alternateSpace: name('DeviceCMYK'),
        location: 'custom-process',
      },
    );

    expect(mk(['ProcessC', 'ProcessM', 'ProcessY', 'ProcessK'])).toEqual([]);
    expect(mk(['Cyan']).some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('Table 72'))).toBe(true);
    expect(
      mk(['Black', 'Yellow', 'Magenta', 'Cyan'], ['Cyan', 'SpotA'])
        .some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('[/Cyan /Magenta /Yellow /Black]')),
    ).toBe(true);
    // A process name appearing in DeviceN /Names must exist in /Components.
    expect(
      mk(['ProcessC', 'ProcessM', 'ProcessY', 'ProcessK'], ['Cyan', 'SpotA'])
        .some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('missing process colorant "Cyan"')),
    ).toBe(true);
  });

  it('WU-10.2-02: enforces standard DeviceRGB ordering symmetrically while allowing custom names', () => {
    const acceptRgb = (node: RuleNode, loc: string): { valid: boolean; violations: RuleViolation[] } => ({
      valid: node.kind === 'name' && node.value === 'DeviceRGB',
      ...(node.kind !== 'name' ? { reason: `${loc} expected DeviceRGB` } : {}),
      violations: [],
    });
    const checkRgb = (components: string[], names: string[] = ['Red']) => checkDeviceNColorSpace(createSpotColorRegistry(), {
      names,
      attributes: dict({
        Process: dict({
          ColorSpace: name('DeviceRGB'),
          Components: { kind: 'array', items: components.map((v) => name(v)) },
        }),
      }),
      alternateSpace: name('DeviceCMYK'),
      location: 'rgb-order',
      evaluateProcessColorSpace: acceptRgb,
    });

    expect(
      checkRgb(['Blue', 'Green', 'Red'])
        .some((v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('[/Red /Green /Blue]')),
    ).toBe(true);
    expect(checkRgb(['Red', 'Green', 'Blue']).filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
    expect(checkRgb(['R1', 'G1', 'B1'], ['R1']).filter((v) => v.ruleId === 'R-CS-DEVICEN')).toEqual([]);
  });
});
