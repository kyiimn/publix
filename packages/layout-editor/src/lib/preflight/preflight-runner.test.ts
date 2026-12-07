import { describe, expect, it } from 'vitest';
import type { DocumentData } from 'layout-element/react';
import {
  DEFAULT_PREFLIGHT_RULES,
  PREFLIGHT_RULES_BY_ID,
  runPreflight,
  type PreflightRuleDefinition,
} from './index';

const buildCleanDoc = (): DocumentData => ({
  width: 200,
  height: 280,
  columns: 4,
  gap: 4,
  paragraphStyle: { lineGap: 1.4, lineGapMode: 'ratio' },
  textStyle: { fontSize: 3.5, fontFamily: 'NotoSans', color: 'K100' },
  colors: {
    K100: { c: 0, m: 0, y: 0, k: 255 },
  },
  pages: [
    {
      id: 'p1',
      width: 200,
      height: 280,
      columns: 4,
      gap: 4,
      paddingTop: 10,
      paddingRight: 10,
      paddingBottom: 10,
      paddingLeft: 10,
      paragraphStyle: {},
      textStyle: {},
      children: [
        {
          type: 'frame',
          id: 'f1',
          position: 'static',
          left: 0,
          top: 0,
          width: 2,
          height: 5,
          children: {
            type: 'text-frame',
            id: 'tf1',
            content: '정상 텍스트',
          },
        },
      ],
    },
  ],
});

describe('preflight-runner & DEFAULT_PREFLIGHT_RULES', () => {
  it('registers all 29 unique builtin rules in DEFAULT_PREFLIGHT_RULES', () => {
    expect(DEFAULT_PREFLIGHT_RULES).toHaveLength(29);
    expect(PREFLIGHT_RULES_BY_ID.size).toBe(29);
  });

  it('passes with 0 issues on a clean document across all 3 profiles', () => {
    const doc = buildCleanDoc();
    for (const profileId of ['newspaper', 'dtp', 'web'] as const) {
      const report = runPreflight(doc, {
        profileId,
        registeredFontFamilies: ['NotoSans'],
      });
      expect(report.passed).toBe(true);
      expect(report.counts.total).toBe(0);
    }
  });

  it('filters profile-specific rules according to newspaper vs dtp vs web', () => {
    const doc = buildCleanDoc();
    const newspaperReport = runPreflight(doc, { profileId: 'newspaper' });
    const dtpReport = runPreflight(doc, { profileId: 'dtp' });
    const webReport = runPreflight(doc, { profileId: 'web' });

    // newspaper has 25 rules (excludes 4 dtp-only rules: layout-insufficient-bleed, layout-safe-margin-violation, doc-mixed-page-sizes, doc-page-number-anomaly)
    expect(newspaperReport.evaluatedRuleCount).toBe(25);
    // dtp has 28 rules (excludes 1 newspaper-only rule: layout-newspaper-column-grid-mismatch)
    expect(dtpReport.evaluatedRuleCount).toBe(28);
    // web has 19 rules
    expect(webReport.evaluatedRuleCount).toBe(19);
  });

  it('supports adding custom rules via additionalRules and disabling rules via disabledRuleIds', () => {
    const doc = buildCleanDoc();
    const customRule: PreflightRuleDefinition = {
      id: 'custom-house-rule',
      category: 'document-reference',
      title: '사내 커스텀 규칙',
      description: '커스텀 규칙 테스트',
      defaultSeverity: 'warning',
      profiles: ['dtp'],
      evaluate: () => [
        {
          id: 'custom-house-rule:doc',
          ruleId: 'custom-house-rule',
          category: 'document-reference',
          severity: 'warning',
          title: '커스텀 경고 검출',
          message: '플러그형 규칙이 정상 동작합니다.',
          pageId: 'p1',
          pageNumber: 1,
          frameId: 'f1',
          selectableFrameId: 'f1',
        },
      ],
    };

    const withCustom = runPreflight(doc, {
      profileId: 'dtp',
      registeredFontFamilies: ['NotoSans'],
      additionalRules: [customRule],
    });
    expect(withCustom.issues).toHaveLength(1);
    expect(withCustom.issues[0]?.ruleId).toBe('custom-house-rule');

    const withDisabled = runPreflight(doc, {
      profileId: 'dtp',
      registeredFontFamilies: ['NotoSans'],
      additionalRules: [customRule],
      disabledRuleIds: ['custom-house-rule'],
    });
    expect(withDisabled.issues).toHaveLength(0);
  });
});
