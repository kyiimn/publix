import { evaluateCrossReference } from 'layout-element/react';
import type {
  PreflightEvaluationContext,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';
import { findCrossRefLocationInContext } from './long-doc-location';

/**
 * 미해결 상호 참조 검사 (error).
 */
export const crossRefUnresolvedRule: PreflightRuleDefinition = {
  id: 'cross-ref-unresolved',
  category: 'document-reference',
  title: '미해결 상호 참조',
  description: '대상이 삭제되거나 누락된 상호 참조(error)를 검출합니다.',
  defaultSeverity: 'error',
  profiles: ['dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const xrefs = ctx.documentData.crossReferences;
    if (!xrefs || xrefs.length === 0) return [];

    const issues: PreflightIssue[] = [];
    for (const xref of xrefs) {
      const ev = evaluateCrossReference(ctx.documentData, xref, ctx.documentEngine ?? undefined);
      if (ev.status === 'unresolved') {
        const loc = findCrossRefLocationInContext(ctx, xref.id);
        issues.push({
          id: `cross-ref-unresolved:${xref.id}`,
          ruleId: 'cross-ref-unresolved',
          category: 'document-reference',
          severity: 'error',
          title: '미해결 상호 참조',
          message: `상호 참조("${xref.lastResolvedText || xref.id}")의 대상 문단 또는 텍스트 앵커를 찾을 수 없습니다.`,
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

/**
 * 만료된 상호 참조 검사 (warning).
 */
export const crossRefOutOfDateRule: PreflightRuleDefinition = {
  id: 'cross-ref-out-of-date',
  category: 'document-reference',
  title: '갱신 필요한 상호 참조',
  description: '대상 내용이나 페이지 번호가 변경되어 갱신이 필요한 상호 참조(warning)를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const xrefs = ctx.documentData.crossReferences;
    if (!xrefs || xrefs.length === 0) return [];

    const issues: PreflightIssue[] = [];
    for (const xref of xrefs) {
      const ev = evaluateCrossReference(ctx.documentData, xref, ctx.documentEngine ?? undefined);
      if (ev.status === 'outOfDate') {
        const loc = findCrossRefLocationInContext(ctx, xref.id);
        issues.push({
          id: `cross-ref-out-of-date:${xref.id}`,
          ruleId: 'cross-ref-out-of-date',
          category: 'document-reference',
          severity: 'warning',
          title: '갱신 필요한 상호 참조',
          message: `상호 참조("${xref.lastResolvedText}")가 최신 내용("${ev.text}")과 다릅니다. 모두 갱신을 실행하세요.`,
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
