import { computeDocumentNoteNumbers, type DocumentData, TableEngine, TextFrameEngine } from 'layout-element/react';
import type {
  PreflightEvaluationContext,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';

type OversetNoteSource = {
  frameId: string | null;
  pageId: string | null;
  pageNumber: number | null;
};

/**
 * 각주·미주 미배치/미정의 경고 검사.
 *
 * InDesign 계약: 분할 각주의 정상 이월(후속 체인 프레임이 존재)은 오버셋이 아니다.
 * 이 체인에서 회수되지 않는 분할 잔여, 참조는 있으나 본문 정의·배치가 없는 각주,
 * 미주 스토리에 배치 프레임이 없는 경우만 경고한다.
 */
export const footnoteOversetRule: PreflightRuleDefinition = {
  id: 'footnote-overset',
  category: 'document-reference',
  title: '미배치 각주·미주',
  description:
    '본문에서 참조되었으나 본문 정의가 없거나, 분할 잔여가 체인 어디에도 회수되지 않은 각주와 미주 스토리의 배치 프레임 부재를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const doc = ctx.documentData;
    const issues: PreflightIssue[] = [];
    const numbers = computeDocumentNoteNumbers(doc, ctx.documentEngine ?? undefined);
    const definedFootnoteIds = new Set((doc.footnotes ?? []).map((f) => f.id));
    const placeableFootnoteIds = new Set<string>();
    const oversetNotes = new Map<string, OversetNoteSource>();
    const nextFrameByFrameId = new Map<string, string>();
    for (const story of doc.stories ?? []) {
      const ids = story.textFrameIds ?? [];
      for (let i = 0; i < ids.length - 1; i++) {
        const cur = ids[i];
        const next = ids[i + 1];
        if (cur !== undefined && next !== undefined) {
          nextFrameByFrameId.set(cur, next);
        }
      }
    }

    for (const id of numbers.orderedFootnoteIds) {
      if (definedFootnoteIds.has(id)) continue;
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

    for (const entry of ctx.frames) {
      const ch = entry.frameEngine.contentElement;
      if (!(ch instanceof TextFrameEngine)) continue;
      const frameId = entry.frameData.id ?? null;
      const nextFrameId = frameId !== null ? nextFrameByFrameId.get(frameId) : undefined;
      for (const area of ch.footnoteAreaResults) {
        for (const blk of area.blocks) {
          placeableFootnoteIds.add(blk.footnoteId);
        }
        const carry = area.carryOverOut;
        if (carry !== undefined && nextFrameId === undefined) {
          oversetNotes.set(carry.footnoteId, {
            frameId,
            pageId: entry.pageId || null,
            pageNumber: entry.pageNumber,
          });
        }
      }
    }

    // 표 스토리 조각 프레임 하단 각주 스트림(플랜 rev2 NF3/WU-F8).
    // 조각 프레임의 `TableEngine.tableFootnoteArea` 블록은 배치 각주로 수집하고,
    // `TableFragmentPartition.carryOverUnplaced`(잔여 미회수)는 "분할 잔여 미회수"
    // 로 검출한다 — 셀 밴드 모델과 동일한 검출 표면을 스트림 소유권으로 유지한다.
    // 배치 블록(분할 정반)이 있어도 잔여는 체인 어디에도 회수되지 않으므로 placement로
    // 억제하지 않는다 — 텍스트 프레임 경로(블록 + 체인 끝 carryOverOut)와 동일 의미론.
    const pageByFrameId = new Map<string, { pageId: string | null; pageNumber: number | null }>();
    for (const entry of ctx.frames) {
      const id = entry.frameData.id;
      if (id === null || id === undefined || id === '') continue;
      pageByFrameId.set(id, { pageId: entry.pageId || null, pageNumber: entry.pageNumber });
    }
    for (const entry of ctx.frames) {
      const ch = entry.frameEngine.contentElement;
      if (!(ch instanceof TableEngine)) continue;
      for (const blk of ch.tableFootnoteArea?.result.blocks ?? []) {
        placeableFootnoteIds.add(blk.footnoteId);
      }
    }
    for (const result of ctx.documentEngine.tableStoryResults ?? []) {
      for (const fragment of result.fragments) {
        // WU-F8 다중 carry — 잔여 미회수는 noteId 목록으로 노출된다.
        for (const unplacedId of fragment.carryOverUnplaced?.footnoteIds ?? []) {
          if (!definedFootnoteIds.has(unplacedId)) continue;
          const frameId = result.frameIds[fragment.frameIndex] ?? null;
          const page = frameId !== null ? pageByFrameId.get(frameId) : undefined;
          issues.push({
            id: `footnote-overset:stream-carry:${result.storyId ?? frameId ?? unplacedId}:${unplacedId}`,
            ruleId: 'footnote-overset',
            category: 'document-reference',
            severity: 'warning',
            title: '각주 오버셋',
            message: `표 스토리에서 분할된 각주(${unplacedId})의 잔여 본문이 어느 조각 프레임에도 배치되지 않았습니다.`,
            pageId: page?.pageId ?? null,
            pageNumber: page?.pageNumber ?? null,
            frameId,
            selectableFrameId: frameId,
          });
        }
      }
    }

    for (const id of numbers.orderedFootnoteIds) {
      if (!definedFootnoteIds.has(id)) continue;
      if (placeableFootnoteIds.has(id)) continue;
      const noteNum = numbers.footnotes.get(id);
      const page = noteNum ? doc.pages?.[noteNum.pageIndex] : undefined;
      issues.push({
        id: `footnote-overset:unplaced:${id}`,
        ruleId: 'footnote-overset',
        category: 'document-reference',
        severity: 'warning',
        title: '미배치 각주',
        message: `본문 각주 참조(${id})의 각주 본문이 어느 프레임에도 배치되지 않았습니다.`,
        pageId: page?.id ?? null,
        pageNumber: noteNum ? (page?.pageNumber ?? noteNum.pageIndex + 1) : null,
        frameId: null,
        selectableFrameId: null,
      });
    }

    for (const [noteId, source] of oversetNotes) {
      const frameId = source.frameId;
      issues.push({
        id: `footnote-overset:carry:${frameId ?? noteId}`,
        ruleId: 'footnote-overset',
        category: 'document-reference',
        severity: 'warning',
        title: '각주 오버셋',
        message: `분할된 각주(${noteId})의 잔여 본문이 체인의 어느 프레임에도 배치되지 않았습니다.`,
        pageId: source.pageId,
        pageNumber: source.pageNumber,
        frameId,
        selectableFrameId: frameId,
      });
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
