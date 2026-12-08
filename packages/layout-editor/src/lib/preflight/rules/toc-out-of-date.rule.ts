import { isTocOutOfDate } from 'layout-element/react';
import type {
  PreflightEvaluationContext,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';
import { findTextFrameLocationInContext } from './long-doc-location';

/**
 * 만료된 자동 목차(TOC) 경고 검사.
 */
export const tocOutOfDateRule: PreflightRuleDefinition = {
  id: 'toc-out-of-date',
  category: 'document-reference',
  title: '만료된 자동 목차',
  description: '문서 제목 또는 페이지 변경 후 자동 목차가 갱신되지 않았는지 검사합니다.',
  defaultSeverity: 'warning',
  profiles: ['dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const instances = ctx.documentData.tocInstances;
    if (!instances || instances.length === 0) return [];

    const issues: PreflightIssue[] = [];
    for (const inst of instances) {
      if (isTocOutOfDate(ctx.documentData, inst, ctx.documentEngine ?? undefined)) {
        const style = ctx.documentData.tocStyles?.find((s) => s.id === inst.tocStyleId);
        const tocStory = ctx.documentData.stories?.find((s) => s.id === inst.storyId);
        const loc = findTextFrameLocationInContext(ctx, tocStory?.textFrameIds?.[0]);
        issues.push({
          id: `toc-out-of-date:${inst.id}`,
          ruleId: 'toc-out-of-date',
          category: 'document-reference',
          severity: 'warning',
          title: '갱신 필요한 목차',
          message: `목차 "${style?.name ?? inst.tocStyleId}"이(가) 최신 문서 내용과 다릅니다. 목차 업데이트를 실행하세요.`,
          pageId: loc.pageId,
          pageNumber: loc.pageNumber,
          frameId: loc.frameId,
          selectableFrameId: loc.frameId,
        });
      }
    }
    return issues;
  },
};
