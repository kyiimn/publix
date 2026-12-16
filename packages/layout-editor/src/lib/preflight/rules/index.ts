export * from './text-rules';
export * from './image-rules';
export * from './color-rules';
export * from './page-layout-rules';
export * from './document-reference-rules';
export * from './cross-ref-status.rule';
export * from './toc-out-of-date.rule';
export * from './toc-style-missing.rule';
export * from './index-out-of-date.rule';
export * from './footnote-overset.rule';

import { COLOR_PREFLIGHT_RULES } from './color-rules';
import { crossRefOutOfDateRule, crossRefUnresolvedRule } from './cross-ref-status.rule';
import { tocOutOfDateRule } from './toc-out-of-date.rule';
import { tocStyleMissingRule } from './toc-style-missing.rule';
import { indexOutOfDateRule } from './index-out-of-date.rule';
import { footnoteOversetRule } from './footnote-overset.rule';
import { DOCUMENT_REFERENCE_PREFLIGHT_RULES } from './document-reference-rules';
import { IMAGE_PREFLIGHT_RULES } from './image-rules';
import { PAGE_LAYOUT_PREFLIGHT_RULES } from './page-layout-rules';
import { TEXT_PREFLIGHT_RULES } from './text-rules';
import type { PreflightRuleDefinition, PreflightRuleId } from '../preflight-types';

/**
 * 기본 내장 프리플라이트 규칙 35종 전체 레지스트리.
 *
 * 새로운 검사 항목을 추가하거나 제거할 때는 각 카테고리 모듈 또는
 * `runPreflight(doc, { rules, additionalRules, disabledRuleIds })` 옵션으로 제어한다.
 */
export const DEFAULT_PREFLIGHT_RULES: readonly PreflightRuleDefinition[] = [
  ...TEXT_PREFLIGHT_RULES,
  ...IMAGE_PREFLIGHT_RULES,
  ...COLOR_PREFLIGHT_RULES,
  ...PAGE_LAYOUT_PREFLIGHT_RULES,
  ...DOCUMENT_REFERENCE_PREFLIGHT_RULES,
  crossRefUnresolvedRule,
  crossRefOutOfDateRule,
  tocOutOfDateRule,
  tocStyleMissingRule,
  indexOutOfDateRule,
  footnoteOversetRule,
];

/** 규칙 ID → 규칙 정의 빠른 조회 맵 */
export const PREFLIGHT_RULES_BY_ID: ReadonlyMap<PreflightRuleId, PreflightRuleDefinition> =
  new Map(DEFAULT_PREFLIGHT_RULES.map((rule) => [rule.id, rule]));
