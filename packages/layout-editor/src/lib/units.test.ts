/**
 * 조판 단위 변환 순수 함수 테스트.
 *
 * 변환 공식은 `RULES.md#units` 기준:
 * 1 Q = 1 H = 0.25 mm, 1 pt = 25.4/72 mm, 1 Em = 32 U.
 *
 * 부동소수 비교는 `toBeCloseTo`를 사용한다 (왕복 안정성은 오차 1e-9 이내).
 */
import { describe, it, expect } from 'vitest';
import { DEFAULT_SHORTCUT_METRIC_STEPS } from 'layout-element/react';
import {
  MM_PER_Q,
  MM_PER_H,
  MM_PER_PT,
  U_PER_EM,
  getUnitLabel,
  convertFontSizeToUi,
  convertFontSizeToStyle,
  convertLineGapToUi,
  convertLineGapToStyle,
  convertLetterSpacingToUi,
  convertLetterSpacingToStyle,
  getShortcutMetricSteps,
} from './units';

const FS = 4; // 기준 글자크기 4mm (신문 본문 표준)

describe('단위 정의 상수', () => {
  it('1 Q = 0.25 mm', () => {
    expect(MM_PER_Q).toBe(0.25);
  });

  it('1 H = 0.25 mm', () => {
    expect(MM_PER_H).toBe(0.25);
  });

  it('1 pt ≈ 0.35278 mm (1 pt ≈ 1.411 Q와 정합)', () => {
    expect(MM_PER_PT).toBeCloseTo(25.4 / 72, 10);
    expect(MM_PER_PT / MM_PER_Q).toBeCloseTo(1.4111, 3);
  });

  it('1 Em = 32 U', () => {
    expect(U_PER_EM).toBe(32);
  });
});

describe('getUnitLabel', () => {
  it('모든 단위의 레이블을 반환한다', () => {
    expect(getUnitLabel('Q')).toBe('Q');
    expect(getUnitLabel('pt')).toBe('pt');
    expect(getUnitLabel('mm')).toBe('mm');
    expect(getUnitLabel('H')).toBe('H');
    expect(getUnitLabel('percent')).toBe('%');
    expect(getUnitLabel('U')).toBe('U');
  });
});

describe('글자크기 변환 (엔진 mm ↔ UI)', () => {
  it('Style→UI: 4mm → 16Q', () => {
    expect(convertFontSizeToUi(4, 'Q')).toBeCloseTo(16, 10);
  });

  it('Style→UI: 4mm → 약 11.34pt', () => {
    expect(convertFontSizeToUi(4, 'pt')).toBeCloseTo(4 / MM_PER_PT, 10);
  });

  it('Style→UI: mm 단위는 항등', () => {
    expect(convertFontSizeToUi(4, 'mm')).toBe(4);
  });

  it('UI→Style: 16Q → 4mm', () => {
    expect(convertFontSizeToStyle(16, 'Q')).toBeCloseTo(4, 10);
  });

  it('UI→Style: 12pt → 약 4.233mm', () => {
    expect(convertFontSizeToStyle(12, 'pt')).toBeCloseTo(12 * MM_PER_PT, 10);
  });

  it('UI→Style: mm 단위는 항등', () => {
    expect(convertFontSizeToStyle(3.7, 'mm')).toBe(3.7);
  });

  it('왕복 안정성: UI→Style→UI가 원값을 복원한다 (전 단위)', () => {
    for (const unit of ['Q', 'pt', 'mm'] as const) {
      const uiValue = 13.37;
      const roundTrip = convertFontSizeToUi(convertFontSizeToStyle(uiValue, unit), unit);
      expect(roundTrip).toBeCloseTo(uiValue, 9);
    }
  });
});

describe('행간 변환 (엔진 lineGap+mode ↔ UI)', () => {
  describe('Style→UI — 동일 도메인', () => {
    it('ratio + percent: {1.25, ratio} → 125%', () => {
      expect(convertLineGapToUi(1.25, 'ratio', FS, 'percent')).toBeCloseTo(125, 10);
    });

    it('fixed + H: {6, fixed} → 24H', () => {
      expect(convertLineGapToUi(6, 'fixed', FS, 'H')).toBeCloseTo(24, 10);
    });

    it('fixed + pt: {6, fixed} → 약 17.01pt', () => {
      expect(convertLineGapToUi(6, 'fixed', FS, 'pt')).toBeCloseTo(6 / MM_PER_PT, 10);
    });

    it('fixed + mm: {6, fixed} → 6mm', () => {
      expect(convertLineGapToUi(6, 'fixed', FS, 'mm')).toBe(6);
    });
  });

  describe('Style→UI — 크로스 도메인 (fontSize 경유)', () => {
    it('ratio 스타일 + H 업체: {1.5, ratio} + fs 4mm → 24H', () => {
      expect(convertLineGapToUi(1.5, 'ratio', FS, 'H')).toBeCloseTo(24, 10);
    });

    it('ratio 스타일 + mm 업체: {1.5, ratio} + fs 4mm → 6mm', () => {
      expect(convertLineGapToUi(1.5, 'ratio', FS, 'mm')).toBeCloseTo(6, 10);
    });

    it('fixed 스타일 + percent 업체: {6, fixed} + fs 4mm → 150%', () => {
      expect(convertLineGapToUi(6, 'fixed', FS, 'percent')).toBeCloseTo(150, 10);
    });

    it('fixed-min 스타일 표시: {6, fixed-min} → mm 취급 6mm', () => {
      expect(convertLineGapToUi(6, 'fixed-min', FS, 'mm')).toBe(6);
      expect(convertLineGapToUi(6, 'fixed-min', FS, 'H')).toBeCloseTo(24, 10);
    });
  });

  describe('UI→Style — 모드는 단위가 결정', () => {
    it('H 입력 → {mm값, fixed}', () => {
      expect(convertLineGapToStyle(24, 'H')).toEqual({ lineGap: 6, lineGapMode: 'fixed' });
    });

    it('pt 입력 → {mm값, fixed}', () => {
      expect(convertLineGapToStyle(12, 'pt')).toEqual({
        lineGap: 12 * MM_PER_PT,
        lineGapMode: 'fixed',
      });
    });

    it('mm 입력 → {원값, fixed}', () => {
      expect(convertLineGapToStyle(6, 'mm')).toEqual({ lineGap: 6, lineGapMode: 'fixed' });
    });

    it('percent 입력 → {배율, ratio}', () => {
      expect(convertLineGapToStyle(150, 'percent')).toEqual({ lineGap: 1.5, lineGapMode: 'ratio' });
    });

    it("결과 mode는 절대 'fixed-min'이 아니다", () => {
      for (const unit of ['H', 'pt', 'mm', 'percent'] as const) {
        expect(convertLineGapToStyle(10, unit).lineGapMode).not.toBe('fixed-min');
      }
    });
  });

  describe('왕복 안정성', () => {
    it('동일 도메인 UI→Style→UI가 원값을 복원한다 (전 단위)', () => {
      const cases = [
        { ui: 150, unit: 'percent' as const, mode: 'ratio' as const, fs: FS },
        { ui: 24, unit: 'H' as const, mode: 'fixed' as const, fs: FS },
        { ui: 12, unit: 'pt' as const, mode: 'fixed' as const, fs: FS },
        { ui: 6, unit: 'mm' as const, mode: 'fixed' as const, fs: FS },
      ];
      for (const { ui, unit, mode, fs } of cases) {
        const style = convertLineGapToStyle(ui, unit);
        const roundTrip = convertLineGapToUi(style.lineGap, style.lineGapMode, fs, unit);
        expect(roundTrip).toBeCloseTo(ui, 9);
        expect(style.lineGapMode).toBe(mode);
      }
    });
  });
});

describe('자간 변환 (엔진 em ↔ UI)', () => {
  it('Style→UI: 1em → 32U', () => {
    expect(convertLetterSpacingToUi(1, 'U')).toBe(32);
  });

  it('Style→UI: -0.1em → -10%', () => {
    expect(convertLetterSpacingToUi(-0.1, 'percent')).toBeCloseTo(-10, 10);
  });

  it('UI→Style: 32U → 1em', () => {
    expect(convertLetterSpacingToStyle(32, 'U')).toBe(1);
  });

  it('UI→Style: -10% → -0.1em', () => {
    expect(convertLetterSpacingToStyle(-10, 'percent')).toBeCloseTo(-0.1, 10);
  });

  it('왕복 안정성: UI→Style→UI가 원값을 복원한다 (전 단위)', () => {
    for (const unit of ['U', 'percent'] as const) {
      const uiValue = -3.2;
      const roundTrip = convertLetterSpacingToUi(convertLetterSpacingToStyle(uiValue, unit), unit);
      expect(roundTrip).toBeCloseTo(uiValue, 9);
    }
  });
});
describe('getShortcutMetricSteps (단축키/±버튼 증감량)', () => {
  it('Q 업체: fontSize step = 1Q (0.25mm)', () => {
    const steps = getShortcutMetricSteps({ fontSize: 'Q', lineGap: 'percent', letterSpacing: 'percent' });
    expect(steps.fontSize).toBeCloseTo(MM_PER_Q, 12);
  });

  it('pt 업체: fontSize step = 0.5pt (≈0.17639mm)', () => {
    const steps = getShortcutMetricSteps({ fontSize: 'pt', lineGap: 'percent', letterSpacing: 'percent' });
    expect(steps.fontSize).toBeCloseTo(MM_PER_PT / 2, 12);
  });

  it('mm 업체: fontSize step = 엔진 기본값(0.1mm)', () => {
    const steps = getShortcutMetricSteps({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
    expect(steps.fontSize).toBe(DEFAULT_SHORTCUT_METRIC_STEPS.fontSize);
    expect(steps.fontSize).toBe(0.1);
  });

  it('U 업체: letterSpacing step = 1U (0.03125em)', () => {
    const steps = getShortcutMetricSteps({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'U' });
    expect(steps.letterSpacing).toBeCloseTo(1 / U_PER_EM, 12);
  });

  it('% 업체: letterSpacing step = 엔진 기본값(0.01em = 1%)', () => {
    const steps = getShortcutMetricSteps({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
    expect(steps.letterSpacing).toBe(DEFAULT_SHORTCUT_METRIC_STEPS.letterSpacing);
    expect(steps.letterSpacing).toBe(0.01);
  });

  it('장평·공백비율은 단위 무관 엔진 기본값 고정 (항상 % 표시)', () => {
    for (const fontSize of ['Q', 'pt', 'mm'] as const) {
      const steps = getShortcutMetricSteps({ fontSize, lineGap: 'percent', letterSpacing: 'U' });
      expect(steps.widthRatio).toBe(DEFAULT_SHORTCUT_METRIC_STEPS.widthRatio);
      expect(steps.spaceRatio).toBe(DEFAULT_SHORTCUT_METRIC_STEPS.spaceRatio);
    }
  });

  it('표시값 정합성: step을 표시 단위로 환산하면 정확히 1', () => {
    const qSteps = getShortcutMetricSteps({ fontSize: 'Q', lineGap: 'percent', letterSpacing: 'percent' });
    expect(convertFontSizeToUi(qSteps.fontSize, 'Q')).toBeCloseTo(1, 12);

    const ptSteps = getShortcutMetricSteps({ fontSize: 'pt', lineGap: 'percent', letterSpacing: 'percent' });
    expect(convertFontSizeToUi(ptSteps.fontSize, 'pt')).toBeCloseTo(0.5, 12);

    const uSteps = getShortcutMetricSteps({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'U' });
    expect(convertLetterSpacingToUi(uSteps.letterSpacing, 'U')).toBeCloseTo(1, 12);
  });

  it('최초 미설정 상태(폴백 mm/%/%)의 증감량은 엔진 기본값과 완전히 동일하다', () => {
    // UnitContext가 404/오류 폴백으로 사용하는 기본 단위 세트와 동일 구성
    const defaultSteps = getShortcutMetricSteps({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
    expect(defaultSteps).toEqual(DEFAULT_SHORTCUT_METRIC_STEPS);
  });
});
