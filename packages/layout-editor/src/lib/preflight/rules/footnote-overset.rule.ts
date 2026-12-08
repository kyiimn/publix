import { computeDocumentNoteNumbers, TextFrameEngine } from 'layout-element/react';
import type {
  PreflightEvaluationContext,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';

/**
 * 미배치 각주·미주(오버셋) 경고 검사.
 */
export const footnoteOversetRule: PreflightRuleDefinition = {
  id: 'footnote-overset',
  category: 'document-reference',
  title: '미배치 각주·미주',
  description: '본문에서 참조되었으나 본문 정의가 없거나 미주/분할 각주가 프레임에 완전히 배치되지 않은 항목을 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const doc = ctx.documentData;
    const issues: PreflightIssue[] = [];
    const numbers = computeDocumentNoteNumbers(doc, ctx.documentEngine ?? undefined);

    const fnIds = new Set((doc.footnotes ?? []).map((f) => f.id));
    for (const id of numbers.orderedFootnoteIds) {
      if (!fnIds.has(id)) {
        const noteNum = numbers.footnotes.get(id);
        const page = noteNum ? doc.pages?.[noteNum.pageIndex] : undefined;
        issues.push({
          id: `footnote-overset:missing:${id}`,
          ruleId: 'footnote-overset',
          category: 'document-reference',
          severity: 'warning',
          title: '미정의 각주 참조',
          message: `본문에 각주 참조(${id})가 있으나 각주 본문 정의가 누락되었습니다.`,
          pageId: page?.id ?? null,
          pageNumber: noteNum ? (page?.pageNumber ?? noteNum.pageIndex + 1) : null,
          frameId: null,
          selectableFrameId: null,
        });
      }
    }

    for (const entry of ctx.frames) {
      const ch = entry.frameEngine.contentElement;
      if (ch instanceof TextFrameEngine) {
        const fnAreas = ch.footnoteAreaResults;
        const lastArea = fnAreas[fnAreas.length - 1];
        const hasCarry = Boolean(lastArea?.carryOverOut);
        const hasDroppedOscillating = fnAreas.some((a) => a.droppedOscillatingLine);
        if (hasCarry || hasDroppedOscillating) {
          const frameId = entry.frameData.id ?? null;
          const noteId = lastArea?.carryOverOut?.footnoteId ?? 'overflow';
          issues.push({
            id: `footnote-overset:carry:${frameId ?? entry.pageIndex}`,
            ruleId: 'footnote-overset',
            category: 'document-reference',
            severity: 'warning',
            title: '각주 오버셋',
            message: `프레임 내 각주(${noteId})가 넘쳐 완전히 배치되지 않았습니다.`,
            pageId: entry.pageId || null,
            pageNumber: entry.pageNumber,
            frameId,
            selectableFrameId: frameId,
          });
        }
      }
    }

    if ((doc.endnotes?.length ?? 0) > 0) {
      const endnoteStories = (doc.stories ?? []).filter((s) => s.role === 'endnote');
      if (endnoteStories.length === 0 || endnoteStories.some((s) => (s.textFrameIds?.length ?? 0) === 0)) {
        issues.push({
          id: 'footnote-overset:endnote-unplaced',
          ruleId: 'footnote-overset',
          category: 'document-reference',
          severity: 'warning',
          title: '미배치 미주',
          message: '문서에 미주가 있으나 배치된 미주 텍스트 프레임이 없습니다.',
          pageId: null,
          pageNumber: null,
          frameId: null,
          selectableFrameId: null,
        });
      }
    }

    return issues;
  },
};
