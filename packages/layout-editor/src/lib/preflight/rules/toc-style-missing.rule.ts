import type {
  PreflightEvaluationContext,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';
import { findTextFrameLocationInContext } from './long-doc-location';

/** 목차 스타일이 삭제되어 자동 갱신이 불가능한 인스턴스를 경고한다 (U-3). */
export const tocStyleMissingRule: PreflightRuleDefinition = {
  id: 'toc-style-missing',
  category: 'document-reference',
  title: '목차 스타일 누락',
  description: '생성된 목차의 스타일 정의가 삭제되어 자동 갱신이 불가능합니다.',
  defaultSeverity: 'warning',
  profiles: ['dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const instances = ctx.documentData.tocInstances;
    if (!instances || instances.length === 0) return [];

    const styleIds = new Set((ctx.documentData.tocStyles ?? []).map((s) => s.id));
    const issues: PreflightIssue[] = [];
    for (const inst of instances) {
      if (styleIds.has(inst.tocStyleId)) continue;
      const tocStory = ctx.documentData.stories?.find((s) => s.id === inst.storyId);
      const loc = findTextFrameLocationInContext(ctx, tocStory?.textFrameIds?.[0]);
      issues.push({
        id: `toc-style-missing:${inst.id}`,
        ruleId: 'toc-style-missing',
        category: 'document-reference',
        severity: 'warning',
        title: '목차 스타일 누락',
        message: '생성된 목차의 스타일 정의가 삭제되어 자동 갱신이 불가능합니다.',
        pageId: loc.pageId,
        pageNumber: loc.pageNumber,
        frameId: loc.frameId,
        selectableFrameId: loc.frameId,
      });
    }
    return issues;
  },
};
