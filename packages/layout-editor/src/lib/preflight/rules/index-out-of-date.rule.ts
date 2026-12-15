import { areStructuredValuesEqual } from 'layout-element/engine';
import { buildIndexStoryPayload } from 'layout-element/react';
import type {
  PreflightEvaluationContext,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';
import { findTextFrameLocationInContext } from './long-doc-location';

/**
 * 만료된 색인(Index) 경고 검사.
 */
export const indexOutOfDateRule: PreflightRuleDefinition = {
  id: 'index-out-of-date',
  category: 'document-reference',
  title: '만료된 색인',
  description: '색인 마커 또는 페이지 번호 변경 후 색인 스토리가 갱신되지 않았는지 검사합니다.',
  defaultSeverity: 'warning',
  profiles: ['dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const opts = ctx.documentData.indexOptions;
    const indexStories = (ctx.documentData.stories ?? []).filter((s) => s.role === 'index');
    if (indexStories.length === 0 || !opts) return [];

    const expected = buildIndexStoryPayload(
      ctx.documentData,
      opts,
      ctx.documentEngine ?? undefined,
    );
    const expectedShape = { content: expected.content, paragraphs: expected.paragraphs };

    const issues: PreflightIssue[] = [];
    for (const indexStory of indexStories) {
      if (
        areStructuredValuesEqual(
          { content: indexStory.content ?? '', paragraphs: indexStory.paragraphs ?? [] },
          expectedShape,
        )
      ) {
        continue;
      }
      const loc = findTextFrameLocationInContext(ctx, indexStory.textFrameIds?.[0]);
      issues.push({
        id: `index-out-of-date:${indexStory.id ?? 'story-index'}`,
        ruleId: 'index-out-of-date',
        category: 'document-reference',
        severity: 'warning',
        title: '갱신 필요한 색인',
        message: '색인 마커 또는 페이지가 변경되었습니다. 색인 생성/갱신을 다시 실행하세요.',
        pageId: loc.pageId,
        pageNumber: loc.pageNumber,
        frameId: loc.frameId,
        selectableFrameId: loc.frameId,
      });
    }
    return issues;
  },
};
