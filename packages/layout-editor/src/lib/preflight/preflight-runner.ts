import type { DocumentData } from 'layout-element/react';
import { buildPreflightContext } from './preflight-context';
import type {
  PreflightIssue,
  PreflightProfileId,
  PreflightReport,
  PreflightRuleDefinition,
  PreflightRuleId,
  PreflightSeverity,
  RunPreflightOptions,
} from './preflight-types';
import { DEFAULT_PREFLIGHT_RULES } from './rules';

const SEVERITY_RANK: Readonly<Record<PreflightSeverity, number>> = {
  error: 0,
  warning: 1,
  info: 2,
};

/**
 * 활성 규칙 집합을 필터링한다.
 *
 * @param profileId - 실행 프로파일 ID
 * @param profileEnabledIds - 프로파일에 명시된 활성 규칙 ID 집합
 * @param options - 사용자 실행 옵션 (rules, additionalRules, disabledRuleIds, enabledRuleIds)
 * @returns 실행할 규칙 배열
 */
export const resolveActivePreflightRules = (
  profileId: PreflightProfileId,
  profileEnabledIds: ReadonlySet<PreflightRuleId> | undefined,
  options?: RunPreflightOptions,
): PreflightRuleDefinition[] => {
  const baseRules = options?.rules ?? DEFAULT_PREFLIGHT_RULES;
  const combined: PreflightRuleDefinition[] = [...baseRules];

  if (options?.additionalRules) {
    for (const extra of options.additionalRules) {
      const existingIdx = combined.findIndex((r) => r.id === extra.id);
      if (existingIdx >= 0) {
        combined[existingIdx] = extra;
      } else {
        combined.push(extra);
      }
    }
  }

  const disabledSet = new Set<PreflightRuleId>(options?.disabledRuleIds ?? []);
  const explicitEnabledSet =
    options?.enabledRuleIds !== undefined
      ? new Set<PreflightRuleId>(options.enabledRuleIds)
      : null;

  return combined.filter((rule) => {
    if (disabledSet.has(rule.id)) return false;
    if (explicitEnabledSet !== null) return explicitEnabledSet.has(rule.id);
    if (profileEnabledIds !== undefined) return profileEnabledIds.has(rule.id);
    return rule.profiles.includes(profileId);
  });
};

/**
 * 검출된 이슈 배열을 심각도(`error` → `warning` → `info`) → 페이지 번호 오름차순 → 규칙 ID 순으로 정렬한다.
 */
const sortPreflightIssues = (issues: PreflightIssue[]): PreflightIssue[] =>
  [...issues].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const pageA = a.pageNumber ?? 0;
    const pageB = b.pageNumber ?? 0;
    if (pageA !== pageB) return pageA - pageB;
    return a.id.localeCompare(b.id);
  });

/**
 * 문서 데이터에 대해 프리플라이트 검사를 실행하고 리포트를 반환한다.
 *
 * @param documentData - 검사할 문서 데이터
 * @param options - 프로파일, 임계값, 커스텀 규칙 추가/제거, 라이브 엔진 옵션
 * @returns 정렬 및 집계된 프리플라이트 리포트
 */
export const runPreflight = (
  documentData: DocumentData,
  options?: RunPreflightOptions,
): PreflightReport => {
  const ctx = buildPreflightContext(documentData, options);
  const activeRules = resolveActivePreflightRules(
    ctx.profile.id,
    ctx.profile.enabledRuleIds,
    options,
  );

  const rawIssues: PreflightIssue[] = [];
  for (const rule of activeRules) {
    const found = rule.evaluate(ctx);
    for (const issue of found) {
      rawIssues.push(issue);
    }
  }

  const issues = sortPreflightIssues(rawIssues);
  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;

  for (const issue of issues) {
    if (issue.severity === 'error') errorCount++;
    else if (issue.severity === 'warning') warningCount++;
    else infoCount++;
  }

  return {
    profileId: ctx.profile.id,
    timestamp: Date.now(),
    evaluatedRuleCount: activeRules.length,
    issues,
    counts: {
      error: errorCount,
      warning: warningCount,
      info: infoCount,
      total: issues.length,
    },
    passed: errorCount === 0,
  };
};
