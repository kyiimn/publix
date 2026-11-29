import {
  TextFrameEngine,
  type TextInlineData,
} from 'layout-element/react';
import {
  extractFrameCharacterBoxes,
  formatPreflightTargetLabel,
} from '../preflight-context';
import { isTextFrameChild } from './content-guards';
import { PREFLIGHT_MM_TO_PT } from '../preflight-profiles';
import type {
  PreflightEvaluationContext,
  PreflightFrameEntry,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';

type TrimBoxRect = {
  pageNumber: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
};

const SUPPORTED_VARIABLE_NAMES: ReadonlySet<string> = new Set([
  'pageNumber',
  'pageCount',
  'sectionName',
]);

const extractRawTextString = (
  content: string | (string | TextInlineData)[] | undefined,
): string => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((run) => (typeof run === 'string' ? run : run.content)).join('');
};

const hasFrameVisualStyle = (entry: PreflightFrameEntry): boolean => {
  const d = entry.frameData;
  if (d.backgroundColor && d.backgroundColor.trim().length > 0) return true;
  const widths = [
    d.borderTopWidth ?? 0,
    d.borderRightWidth ?? 0,
    d.borderBottomWidth ?? 0,
    d.borderLeftWidth ?? 0,
  ];
  return widths.some((w) => w > 0);
};

/**
 * 1. 텍스트 넘침 (Overset Text)
 */
export const textOversetRule: PreflightRuleDefinition = {
  id: 'text-overset',
  category: 'text',
  title: '텍스트 넘침 (Overset Text)',
  description: '프레임 또는 스레드 체인 마지막 프레임에 다 들어가지 못하고 넘친 텍스트를 검출합니다.',
  defaultSeverity: 'error',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];
    const stories = ctx.documentData.stories ?? [];
    const threadedTextFrameIds = new Set<string>();
    const entryByTextFrameId = new Map<
      string,
      { entry: PreflightFrameEntry; engine: TextFrameEngine }
    >();

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      // 표 셀 내부 오버플로는 table-cell-issue에서 셀 라벨과 함께 보고한다.
      if (entry.tableContext !== undefined) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;
      const tfId =
        content.id ??
        (isTextFrameChild(entry.frameData.children) ? entry.frameData.children.id : undefined) ??
        entry.frameData.id;
      if (tfId) {
        entryByTextFrameId.set(tfId, { entry, engine: content });
      }
    }

    for (const story of stories) {
      const ids = story.textFrameIds ?? [];
      for (const id of ids) threadedTextFrameIds.add(id);

      let tailFound: { tfId: string; entry: PreflightFrameEntry; engine: TextFrameEngine } | null =
        null;
      for (let i = ids.length - 1; i >= 0; i--) {
        const tfId = ids[i];
        if (!tfId) continue;
        const matched = entryByTextFrameId.get(tfId);
        if (matched) {
          tailFound = { tfId, ...matched };
          break;
        }
      }

      if (tailFound && tailFound.engine.hasOverflow) {
        const overflowChars = tailFound.engine.overflow;
        const frameId = tailFound.entry.frameData.id ?? tailFound.tfId;
        const storyId = story.id ?? tailFound.tfId;
        issues.push({
          id: `text-overset:${tailFound.entry.pageId}:${frameId}:${storyId}`,
          ruleId: 'text-overset',
          category: 'text',
          severity: 'error',
          title: `스레드 텍스트 넘침 (${overflowChars}자)`,
          message: `스레드 체인 마지막 프레임에서 텍스트 ${overflowChars}자가 넘쳐 출력되지 않습니다. 프레임을 확장하거나 후속 프레임을 연결하세요.`,
          pageId: tailFound.entry.pageId,
          pageNumber: tailFound.entry.pageNumber,
          frameId,
          selectableFrameId: tailFound.entry.selectableFrameId || frameId,
          contentId: tailFound.tfId,
          targetLabel: formatPreflightTargetLabel(tailFound.entry),
          details: {
            overflowChars,
            storyId,
            isThreaded: true,
          },
        });
      }
    }

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      if (entry.tableContext !== undefined) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;

      const tfId =
        content.id ??
        (isTextFrameChild(entry.frameData.children) ? entry.frameData.children.id : undefined) ??
        entry.frameData.id ??
        '';
      if (threadedTextFrameIds.has(tfId) || content.isThreadtextFrame) continue;

      if (content.hasOverflow) {
        const overflowChars = content.overflow;
        const frameId = entry.frameData.id ?? tfId;
        issues.push({
          id: `text-overset:${entry.pageId}:${frameId}`,
          ruleId: 'text-overset',
          category: 'text',
          severity: 'error',
          title: `텍스트 넘침 (${overflowChars}자)`,
          message: `프레임 영역을 초과하여 ${overflowChars}자의 텍스트가 잘렸습니다. 프레임 크기를 늘리거나 글자 크기를 조정하세요.`,
          pageId: entry.pageId,
          pageNumber: entry.pageNumber,
          frameId,
          selectableFrameId: entry.selectableFrameId || frameId,
          ...(tfId.length > 0 && { contentId: tfId }),
          targetLabel: formatPreflightTargetLabel(entry),
          details: {
            overflowChars,
            isThreaded: false,
          },
        });
      }
    }

    return issues;
  },
};

/**
 * 2. `pages` 출력 모드 잘림 영역 텍스트
 */
export const textClippedPagesModeRule: PreflightRuleDefinition = {
  id: 'text-clipped-pages-mode',
  category: 'text',
  title: '단면(pages) 출력 모드 잘림 영역 텍스트',
  description:
    'pages 출력 모드에서 페이지 재단선(TrimBox) 바깥(도련·대지) 또는 면 간 분할 경계·도련 거터에 걸쳐 잘려나가는 글자를 검출합니다.',
  defaultSeverity: 'error',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    if ((ctx.documentData.outputMode ?? 'pages') !== 'pages') {
      return [];
    }

    const eps = ctx.thresholds.trimClipEpsilonMm;
    const issues: PreflightIssue[] = [];
    const pagesData = ctx.pages.map((p) => p.pageData);

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;

      const charBoxes = extractFrameCharacterBoxes(entry.frameEngine, content);
      if (charBoxes.length === 0) continue;

      const trimBoxes: TrimBoxRect[] = [];
      const resolution = entry.crossPageResolution;
      if (resolution && resolution.pageIndices.length > 0) {
        for (let j = 0; j < resolution.pageIndices.length; j++) {
          const targetIdx = resolution.pageIndices[j];
          const offsetX = resolution.offsets[j];
          const targetPage = targetIdx !== undefined ? pagesData[targetIdx] : undefined;
          if (!targetPage || offsetX === undefined) continue;
          trimBoxes.push({
            pageNumber: resolution.pageNumbers[j] ?? entry.pageNumber,
            left: offsetX,
            top: 0,
            right: offsetX + targetPage.width,
            bottom: targetPage.height,
          });
        }
      }

      if (trimBoxes.length === 0) {
        trimBoxes.push({
          pageNumber: entry.pageNumber,
          left: 0,
          top: 0,
          right: entry.pageData.width,
          bottom: entry.pageData.height,
        });
      }

      const firstLeft = trimBoxes[0]!.left;
      const lastRight = trimBoxes[trimBoxes.length - 1]!.right;
      const maxBottom = Math.max(...trimBoxes.map((b) => b.bottom));

      let seamClippedCount = 0;
      let outerClippedCount = 0;
      const clippedChars: string[] = [];

      for (const box of charBoxes) {
        const containedInSinglePage = trimBoxes.some(
          (trim) =>
            box.minX >= trim.left - eps &&
            box.maxX <= trim.right + eps &&
            box.minY >= trim.top - eps &&
            box.maxY <= trim.bottom + eps,
        );

        if (containedInSinglePage) continue;

        if (clippedChars.length < 12) {
          clippedChars.push(box.char);
        }

        const withinSpanOuterBounds =
          trimBoxes.length > 1 &&
          box.minX >= firstLeft - eps &&
          box.maxX <= lastRight + eps &&
          box.minY >= -eps &&
          box.maxY <= maxBottom + eps;

        if (withinSpanOuterBounds) {
          seamClippedCount++;
        } else {
          outerClippedCount++;
        }
      }

      const totalClipped = seamClippedCount + outerClippedCount;
      if (totalClipped === 0) continue;

      const sample = clippedChars.join('');
      const frameId = entry.frameData.id ?? '';
      let title: string;
      let reasonMsg: string;
      if (seamClippedCount > 0 && outerClippedCount > 0) {
        title = `재단선 및 면 경계 텍스트 잘림 (${totalClipped}자)`;
        reasonMsg = `면 간 분할 경계(또는 도련 거터)에 ${seamClippedCount}자, 외곽 재단선 바깥에 ${outerClippedCount}자가 걸쳐 있습니다.`;
      } else if (seamClippedCount > 0) {
        title = `면 경계/도련 거터 텍스트 잘림 (${seamClippedCount}자)`;
        reasonMsg = `단면(pages) 출력 모드에서 인접 면 사이의 분할 재단선 또는 도련 거터 영역에 글자(${seamClippedCount}자)가 걸쳐 인쇄 시 잘려나갑니다.`;
      } else {
        title = `페이지 재단선(Trim) 바깥 텍스트 잘림 (${outerClippedCount}자)`;
        reasonMsg = `페이지 재단선(TrimBox) 바깥 도련 또는 대지 영역으로 글자(${outerClippedCount}자)가 벗어나 인쇄·재단 시 잘려나갑니다.`;
      }

      issues.push({
        id: `text-clipped-pages-mode:${entry.pageId}:${frameId}`,
        ruleId: 'text-clipped-pages-mode',
        category: 'text',
        severity: 'error',
        title,
        message: `${reasonMsg} (잘리는 글자: "${sample}")`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        ...(content.id !== undefined && { contentId: content.id }),
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          clippedCharCount: totalClipped,
          seamClippedCount,
          outerClippedCount,
          clippedSample: sample,
        },
      });
    }

    return issues;
  },
};

/**
 * 3. `spreads` 출력 모드 외곽 잘림 텍스트
 */
export const textClippedSpreadsModeRule: PreflightRuleDefinition = {
  id: 'text-clipped-spreads-mode',
  category: 'text',
  title: '펼침면(spreads) 출력 모드 외곽 잘림 텍스트',
  description:
    'spreads 출력 모드에서 스프레드 내부 접힘 경계는 허용하되, 스프레드 바깥쪽 재단선(TrimBox)을 벗어나는 글자를 검출합니다.',
  defaultSeverity: 'error',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    if (ctx.documentData.outputMode !== 'spreads') {
      return [];
    }

    const eps = ctx.thresholds.trimClipEpsilonMm;
    const issues: PreflightIssue[] = [];
    const pageEntryByIndex = new Map(ctx.pages.map((p) => [p.pageIndex, p]));

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;

      const charBoxes = extractFrameCharacterBoxes(entry.frameEngine, content);
      if (charBoxes.length === 0) continue;

      const pageEntry = pageEntryByIndex.get(entry.pageIndex);
      const ownerRowEntry = pageEntry?.rowEntry ?? null;
      const rowPeers = pageEntry?.rowPeers ?? [];

      let spreadLeft = 0;
      let spreadRight = entry.pageData.width;
      let spreadBottom = entry.pageData.height;

      if (ownerRowEntry && rowPeers.length > 0) {
        const firstPeer = rowPeers[0]!;
        const lastPeer = rowPeers[rowPeers.length - 1]!;
        spreadLeft = firstPeer.leftMm - ownerRowEntry.leftMm;
        spreadRight = lastPeer.leftMm - ownerRowEntry.leftMm + lastPeer.widthMm;
        spreadBottom = Math.max(...rowPeers.map((peer) => peer.heightMm));
      }

      let outerClippedCount = 0;
      const clippedChars: string[] = [];

      for (const box of charBoxes) {
        const insideSpreadTrim =
          box.minX >= spreadLeft - eps &&
          box.maxX <= spreadRight + eps &&
          box.minY >= -eps &&
          box.maxY <= spreadBottom + eps;

        if (!insideSpreadTrim) {
          outerClippedCount++;
          if (clippedChars.length < 12) {
            clippedChars.push(box.char);
          }
        }
      }

      if (outerClippedCount === 0) continue;

      const sample = clippedChars.join('');
      const frameId = entry.frameData.id ?? '';
      issues.push({
        id: `text-clipped-spreads-mode:${entry.pageId}:${frameId}`,
        ruleId: 'text-clipped-spreads-mode',
        category: 'text',
        severity: 'error',
        title: `펼침면 외곽 재단선 텍스트 잘림 (${outerClippedCount}자)`,
        message: `펼침면(spreads) 외곽 재단선(TrimBox) 바깥으로 글자(${outerClippedCount}자)가 벗어나 재단 시 잘려나갑니다. (잘리는 글자: "${sample}")`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        ...(content.id !== undefined && { contentId: content.id }),
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          outerClippedCount,
          clippedSample: sample,
        },
      });
    }

    return issues;
  },
};

/**
 * 4. 미등록 폰트 (Missing Font)
 */
export const textMissingFontRule: PreflightRuleDefinition = {
  id: 'text-missing-font',
  category: 'text',
  title: '미등록 글꼴 사용',
  description: '문서 또는 텍스트 런에서 참조한 글꼴 패밀리가 등록된 글꼴 목록에 없는 경우를 검출합니다.',
  defaultSeverity: 'error',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    if (ctx.registeredFontFamilies.size === 0) return [];

    const issues: PreflightIssue[] = [];
    const namedStylesByName = ctx.stylesByName;

    const resolveNamedStyleFont = (styleName: string | undefined): string | undefined => {
      if (!styleName) return undefined;
      const visited = new Set<string>();
      let curr: string | undefined = styleName;
      while (curr && !visited.has(curr)) {
        visited.add(curr);
        const def = namedStylesByName.get(curr);
        if (!def) break;
        if (def.textStyle?.fontFamily) return def.textStyle.fontFamily;
        curr = def.basedOn;
      }
      return undefined;
    };

    const storyByTextFrameId = ctx.storyByTextFrameId;

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;

      const candidates = new Set<string>();
      const checkFont = (family: string | undefined): void => {
        if (!family) return;
        const trimmed = family.trim();
        if (trimmed.length > 0 && !ctx.registeredFontFamilies.has(trimmed)) {
          candidates.add(trimmed);
        }
      };

      if (isTextFrameChild(entry.frameData.children)) {
        const tfData = entry.frameData.children;
        checkFont(tfData.textStyle?.fontFamily);
        checkFont(resolveNamedStyleFont(tfData.styleName));

        for (const block of tfData.paragraphs ?? []) {
          checkFont(block.textStyle?.fontFamily);
          checkFont(resolveNamedStyleFont(block.styleName));
        }

        if (Array.isArray(tfData.content)) {
          for (const run of tfData.content) {
            if (typeof run !== 'string') {
              checkFont(run.textInlineStyle?.fontFamily);
              checkFont(resolveNamedStyleFont(run.characterStyleName));
            }
          }
        }

        const story = tfData.id ? storyByTextFrameId.get(tfData.id) : undefined;
        if (story) {
          for (const block of story.paragraphs ?? []) {
            checkFont(block.textStyle?.fontFamily);
            checkFont(resolveNamedStyleFont(block.styleName));
          }
          if (Array.isArray(story.content)) {
            for (const run of story.content) {
              if (typeof run !== 'string') {
                checkFont(run.textInlineStyle?.fontFamily);
                checkFont(resolveNamedStyleFont(run.characterStyleName));
              }
            }
          }
        }
      }

      if (candidates.size === 0) continue;

      const missingList = [...candidates];
      const frameId = entry.frameData.id ?? '';
      issues.push({
        id: `text-missing-font:${entry.pageId}:${frameId}`,
        ruleId: 'text-missing-font',
        category: 'text',
        severity: 'error',
        title: `미등록 글꼴 참조 (${missingList.join(', ')})`,
        message: `등록되지 않은 글꼴 [${missingList.join(', ')}]이(가) 지정되어 기본 글꼴로 대체될 위험이 있습니다.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          missingFonts: missingList.join(', '),
          missingCount: missingList.length,
        },
      });
    }

    return issues;
  },
};

/**
 * 5. 합성(Faux) Bold / Italic 사용
 */
export const textFauxBoldItalicRule: PreflightRuleDefinition = {
  id: 'text-faux-bold-italic',
  category: 'text',
  title: '합성(Faux) 굵게/기울임꼴 사용',
  description:
    '실체 웨이트/이탤릭 전용 폰트 파일 없이 렌더러 합성(외곽선 스트로크 굵게 또는 전단 기울임)이 적용된 텍스트를 경고합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;

      const charBoxes = extractFrameCharacterBoxes(entry.frameEngine, content);
      if (charBoxes.length === 0) continue;

      let hasFauxBold = false;
      let hasFauxItalic = false;

      for (const box of charBoxes) {
        if (box.fontWeight > 400) hasFauxBold = true;
        if (box.fontStyle === 'italic') hasFauxItalic = true;
        if (hasFauxBold && hasFauxItalic) break;
      }

      if (!hasFauxBold && !hasFauxItalic) continue;

      const kinds: string[] = [];
      if (hasFauxBold) kinds.push('합성 Bold');
      if (hasFauxItalic) kinds.push('합성 Italic');
      const label = kinds.join(' · ');
      const frameId = entry.frameData.id ?? '';

      issues.push({
        id: `text-faux-bold-italic:${entry.pageId}:${frameId}`,
        ruleId: 'text-faux-bold-italic',
        category: 'text',
        severity: 'warning',
        title: `${label} 사용`,
        message: `단일 TTF 기반 ${label}이(가) 적용되었습니다. 고해상도 인쇄 시 획 뭉침이나 자간 오차가 없는지 확인하세요.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          fauxBold: hasFauxBold,
          fauxItalic: hasFauxItalic,
        },
      });
    }

    return issues;
  },
};

/**
 * 6. 극소 폰트 크기 (Small Text)
 */
export const textSmallFontSizeRule: PreflightRuleDefinition = {
  id: 'text-small-font-size',
  category: 'text',
  title: '극소 글자 크기',
  description: '인쇄 가독성 기준보다 작은 글자 크기가 사용된 텍스트를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const minAllowedMm = ctx.thresholds.minFontSizeMm;
    if (minAllowedMm <= 0) return [];

    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;

      const charBoxes = extractFrameCharacterBoxes(entry.frameEngine, content);
      if (charBoxes.length === 0) continue;

      let minFoundMm = Infinity;
      for (const box of charBoxes) {
        if (box.fontSizeMm < minFoundMm) {
          minFoundMm = box.fontSizeMm;
        }
      }

      if (minFoundMm >= minAllowedMm - 1e-4) continue;

      const foundPt = Math.round(minFoundMm * PREFLIGHT_MM_TO_PT * 10) / 10;
      const requiredPt = Math.round(minAllowedMm * PREFLIGHT_MM_TO_PT * 10) / 10;
      const foundMmRounded = Math.round(minFoundMm * 100) / 100;
      const frameId = entry.frameData.id ?? '';

      issues.push({
        id: `text-small-font-size:${entry.pageId}:${frameId}`,
        ruleId: 'text-small-font-size',
        category: 'text',
        severity: 'warning',
        title: `극소 글자 크기 (${foundPt}pt / ${foundMmRounded}mm)`,
        message: `최소 권장 글자 크기(${requiredPt}pt)보다 작은 ${foundPt}pt(${foundMmRounded}mm) 텍스트가 포함되어 인쇄 시 판독이 어려울 수 있습니다.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          minFoundFontSizeMm: foundMmRounded,
          minFoundFontSizePt: foundPt,
          minRequiredFontSizePt: requiredPt,
        },
      });
    }

    return issues;
  },
};

/**
 * 7. 미치환/오류 동적 텍스트 변수
 */
export const textUnresolvedVariableRule: PreflightRuleDefinition = {
  id: 'text-unresolved-variable',
  category: 'text',
  title: '미치환 또는 빈 동적 텍스트 변수',
  description: '알 수 없는 동적 변수 토큰(`{{...}}`)이나 섹션명이 비어 있는 페이지의 `{{sectionName}}` 변수를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];
    const pageEntryByIndex = new Map(ctx.pages.map((p) => [p.pageIndex, p]));

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;

      const tfData = isTextFrameChild(entry.frameData.children)
        ? entry.frameData.children
        : undefined;
      const frameRawText = tfData ? extractRawTextString(tfData.content) : '';
      // 스레드 스토리 프레임은 head만 `children.content`를 소유하고 tail은 비어 있어,
      // 원본 `{{sectionName}}`/미지원 변수가 story.content에만 남아 있다.
      const storyRawText = tfData?.id
        ? extractRawTextString(ctx.storyByTextFrameId.get(tfData.id)?.content)
        : '';
      const plainText = content.plainText;
      const combinedSource = `${frameRawText}\n${storyRawText}\n${plainText}`;

      const unknownTokens = new Set<string>();
      let usesEmptySectionVariable = false;
      const tokenRegex = /\{\{\s*([^}]+?)\s*\}\}/g;

      const pageEntry = pageEntryByIndex.get(entry.pageIndex);
      const sectionEmpty = (pageEntry?.sectionName.trim() ?? '') === '';

      let match = tokenRegex.exec(combinedSource);
      while (match !== null) {
        const varName = (match[1] ?? '').trim();
        if (!SUPPORTED_VARIABLE_NAMES.has(varName)) {
          unknownTokens.add(varName);
        } else if (varName === 'sectionName' && sectionEmpty) {
          usesEmptySectionVariable = true;
        }
        match = tokenRegex.exec(combinedSource);
      }

      if (unknownTokens.size === 0 && !usesEmptySectionVariable) continue;

      const frameId = entry.frameData.id ?? '';
      const unknownList = [...unknownTokens];
      const title =
        unknownList.length > 0
          ? `미지원 텍스트 변수 ({{${unknownList.join('}}, {{')}}})`
          : '빈 섹션명 변수 ({{sectionName}})';
      const message =
        unknownList.length > 0
          ? `지원되지 않는 동적 변수 [${unknownList.map((t) => `{{${t}}}`).join(', ')}]가 치환되지 않고 그대로 출력됩니다.`
          : `${entry.pageNumber}면의 섹션명(sectionName)이 비어 있어 {{sectionName}} 변수가 빈 텍스트로 출력됩니다.`;

      issues.push({
        id: `text-unresolved-variable:${entry.pageId}:${frameId}`,
        ruleId: 'text-unresolved-variable',
        category: 'text',
        severity: 'warning',
        title,
        message,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          unknownVariables: unknownList.join(', '),
          emptySectionVariable: usesEmptySectionVariable,
        },
      });
    }

    return issues;
  },
};

/**
 * 8. 빈 텍스트 프레임
 */
export const textEmptyFrameRule: PreflightRuleDefinition = {
  id: 'text-empty-frame',
  category: 'text',
  title: '빈 텍스트 프레임',
  description: '텍스트 내용이 없고 배경·테두리도 없는 빈 텍스트 프레임을 안내합니다.',
  defaultSeverity: 'info',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];
    const nonEmptyStoryFrameIds = new Set<string>();

    for (const story of ctx.documentData.stories ?? []) {
      const text = extractRawTextString(story.content).trim();
      if (text.length > 0) {
        for (const tfId of story.textFrameIds ?? []) {
          nonEmptyStoryFrameIds.add(tfId);
        }
      }
    }

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      if (entry.tableContext !== undefined) continue;
      if (hasFrameVisualStyle(entry)) continue;

      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;

      const tfId =
        content.id ??
        (isTextFrameChild(entry.frameData.children) ? entry.frameData.children.id : undefined) ??
        '';
      if (tfId && nonEmptyStoryFrameIds.has(tfId)) continue;

      if (content.plainText.trim().length === 0 && content.drawList.chars.length === 0) {
        const frameId = entry.frameData.id ?? '';
        issues.push({
          id: `text-empty-frame:${entry.pageId}:${frameId}`,
          ruleId: 'text-empty-frame',
          category: 'text',
          severity: 'info',
          title: '빈 텍스트 프레임',
          message: '내용과 시각 스타일이 없는 빈 텍스트 프레임입니다. 불필요한 프레임이면 삭제하세요.',
          pageId: entry.pageId,
          pageNumber: entry.pageNumber,
          frameId: frameId || null,
          selectableFrameId: (entry.selectableFrameId || frameId) || null,
          targetLabel: formatPreflightTargetLabel(entry),
        });
      }
    }

    return issues;
  },
};

/** 카테고리 A 텍스트 및 조판 규칙 전체 배열 (8종) */
export const TEXT_PREFLIGHT_RULES: readonly PreflightRuleDefinition[] = [
  textOversetRule,
  textClippedPagesModeRule,
  textClippedSpreadsModeRule,
  textMissingFontRule,
  textFauxBoldItalicRule,
  textSmallFontSizeRule,
  textUnresolvedVariableRule,
  textEmptyFrameRule,
];
