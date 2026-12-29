import { describe, expect, it } from 'vitest';
import type { CMYKColorSet, DocumentData, FrameData } from 'layout-element/react';
import { runPreflight } from '../preflight-runner';
import { computeSwatchTacPct, isRichBlackSwatch } from './color-rules';

const PT = 25.4 / 72;

const K100 = { c: 0, m: 0, y: 0, k: 255 };
const RegistrationBlack = { c: 255, m: 255, y: 255, k: 255 };
// TAC = (200+200+200+100)/255 * 100 ≈ 274.5%
const MediumRich = { c: 200, m: 200, y: 200, k: 100 };

const makeDoc = (frames: FrameData[], extra: Partial<DocumentData> = {}): DocumentData => ({
  width: 200,
  height: 200,
  columns: 4,
  gap: 4,
  paragraphStyle: { lineGap: 1.2, lineGapMode: 'ratio' },
  textStyle: { fontSize: 3.0, color: 'K100' },
  colors: { K100 },
  pages: [
    {
      id: 'p1',
      width: 200,
      height: 200,
      columns: 4,
      gap: 4,
      paragraphStyle: {},
      textStyle: {},
      children: frames,
    },
  ],
  ...extra,
});

const colorDoc = (colors: CMYKColorSet): Partial<DocumentData> => ({ colors });

describe('color-missing-swatch', () => {
  it('미등록 색상 키를 오류로 검출한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f1',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 50,
          height: 30,
          backgroundColor: 'UnknownSwatch',
        },
      ],
      colorDoc({ K100 }),
    );

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-missing-swatch'],
    });

    expect(report.issues.map((i) => i.ruleId)).toEqual(['color-missing-swatch']);
    expect(String(report.issues[0]?.details?.missingColors)).toContain('UnknownSwatch');
  });

  it('명명 스타일(basedOn 체인 포함)과 스레드 스토리 본문 색상도 검출한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f-named',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 60,
          height: 20,
          children: {
            type: 'text-frame',
            id: 'tf-named',
            styleName: 'BodyStyle',
            content: '명명스타일',
          },
        },
        {
          type: 'frame',
          id: 'f-story',
          position: 'absolute',
          left: 10,
          top: 40,
          width: 60,
          height: 20,
          children: {
            type: 'text-frame',
            id: 'tf-story',
            content: '',
          },
        },
      ],
      {
        ...colorDoc({ K100 }),
        styles: [
          { name: 'BaseStyle', type: 'paragraph', textStyle: { color: 'MissingBaseColor' } },
          {
            name: 'BodyStyle',
            type: 'paragraph',
            basedOn: 'BaseStyle',
            textStyle: { color: 'MissingBodyColor' },
          },
        ],
        stories: [
          {
            id: 's1',
            textFrameIds: ['tf-story'],
            content: [{ content: '스토리', textInlineStyle: { color: 'StoryColor' } }],
          },
        ],
      },
    );

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-missing-swatch'],
    });

    const missing = report.issues.flatMap((i) => String(i.details?.missingColors ?? '').split(', '));
    expect(missing).toContain('MissingBaseColor');
    expect(missing).toContain('MissingBodyColor');
    expect(missing).toContain('StoryColor');
  });

  it('표 셀 대각선(diagonalColor)의 미등록 색상을 검출한다', () => {
    const doc = makeDoc([
      {
        type: 'frame',
        id: 'f-table-diag',
        position: 'absolute',
        left: 10,
        top: 10,
        width: 60,
        height: 30,
        children: {
          type: 'table',
          id: 'tbl-diag',
          colWidths: [60],
          children: [
            {
              type: 'tr',
              id: 'tr-diag',
              height: 30,
              children: [
                {
                  type: 'td',
                  id: 'td-diag',
                  diagonals: ['tl-br'],
                  diagonalColor: 'UnknownDiagonal',
                  children: [],
                },
              ],
            },
          ],
        },
      },
    ]);

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-missing-swatch'],
    });

    const missing = report.issues.flatMap((i) => String(i.details?.missingColors ?? '').split(', '));
    expect(missing).toContain('UnknownDiagonal');
  });
});

describe('color-high-tac', () => {
  it('TAC 274.5%는 newspaper(240%)에서 경고하고 dtp(300%)에서 통과한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f-tac',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 50,
          height: 30,
          backgroundColor: 'MediumRich',
        },
      ],
      colorDoc({ K100, MediumRich }),
    );

    const newspaper = runPreflight(doc, {
      profileId: 'newspaper',
      enabledRuleIds: ['color-high-tac'],
    });
    expect(newspaper.issues.filter((i) => i.ruleId === 'color-high-tac').length).toBeGreaterThan(0);

    const dtp = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-high-tac'],
    });
    expect(dtp.issues.filter((i) => i.ruleId === 'color-high-tac')).toHaveLength(0);
  });

  it('TAC 400%는 newspaper와 dtp 모두에서 경고한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f-tac400',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 50,
          height: 30,
          backgroundColor: 'RegistrationBlack',
        },
      ],
      colorDoc({ K100, RegistrationBlack }),
    );

    for (const profileId of ['newspaper', 'dtp'] as const) {
      const report = runPreflight(doc, {
        profileId,
        enabledRuleIds: ['color-high-tac'],
      });
      expect(
        report.issues.filter((i) => i.ruleId === 'color-high-tac').length,
      ).toBeGreaterThan(0);
    }
  });

  it('스레드 스토리 본문에만 지정된 고 TAC 색상도 검출한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f-story-tac',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 60,
          height: 20,
          children: { type: 'text-frame', id: 'tf-story-tac', content: '' },
        },
      ],
      {
        ...colorDoc({ K100, RegistrationBlack }),
        stories: [
          {
            id: 's-tac',
            textFrameIds: ['tf-story-tac'],
            content: [{ content: '스토리', textInlineStyle: { color: 'RegistrationBlack' } }],
          },
        ],
      },
    );

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-high-tac'],
    });
    expect(report.issues.filter((i) => i.ruleId === 'color-high-tac').length).toBeGreaterThan(0);
  });
});

describe('color-rich-black-small-text', () => {
  it('9pt 소형 텍스트에 4도 검정을 사용하면 경고한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f-rb',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 80,
          height: 30,
          children: {
            type: 'text-frame',
            id: 'tf-rb',
            textStyle: { fontSize: 9 * PT, color: 'RegistrationBlack' },
            content: '소형검정텍스트',
          },
        },
      ],
      colorDoc({ K100, RegistrationBlack }),
    );

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-rich-black-small-text'],
    });
    expect(report.issues.filter((i) => i.ruleId === 'color-rich-black-small-text').length).toBeGreaterThan(0);
  });

  it('18pt 제목 또는 K100 단색 검정은 통과한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f-18pt',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 80,
          height: 30,
          children: {
            type: 'text-frame',
            id: 'tf-18pt',
            textStyle: { fontSize: 18 * PT, color: 'RegistrationBlack' },
            content: '제목',
          },
        },
        {
          type: 'frame',
          id: 'f-k100',
          position: 'absolute',
          left: 10,
          top: 50,
          width: 80,
          height: 30,
          children: {
            type: 'text-frame',
            id: 'tf-k100',
            textStyle: { fontSize: 9 * PT, color: 'K100' },
            content: 'K100검정',
          },
        },
      ],
      colorDoc({ K100, RegistrationBlack }),
    );

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-rich-black-small-text'],
    });
    expect(report.issues).toHaveLength(0);
  });
});

describe('color-hairline-stroke', () => {
  it('최소 두께 미만 테두리를 경고하고 충분한 두께는 통과한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f-thin',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 50,
          height: 30,
          borderTopWidth: 0.05,
          borderColor: 'K100',
        },
        {
          type: 'frame',
          id: 'f-thick',
          position: 'absolute',
          left: 10,
          top: 60,
          width: 50,
          height: 30,
          borderTopWidth: 0.5,
          borderColor: 'K100',
        },
      ],
      colorDoc({ K100 }),
    );

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-hairline-stroke'],
    });

    const frameIds = report.issues
      .filter((i) => i.ruleId === 'color-hairline-stroke')
      .map((i) => i.frameId);
    expect(frameIds).toEqual(['f-thin']);
  });

  it('표 셀 대각선(diagonalWidth)의 극세선을 검출한다', () => {
    const doc = makeDoc([
      {
        type: 'frame',
        id: 'f-table-diag',
        position: 'absolute',
        left: 10,
        top: 10,
        width: 60,
        height: 30,
        children: {
          type: 'table',
          id: 'tbl-diag',
          colWidths: [60],
          children: [
            {
              type: 'tr',
              id: 'tr-diag',
              height: 30,
              children: [
                {
                  type: 'td',
                  id: 'td-diag',
                  diagonals: ['tl-br'],
                  diagonalColor: 'K100',
                  diagonalWidth: 0.05,
                  children: [],
                },
              ],
            },
          ],
        },
      },
    ]);

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-hairline-stroke'],
    });

    const frameIds = report.issues
      .filter((i) => i.ruleId === 'color-hairline-stroke')
      .map((i) => i.frameId);
    expect(frameIds).toEqual(['f-table-diag']);
  });
});

describe('color-rgb-direct-value', () => {
  it('HEX/RGB 직접 색상값을 경고하고 CMYK 스와치는 통과한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f-rgb',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 50,
          height: 30,
          backgroundColor: '#FF0000',
        },
        {
          type: 'frame',
          id: 'f-cmyk',
          position: 'absolute',
          left: 10,
          top: 60,
          width: 50,
          height: 30,
          backgroundColor: 'K100',
        },
      ],
      colorDoc({ K100 }),
    );

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-rgb-direct-value'],
    });

    const frameIds = report.issues
      .filter((i) => i.ruleId === 'color-rgb-direct-value')
      .map((i) => i.frameId);
    expect(frameIds).toEqual(['f-rgb']);
  });

  it('스레드 스토리 본문에만 지정된 직접 RGB 색상도 검출한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f-story-rgb',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 60,
          height: 20,
          children: { type: 'text-frame', id: 'tf-story-rgb', content: '' },
        },
      ],
      {
        ...colorDoc({ K100 }),
        stories: [
          {
            id: 's-rgb',
            textFrameIds: ['tf-story-rgb'],
            content: [{ content: '스토리', textInlineStyle: { color: '#00FF00' } }],
          },
        ],
      },
    );

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-rgb-direct-value'],
    });
    expect(report.issues.filter((i) => i.ruleId === 'color-rgb-direct-value').length).toBeGreaterThan(0);
  });
});

describe('Patch 15 WU-P15-25: non-legacy swatch TAC and rich-black preflight checks (P1-H4)', () => {
  it('computes accurate TAC% and rich-black flags for Process Base, Spot, Tint, and Mixed-Ink', () => {
    const colors: CMYKColorSet = {
      ProcessHigh: {
        kind: 'base',
        colorType: 'process',
        colorModel: 'cmyk',
        cmyk: { c: 255, m: 255, y: 255, k: 128 },
      },
      ProcessTint50: { kind: 'tint', parentName: 'ProcessHigh', tint: 50 },
      SpotBase: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 255, m: 255, y: 255, k: 255 },
        spotName: 'PANTONE 185 C',
      },
      MixedHeavy: {
        kind: 'mixed-ink',
        components: [
          { name: 'Cyan', type: 'process', tint: 100 },
          { name: 'Magenta', type: 'process', tint: 100 },
          { name: 'Yellow', type: 'process', tint: 100 },
          { name: 'SpotBase', type: 'spot', tint: 100 },
        ],
      },
    };

    expect(computeSwatchTacPct('ProcessHigh', colors)).toBeCloseTo(350.2, 1);
    expect(computeSwatchTacPct('ProcessTint50', colors)).toBeCloseTo(175.1, 1);
    expect(computeSwatchTacPct('SpotBase', colors)).toBe(100);
    expect(computeSwatchTacPct('MixedHeavy', colors)).toBe(400);

    expect(isRichBlackSwatch('ProcessHigh', colors)).toBe(true);
    expect(isRichBlackSwatch('SpotBase', colors)).toBe(false);
    expect(isRichBlackSwatch('MixedHeavy', colors)).toBe(true);
  });

  it('propagates tintFactor through nested tints and mixed-ink tints (WU-P15.1-06 / P15-M3)', () => {
    const colors: CMYKColorSet = {
      RichBlack: {
        kind: 'base',
        colorType: 'process',
        colorModel: 'cmyk',
        cmyk: { c: 200, m: 200, y: 200, k: 255 },
      },
      Tint1_100: { kind: 'tint', parentName: 'RichBlack', tint: 100 },
      Tint2_5: { kind: 'tint', parentName: 'Tint1_100', tint: 5 },
      Tint1_90: { kind: 'tint', parentName: 'RichBlack', tint: 90 },
      Tint2_90: { kind: 'tint', parentName: 'Tint1_90', tint: 90 },
      SpotA: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 255, k: 0 },
        spotName: 'PANTONE 185 C',
      },
      MixedCS: {
        kind: 'mixed-ink',
        components: [
          { name: 'Cyan', type: 'process', tint: 100 },
          { name: 'SpotA', type: 'spot', tint: 100 },
        ],
      },
      MixedTint5: { kind: 'tint', parentName: 'MixedCS', tint: 5 },
      MixedTint50: { kind: 'tint', parentName: 'MixedCS', tint: 50 },
    };

    expect(isRichBlackSwatch('Tint2_5', colors)).toBe(false);
    expect(isRichBlackSwatch('Tint2_90', colors)).toBe(true);
    expect(isRichBlackSwatch('MixedTint5', colors)).toBe(false);
    // WU-P16-16 (T3-L2): non-black 2-plate mixed ink (Cyan + Spot) is NOT rich black
    expect(isRichBlackSwatch('MixedTint50', colors)).toBe(false);

    const blackMixed: CMYKColorSet = {
      ...colors,
      RichBlackMix: {
        kind: 'mixed-ink',
        components: [
          { name: 'Black', type: 'process', tint: 100 },
          { name: 'Cyan', type: 'process', tint: 40 },
          { name: 'SpotA', type: 'spot', tint: 20 },
        ],
      },
    };
    expect(isRichBlackSwatch('RichBlackMix', blackMixed)).toBe(true);
  });

  it('seeds system swatches in preflight context so [Paper]/[Black]/[Registration] do not emit color-missing-swatch (WU-P16-16 / T3-H2)', () => {
    const doc = makeDoc(
      [
        {
          id: 'tf-sys',
          x: 10,
          y: 10,
          width: 80,
          height: 20,
          children: {
            type: 'text',
            content: [{ content: '시스템 스와치', textInlineStyle: { color: '[Black]' } }],
          },
          backgroundColor: '[Paper]',
        } as unknown as FrameData,
      ],
      { colors: { UserRed: { c: 0, m: 255, y: 255, k: 0 } } },
    );
    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['color-missing-swatch'],
    });
    expect(report.issues).toEqual([]);
  });
});
