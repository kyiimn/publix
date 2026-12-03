import {
  type NamedStyleDefinition,
} from 'layout-element/react';
import { formatPreflightTargetLabel } from '../preflight-context';
import { isTextFrameChild } from './content-guards';
import type {
  PreflightEvaluationContext,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';

/**
 * 25. 깨진 스타일 참조 (Dangling Style)
 */
export const refDanglingStyleRule: PreflightRuleDefinition = {
  id: 'ref-dangling-style',
  category: 'document-reference',
  title: '깨진 문단·문자 스타일 참조',
  description: '존재하지 않는 문단 스타일(styleName), 문자 스타일(characterStyleName), 또는 기반 스타일(basedOn) 참조를 검출합니다.',
  defaultSeverity: 'error',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];
    const styles: readonly NamedStyleDefinition[] = ctx.documentData.styles ?? [];

    const allStylesByName = ctx.stylesByName;
    const paragraphStyleNames = new Set<string>();
    const characterStyleNames = new Set<string>();

    for (const style of styles) {
      if (style.type === 'character') {
        characterStyleNames.add(style.name);
      } else {
        paragraphStyleNames.add(style.name);
      }
    }

    // 1) 스타일 정의 자체의 basedOn 누락 또는 순환 참조 검사
    for (const style of styles) {
      if (!style.basedOn) continue;
      if (!allStylesByName.has(style.basedOn)) {
        issues.push({
          id: `ref-dangling-style:basedOn:doc:${style.name}`,
          ruleId: 'ref-dangling-style',
          category: 'document-reference',
          severity: 'error',
          title: `스타일 '${style.name}'의 기반 스타일('${style.basedOn}') 누락`,
          message: `명명 스타일 '${style.name}'이(가) 존재하지 않는 기반 스타일 '${style.basedOn}'을(를) 상속하고 있습니다.`,
          pageId: null,
          pageNumber: null,
          frameId: null,
          selectableFrameId: null,
          targetLabel: `스타일 정의 (${style.name})`,
          details: {
            styleName: style.name,
            missingBasedOn: style.basedOn,
          },
        });
        continue;
      }

      const visited = new Set<string>([style.name]);
      let curr: string | undefined = style.basedOn;
      while (curr) {
        if (visited.has(curr)) {
          issues.push({
            id: `ref-dangling-style:cycle:doc:${style.name}`,
            ruleId: 'ref-dangling-style',
            category: 'document-reference',
            severity: 'error',
            title: `스타일 '${style.name}' 순환 상속 감지`,
            message: `명명 스타일 '${style.name}'의 basedOn 상속 체인에 순환 참조가 존재합니다.`,
            pageId: null,
            pageNumber: null,
            frameId: null,
            selectableFrameId: null,
            targetLabel: `스타일 정의 (${style.name})`,
            details: {
              styleName: style.name,
              cycleTarget: curr,
            },
          });
          break;
        }
        visited.add(curr);
        curr = allStylesByName.get(curr)?.basedOn;
      }
    }

    // 1b) 문단 스타일의 nextStyle 누락 검사 (질문 ↔ 답변 같은 순환 참조는 유효하므로 허용)
    for (const style of styles) {
      if (style.type === 'character' || !style.nextStyle) continue;
      if (!paragraphStyleNames.has(style.nextStyle)) {
        issues.push({
          id: `ref-dangling-style:nextStyle:doc:${style.name}`,
          ruleId: 'ref-dangling-style',
          category: 'document-reference',
          severity: 'error',
          title: `스타일 '${style.name}'의 다음 스타일('${style.nextStyle}') 누락`,
          message: `명명 스타일 '${style.name}'이(가) 존재하지 않는 다음 스타일 '${style.nextStyle}'을(를) 참조하고 있습니다.`,
          pageId: null,
          pageNumber: null,
          frameId: null,
          selectableFrameId: null,
          targetLabel: `스타일 정의 (${style.name})`,
          details: {
            styleName: style.name,
            missingNextStyle: style.nextStyle,
          },
        });
      }
    }

    // 2) 프레임 / 텍스트 프레임 / 문단 블록 / 인라인 런의 스타일 참조 검사
    const storyByTextFrameId = ctx.storyByTextFrameId;

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const missingParagraphStyles = new Set<string>();
      const missingCharacterStyles = new Set<string>();

      const checkParagraphStyle = (name: string | undefined): void => {
        if (!name) return;
        const trimmed = name.trim();
        if (trimmed.length > 0 && !paragraphStyleNames.has(trimmed)) {
          missingParagraphStyles.add(trimmed);
        }
      };

      const checkCharacterStyle = (name: string | undefined): void => {
        if (!name) return;
        const trimmed = name.trim();
        if (trimmed.length > 0 && !characterStyleNames.has(trimmed)) {
          missingCharacterStyles.add(trimmed);
        }
      };

      if (isTextFrameChild(entry.frameData.children)) {
        const tf = entry.frameData.children;
        checkParagraphStyle(tf.styleName);
        for (const block of tf.paragraphs ?? []) {
          checkParagraphStyle(block.styleName);
        }
        if (Array.isArray(tf.content)) {
          for (const run of tf.content) {
            if (typeof run !== 'string') {
              checkCharacterStyle(run.characterStyleName);
            }
          }
        }

        const story = tf.id ? storyByTextFrameId.get(tf.id) : undefined;
        if (story) {
          for (const block of story.paragraphs ?? []) {
            checkParagraphStyle(block.styleName);
          }
          if (Array.isArray(story.content)) {
            for (const run of story.content) {
              if (typeof run !== 'string') {
                checkCharacterStyle(run.characterStyleName);
              }
            }
          }
        }
      }

      if (missingParagraphStyles.size === 0 && missingCharacterStyles.size === 0) {
        continue;
      }

      const allMissing = [...missingParagraphStyles, ...missingCharacterStyles];
      const frameId = entry.frameData.id ?? '';
      issues.push({
        id: `ref-dangling-style:${entry.pageId}:${frameId}`,
        ruleId: 'ref-dangling-style',
        category: 'document-reference',
        severity: 'error',
        title: `삭제·미등록 스타일 참조 (${allMissing.join(', ')})`,
        message: `문서에 존재하지 않는 스타일 [${allMissing.join(', ')}]을(를) 참조하고 있습니다. 스타일을 재지정하거나 오버라이드를 정리하세요.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          missingParagraphStyles: [...missingParagraphStyles].join(', '),
          missingCharacterStyles: [...missingCharacterStyles].join(', '),
        },
      });
    }

    return issues;
  },
};

/**
 * 26. 깨진 마스터 페이지 참조 (Dangling Master)
 */
export const refDanglingMasterRule: PreflightRuleDefinition = {
  id: 'ref-dangling-master',
  category: 'document-reference',
  title: '깨진 마스터 페이지 참조',
  description: '존재하지 않는 마스터 페이지 ID(masterId, defaultMasterId, basedOnMasterId) 또는 마스터 순환 상속을 검출합니다.',
  defaultSeverity: 'error',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];
    const masters = ctx.rawDocumentData.masters ?? ctx.documentData.masters ?? [];
    const masterById = new Map(masters.map((m) => [m.id, m]));

    const defaultMasterId =
      ctx.rawDocumentData.defaultMasterId ?? ctx.documentData.defaultMasterId;
    if (defaultMasterId && !masterById.has(defaultMasterId)) {
      issues.push({
        id: `ref-dangling-master:defaultMasterId:${defaultMasterId}`,
        ruleId: 'ref-dangling-master',
        category: 'document-reference',
        severity: 'error',
        title: `깨진 기본 마스터 참조 (${defaultMasterId})`,
        message: `문서의 기본 마스터(defaultMasterId: '${defaultMasterId}')가 마스터 목록에 존재하지 않습니다.`,
        pageId: null,
        pageNumber: null,
        frameId: null,
        selectableFrameId: null,
        targetLabel: '문서 기본 마스터',
        details: {
          missingMasterId: defaultMasterId,
        },
      });
    }

    for (const master of masters) {
      if (!master.basedOnMasterId) continue;
      if (!masterById.has(master.basedOnMasterId)) {
        issues.push({
          id: `ref-dangling-master:basedOn:${master.id}`,
          ruleId: 'ref-dangling-master',
          category: 'document-reference',
          severity: 'error',
          title: `마스터 '${master.prefix}-${master.name}'의 부모 마스터 누락`,
          message: `마스터 '${master.prefix}-${master.name}'이(가) 존재하지 않는 부모 마스터('${master.basedOnMasterId}')를 참조합니다.`,
          pageId: null,
          pageNumber: null,
          frameId: null,
          selectableFrameId: null,
          targetLabel: `마스터 ${master.prefix}-${master.name}`,
          details: {
            masterId: master.id,
            missingBasedOnMasterId: master.basedOnMasterId,
          },
        });
        continue;
      }

      const visited = new Set<string>([master.id]);
      let curr: string | undefined = master.basedOnMasterId;
      while (curr) {
        if (visited.has(curr)) {
          issues.push({
            id: `ref-dangling-master:cycle:${master.id}`,
            ruleId: 'ref-dangling-master',
            category: 'document-reference',
            severity: 'error',
            title: `마스터 '${master.prefix}-${master.name}' 순환 상속 감지`,
            message: `마스터 '${master.prefix}-${master.name}'의 basedOnMasterId 상속 체인에 순환 참조가 존재합니다.`,
            pageId: null,
            pageNumber: null,
            frameId: null,
            selectableFrameId: null,
            targetLabel: `마스터 ${master.prefix}-${master.name}`,
            details: {
              masterId: master.id,
              cycleTarget: curr,
            },
          });
          break;
        }
        visited.add(curr);
        curr = masterById.get(curr)?.basedOnMasterId;
      }
    }

    const rawPages = ctx.rawDocumentData.pages ?? [];
    for (const pageEntry of ctx.pages) {
      const rawPage = rawPages[pageEntry.pageIndex];
      const masterId = rawPage?.masterId ?? pageEntry.pageData.masterId;
      if (masterId && !masterById.has(masterId)) {
        issues.push({
          id: `ref-dangling-master:page:${pageEntry.pageId}:${masterId}`,
          ruleId: 'ref-dangling-master',
          category: 'document-reference',
          severity: 'error',
          title: `${pageEntry.pageNumber}면 깨진 마스터 참조 (${masterId})`,
          message: `${pageEntry.pageNumber}면에 지정된 마스터('${masterId}')가 삭제되었거나 존재하지 않습니다.`,
          pageId: pageEntry.pageId,
          pageNumber: pageEntry.pageNumber,
          frameId: null,
          selectableFrameId: null,
          targetLabel: `${pageEntry.pageNumber}면`,
          details: {
            missingMasterId: masterId,
          },
        });
      }
    }

    return issues;
  },
};

/**
 * 27. 페이지 규격·방향 혼재 (Mixed Page Sizes)
 */
export const docMixedPageSizesRule: PreflightRuleDefinition = {
  id: 'doc-mixed-page-sizes',
  category: 'document-reference',
  title: '문서 내 페이지 규격·방향 혼재',
  description: '문서 기본 규격과 크기가 다른 페이지가 섞여 있는 경우 제본·인쇄 확인을 위해 안내합니다.',
  defaultSeverity: 'info',
  profiles: ['dtp'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    if (ctx.pages.length < 2) return [];

    const firstPage = ctx.pages[0]!;
    const baseWidth = ctx.documentData.width > 0 ? ctx.documentData.width : firstPage.pageData.width;
    const baseHeight =
      ctx.documentData.height > 0 ? ctx.documentData.height : firstPage.pageData.height;

    const issues: PreflightIssue[] = [];

    for (const pageEntry of ctx.pages) {
      const w = pageEntry.pageData.width;
      const h = pageEntry.pageData.height;
      if (Math.abs(w - baseWidth) <= 0.1 && Math.abs(h - baseHeight) <= 0.1) {
        continue;
      }

      issues.push({
        id: `doc-mixed-page-sizes:${pageEntry.pageId}`,
        ruleId: 'doc-mixed-page-sizes',
        category: 'document-reference',
        severity: 'info',
        title: `${pageEntry.pageNumber}면 페이지 규격 상이 (${w}×${h}mm vs 기본 ${baseWidth}×${baseHeight}mm)`,
        message: `${pageEntry.pageNumber}면의 크기(${w}×${h}mm)가 문서 기본 규격(${baseWidth}×${baseHeight}mm)과 다릅니다.`,
        pageId: pageEntry.pageId,
        pageNumber: pageEntry.pageNumber,
        frameId: null,
        selectableFrameId: null,
        targetLabel: `${pageEntry.pageNumber}면`,
        details: {
          pageWidthMm: w,
          pageHeightMm: h,
          baseWidthMm: baseWidth,
          baseHeightMm: baseHeight,
        },
      });
    }

    return issues;
  },
};

/**
 * 28. 페이지 번호 중복 또는 누락(Gap)
 */
export const docPageNumberAnomalyRule: PreflightRuleDefinition = {
  id: 'doc-page-number-anomaly',
  category: 'document-reference',
  title: '페이지 번호 중복 또는 누락(Gap)',
  description: '고정(explicit) 페이지 번호 지정으로 인해 문서 내 페이지 번호가 중복되거나 불연속(건너뜀·역전)인 구간을 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['dtp'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    if (ctx.pages.length < 2) return [];

    const issues: PreflightIssue[] = [];

    // 1) 중복: raw 입력에서 동일한 명시적 pageNumber가 여러 페이지에 부여된 경우.
    //    resolvePageEffectiveNumbers는 중복을 앞 페이지 우선으로 재배정하므로,
    //    유효 번호(ctx.pages.pageNumber)만으로는 중복을 관측할 수 없다.
    const rawPages = ctx.rawDocumentData.pages ?? [];
    const duplicateIndicesByRawNumber = new Map<number, number[]>();
    for (let i = 0; i < rawPages.length; i++) {
      const explicit = rawPages[i]?.pageNumber;
      if (explicit === undefined) continue;
      const list = duplicateIndicesByRawNumber.get(explicit) ?? [];
      list.push(i);
      duplicateIndicesByRawNumber.set(explicit, list);
    }

    for (const [num, indices] of duplicateIndicesByRawNumber) {
      if (indices.length < 2) continue;
      for (let k = 1; k < indices.length; k++) {
        const pageEntry = ctx.pages[indices[k]!];
        if (!pageEntry) continue;
        issues.push({
          id: `doc-page-number-anomaly:dup:${pageEntry.pageId}:${num}`,
          ruleId: 'doc-page-number-anomaly',
          category: 'document-reference',
          severity: 'warning',
          title: `페이지 번호 중복 (${num}면)`,
          message: `페이지 번호 ${num}면이 문서 내에서 ${indices.length}회 중복 사용되었습니다.`,
          pageId: pageEntry.pageId,
          pageNumber: pageEntry.pageNumber,
          frameId: null,
          selectableFrameId: null,
          targetLabel: `${num}면 (${pageEntry.pageIndex + 1}번째 페이지)`,
          details: {
            anomalyKind: 'duplicate',
            pageNumber: num,
            duplicateCount: indices.length,
          },
        });
      }
    }

    // 2) 누락(Gap): 연속된 두 유효 번호가 불연속인 경우.
    for (let i = 1; i < ctx.pages.length; i++) {
      const pageEntry = ctx.pages[i]!;
      const num = pageEntry.pageNumber;
      const prevNum = ctx.pages[i - 1]!.pageNumber;
      if (num === prevNum + 1) continue;

      issues.push({
        id: `doc-page-number-anomaly:gap:${pageEntry.pageId}:${prevNum}-${num}`,
        ruleId: 'doc-page-number-anomaly',
        category: 'document-reference',
        severity: 'warning',
        title: `페이지 번호 불연속 (${prevNum}면 → ${num}면)`,
        message: `이전 페이지(${prevNum}면)와 현재 페이지(${num}면) 사이에 페이지 번호 누락 또는 역전이 있습니다.`,
        pageId: pageEntry.pageId,
        pageNumber: num,
        frameId: null,
        selectableFrameId: null,
        targetLabel: `${num}면`,
        details: {
          anomalyKind: 'gap',
          previousPageNumber: prevNum,
          currentPageNumber: num,
        },
      });
    }

    return issues;
  },
};

/** 카테고리 E 문서 무결성 및 참조 규칙 전체 배열 (4종) */
export const DOCUMENT_REFERENCE_PREFLIGHT_RULES: readonly PreflightRuleDefinition[] = [
  refDanglingStyleRule,
  refDanglingMasterRule,
  docMixedPageSizesRule,
  docPageNumberAnomalyRule,
];
