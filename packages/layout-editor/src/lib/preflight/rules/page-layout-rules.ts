import {
  ImageEngine,
  TextFrameEngine,
  type AbsRect,
} from 'layout-element/react';
import {
  extractFrameCharacterBoxes,
  formatPreflightTargetLabel,
} from '../preflight-context';
import type {
  PreflightEvaluationContext,
  PreflightFrameEntry,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';

const BLEED_REQUIRED_TOLERANCE_MM = 0.1;

const hasFullBleedVisualIntent = (entry: PreflightFrameEntry): boolean => {
  const bg = entry.frameData.backgroundColor;
  if (bg && bg.trim().length > 0) return true;
  return entry.frameEngine.contentElement instanceof ImageEngine;
};

const isUnpopulatedFrame = (entry: PreflightFrameEntry): boolean => {
  const d = entry.frameData;
  if (d.children === undefined) return true;
  if (Array.isArray(d.children)) return d.children.length === 0;
  const content = entry.frameEngine.contentElement;
  if (content instanceof TextFrameEngine) {
    return content.plainText.trim().length === 0 && content.totalChars === 0;
  }
  if (content instanceof ImageEngine) {
    return (content.data.url ?? '').trim().length === 0;
  }
  return false;
};

const computeOverlapAreaMm2 = (a: AbsRect, b: AbsRect): number => {
  const xOverlap = Math.max(0, Math.min(a.absLeft + a.absWidth, b.absLeft + b.absWidth) - Math.max(a.absLeft, b.absLeft));
  const yOverlap = Math.max(0, Math.min(a.absTop + a.absHeight, b.absTop + b.absHeight) - Math.max(a.absTop, b.absTop));
  return xOverlap * yOverlap;
};

/**
 * 프레임의 리프 콘텐츠가 텍스트 회피를 사용하지 않는(`textWrapMode === 'none'`)지 판별한다.
 *
 * @param entry - 판별할 프레임 엔트리
 * @returns 이미지·텍스트 콘텐츠의 textWrapMode가 'none'이면 true
 */
const hasNoWrapContent = (entry: PreflightFrameEntry): boolean => {
  const children = entry.frameData.children;
  if (typeof children !== 'object' || children === null || Array.isArray(children)) {
    return false;
  }
  if (children.type === 'text-frame') return children.textWrapMode === 'none';
  if (children.type === 'image') return children.textWrapMode === 'none';
  return false;
};

/**
 * 20. 도련(Bleed) 연장 미달
 */
export const layoutInsufficientBleedRule: PreflightRuleDefinition = {
  id: 'layout-insufficient-bleed',
  category: 'page-layout',
  title: '도련(Bleed) 연장 미달',
  description:
    '페이지 재단선(Trim) 끝단에 맞닿은 배경·이미지 프레임이 설정된 도련(Bleed) 끝단까지 충분히 연장되지 않아 재단 시 흰 띠가 발생할 수 있는 경우를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['dtp'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const proximityMm = ctx.thresholds.bleedEdgeProximityMm;
    if (proximityMm <= 0) return [];

    const issues: PreflightIssue[] = [];
    const pageEntryByIndex = new Map(ctx.pages.map((p) => [p.pageIndex, p]));

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || !entry.isTopLevelOnPage) continue;
      if (!hasFullBleedVisualIntent(entry)) continue;

      const pageEntry = pageEntryByIndex.get(entry.pageIndex);
      if (!pageEntry) continue;
      const bleed = pageEntry.effectiveBleed;
      if (bleed.top <= 0 && bleed.right <= 0 && bleed.bottom <= 0 && bleed.left <= 0) {
        continue;
      }

      const rect = entry.frameEngine.rotatedAabbOf();
      const leftEdge = rect.absLeft;
      const topEdge = rect.absTop;
      const rightEdge = rect.absLeft + rect.absWidth;
      const bottomEdge = rect.absTop + rect.absHeight;

      const pageW = entry.pageData.width;
      const pageH = entry.pageData.height;

      const shortSides: string[] = [];

      // 좌측 변: Trim(0) 부근(-bleed.left + 0.1 < leftEdge <= proximityMm)에 있으나 -bleed.left까지 뻗지 않음.
      // 걸침 프레임은 소유 면이 항상 스팬 최좌측으로 정규화되므로(direction 고정 'next') 좌측 변이
      // 음수로 넘어갈 수 없어 우측 변과 달리 crossPage 가드가 필요 없다.
      if (
        bleed.left > 0 &&
        leftEdge > -bleed.left + BLEED_REQUIRED_TOLERANCE_MM &&
        leftEdge <= proximityMm
      ) {
        shortSides.push(`좌측(필요 -${bleed.left}mm)`);
      }

      // 우측 변: 걸침 프레임이 아닌 경우에만 소유 면 우측 Trim(pageW) 검사
      if (
        bleed.right > 0 &&
        entry.crossPageResolution === null &&
        rightEdge >= pageW - proximityMm &&
        rightEdge < pageW + bleed.right - BLEED_REQUIRED_TOLERANCE_MM
      ) {
        shortSides.push(`우측(필요 +${bleed.right}mm)`);
      }

      // 상단 변: Trim(0) 부근에 있으나 -bleed.top까지 뻗지 않음
      if (
        bleed.top > 0 &&
        topEdge > -bleed.top + BLEED_REQUIRED_TOLERANCE_MM &&
        topEdge <= proximityMm
      ) {
        shortSides.push(`상단(필요 -${bleed.top}mm)`);
      }

      // 하단 변: Trim(pageH) 부근에 있으나 pageH + bleed.bottom까지 뻗지 않음
      if (
        bleed.bottom > 0 &&
        bottomEdge >= pageH - proximityMm &&
        bottomEdge < pageH + bleed.bottom - BLEED_REQUIRED_TOLERANCE_MM
      ) {
        shortSides.push(`하단(필요 +${bleed.bottom}mm)`);
      }

      if (shortSides.length === 0) continue;

      const frameId = entry.frameData.id ?? '';
      issues.push({
        id: `layout-insufficient-bleed:${entry.pageId}:${frameId}`,
        ruleId: 'layout-insufficient-bleed',
        category: 'page-layout',
        severity: 'warning',
        title: `도련(Bleed) 연장 미달 (${shortSides.join(', ')})`,
        message: `재단선에 인접한 이미지/배경이 도련 영역 끝단[${shortSides.join(', ')}]까지 연장되지 않아 재단 오차 시 가장자리에 흰 여백이 남을 수 있습니다.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          insufficientSides: shortSides.join(', '),
          sideCount: shortSides.length,
        },
      });
    }

    return issues;
  },
};

/**
 * 21. 안전 여백(Safe Margin) 침범
 */
export const layoutSafeMarginViolationRule: PreflightRuleDefinition = {
  id: 'layout-safe-margin-violation',
  category: 'page-layout',
  title: '안전 여백(Safe Margin) 텍스트 침범',
  description:
    '본문 텍스트가 페이지 재단선(TrimBox) 안쪽 안전 여백 영역을 침범하여 재단 편차 시 너무 가장자리에 붙어 보일 위험을 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['dtp'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const minSafeMm = ctx.thresholds.minSafeMarginMm;
    if (minSafeMm <= 0) return [];

    const eps = ctx.thresholds.trimClipEpsilonMm;
    const issues: PreflightIssue[] = [];
    const pageEntryByIndex = new Map(ctx.pages.map((p) => [p.pageIndex, p]));

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      if (entry.frameData.role === 'header') continue;

      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;

      const charBoxes = extractFrameCharacterBoxes(entry.frameEngine, content);
      if (charBoxes.length === 0) continue;

      const pageEntry = pageEntryByIndex.get(entry.pageIndex);
      if (!pageEntry) continue;
      const page = entry.pageData;

      const safeTop = Math.max(page.paddingTop ?? 0, minSafeMm);
      const safeBottom = Math.max(page.paddingBottom ?? 0, minSafeMm);
      const safeLeft = pageEntry.innerEdges.includes('left')
        ? (page.paddingLeft ?? 0)
        : Math.max(page.paddingLeft ?? 0, minSafeMm);
      const safeRight = entry.crossPageResolution !== null
        ? 0
        : pageEntry.innerEdges.includes('right')
          ? (page.paddingRight ?? 0)
          : Math.max(page.paddingRight ?? 0, minSafeMm);

      const violatedSides = new Set<string>();

      for (const box of charBoxes) {
        // 이미 TrimBox 바깥으로 나간 글자는 text-clipped-* 규칙에서 error로 잡히므로 이중 경고에서 제외한다.
        const insideTrim =
          box.minX >= -eps &&
          box.maxX <= page.width + eps &&
          box.minY >= -eps &&
          box.maxY <= page.height + eps;
        if (!insideTrim) continue;

        if (safeLeft > 0 && box.minX < safeLeft - eps) violatedSides.add('좌측');
        if (safeRight > 0 && box.maxX > page.width - safeRight + eps) violatedSides.add('우측');
        if (safeTop > 0 && box.minY < safeTop - eps) violatedSides.add('상단');
        if (safeBottom > 0 && box.maxY > page.height - safeBottom + eps) violatedSides.add('하단');
      }

      if (violatedSides.size === 0) continue;

      const sidesList = [...violatedSides];
      const frameId = entry.frameData.id ?? '';
      issues.push({
        id: `layout-safe-margin-violation:${entry.pageId}:${frameId}`,
        ruleId: 'layout-safe-margin-violation',
        category: 'page-layout',
        severity: 'warning',
        title: `안전 여백 침범 (${sidesList.join(', ')})`,
        message: `텍스트가 페이지 ${sidesList.join('·')} 안전 여백(최소 ${minSafeMm}mm 또는 페이지 여백) 바깥으로 침범했습니다.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          violatedSides: sidesList.join(', '),
          minSafeMarginMm: minSafeMm,
        },
      });
    }

    return issues;
  },
};

/**
 * 22. 페이지 외곽 완전 이탈 객체 (Pasteboard Object)
 */
export const layoutPasteboardObjectRule: PreflightRuleDefinition = {
  id: 'layout-pasteboard-object',
  category: 'page-layout',
  title: '페이지 외곽(대지) 완전 이탈 객체',
  description: '프레임 전체가 페이지 및 도련(BleedBox) 영역 바깥 대지(Pasteboard)에 벗어나 인쇄되지 않는 객체를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];
    const pageEntryByIndex = new Map(ctx.pages.map((p) => [p.pageIndex, p]));
    const pagesData = ctx.pages.map((p) => p.pageData);

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || !entry.isTopLevelOnPage) continue;
      const pageEntry = pageEntryByIndex.get(entry.pageIndex);
      if (!pageEntry) continue;

      const bleed = pageEntry.effectiveBleed;
      let minPrintableLeft = -bleed.left;
      let minPrintableTop = -bleed.top;
      let maxPrintableRight = entry.pageData.width + bleed.right;
      let maxPrintableBottom = entry.pageData.height + bleed.bottom;

      const resolution = entry.crossPageResolution;
      if (resolution && resolution.pageIndices.length > 0) {
        for (let j = 0; j < resolution.pageIndices.length; j++) {
          const targetIdx = resolution.pageIndices[j];
          const offsetX = resolution.offsets[j];
          const targetPage = targetIdx !== undefined ? pagesData[targetIdx] : undefined;
          if (!targetPage || offsetX === undefined) continue;
          minPrintableLeft = Math.min(minPrintableLeft, offsetX - bleed.left);
          maxPrintableRight = Math.max(
            maxPrintableRight,
            offsetX + targetPage.width + bleed.right,
          );
          maxPrintableBottom = Math.max(maxPrintableBottom, targetPage.height + bleed.bottom);
        }
      }

      const rect = entry.frameEngine.rotatedAabbOf();
      const completelyOutside =
        rect.absLeft + rect.absWidth <= minPrintableLeft + 1e-3 ||
        rect.absLeft >= maxPrintableRight - 1e-3 ||
        rect.absTop + rect.absHeight <= minPrintableTop + 1e-3 ||
        rect.absTop >= maxPrintableBottom - 1e-3;

      if (!completelyOutside) continue;

      const frameId = entry.frameData.id ?? '';
      issues.push({
        id: `layout-pasteboard-object:${entry.pageId}:${frameId}`,
        ruleId: 'layout-pasteboard-object',
        category: 'page-layout',
        severity: 'warning',
        title: '페이지 외곽(대지) 완전 이탈 객체',
        message: '프레임 전체가 페이지 및 도련 영역 바깥에 놓여 있어 출력 시 완전히 잘려나갑니다.',
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          leftMm: Math.round(rect.absLeft * 10) / 10,
          topMm: Math.round(rect.absTop * 10) / 10,
        },
      });
    }

    return issues;
  },
};

/**
 * 23. 숨김 객체 및 잠금된 미완성/빈 프레임 안내
 */
export const layoutHiddenOrLockedUnfinishedRule: PreflightRuleDefinition = {
  id: 'layout-hidden-or-locked-unfinished',
  category: 'page-layout',
  title: '숨김 프레임 또는 잠금된 빈 프레임',
  description: '비표시(visible: false) 상태로 숨겨진 프레임이나 잠금(lock) 상태인 빈 프레임을 안내합니다.',
  defaultSeverity: 'info',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (entry.isMasterProjected || entry.tableContext !== undefined) continue;
      const d = entry.frameData;
      const frameId = d.id ?? '';

      if (d.visible === false) {
        issues.push({
          id: `layout-hidden-or-locked-unfinished:hidden:${entry.pageId}:${frameId}`,
          ruleId: 'layout-hidden-or-locked-unfinished',
          category: 'page-layout',
          severity: 'info',
          title: '숨김(비출력) 프레임 존재',
          message: '숨김(visible: false) 처리된 프레임입니다. 인쇄 및 텍스트 회피 대상에서 제외됩니다.',
          pageId: entry.pageId,
          pageNumber: entry.pageNumber,
          frameId: frameId || null,
          selectableFrameId: (entry.selectableFrameId || frameId) || null,
          targetLabel: formatPreflightTargetLabel(entry),
          details: {
            kind: 'hidden',
          },
        });
        continue;
      }

      if (
        entry.effectivelyVisible &&
        d.lock === true &&
        d.role !== 'header' &&
        isUnpopulatedFrame(entry)
      ) {
        issues.push({
          id: `layout-hidden-or-locked-unfinished:locked-empty:${entry.pageId}:${frameId}`,
          ruleId: 'layout-hidden-or-locked-unfinished',
          category: 'page-layout',
          severity: 'info',
          title: '잠금된 빈 프레임 존재',
          message: '내용이 비어 있는 프레임이 잠금(lock) 상태로 남아 있습니다.',
          pageId: entry.pageId,
          pageNumber: entry.pageNumber,
          frameId: frameId || null,
          selectableFrameId: (entry.selectableFrameId || frameId) || null,
          targetLabel: formatPreflightTargetLabel(entry),
          details: {
            kind: 'locked-empty',
          },
        });
      }
    }

    return issues;
  },
};

/**
 * 24. 단(Column) 그리드 불일치 및 기사·광고 충돌 (신문 특화)
 */
export const layoutNewspaperColumnGridMismatchRule: PreflightRuleDefinition = {
  id: 'layout-newspaper-column-grid-mismatch',
  category: 'page-layout',
  title: '신문 단(Column) 그리드 이탈 및 광고·기사 겹침',
  description: '신문 지면의 단 그리드 경계를 벗어난 프레임이나 광고 영역과 겹친 프레임을 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const snapTol = ctx.thresholds.columnGridSnapToleranceMm;
    const issues: PreflightIssue[] = [];

    for (const pageEntry of ctx.pages) {
      const gc = pageEntry.pageEngine.gridCalculator;
      const columnCoords = gc.columnCoords;
      const colCount = gc.columnCount;
      // static frame의 편집 가능 세로 라인 수(마지막 라인 line gap 제외 원칙).
      const containerLineCount =
        gc.lineHeight > 0
          ? Math.floor(Math.round(((gc.editableTextHeight - gc.fontSize) / gc.lineHeight) * 1e6) / 1e6) + 1
          : 0;

      const pageTopFrames = ctx.frames.filter(
        (f) =>
          f.pageIndex === pageEntry.pageIndex &&
          f.isTopLevelOnPage &&
          f.effectivelyVisible &&
          !f.isMasterProjected,
      );

      for (const entry of pageTopFrames) {
        const d = entry.frameData;
        if (d.role === 'header') continue;

        const frameId = d.id ?? '';
        const position = d.position ?? 'static';

        if (position === 'static') {
          const outOfColBounds = d.left < 0 || d.left + d.width > colCount;
          const outOfLineBounds = d.top < 0 || d.top + d.height > containerLineCount + 1e-6;
          if (outOfColBounds || outOfLineBounds) {
            const reasons: string[] = [];
            if (outOfColBounds) {
              reasons.push(`단 범위(${d.left + 1}~${d.left + d.width}단 / 총 ${colCount}단)`);
            }
            if (outOfLineBounds) {
              reasons.push(`세로 범위(${d.top + 1}~${d.top + d.height}라인 / 총 ${containerLineCount}라인)`);
            }
            issues.push({
              id: `layout-newspaper-column-grid-mismatch:col:${entry.pageId}:${frameId}`,
              ruleId: 'layout-newspaper-column-grid-mismatch',
              category: 'page-layout',
              severity: 'warning',
              title: `단 그리드 범위 초과 (${reasons.join(', ')})`,
              message: `프레임의 ${reasons.join(' · ')}가 지면 편집 그리드를 벗어났습니다.`,
              pageId: entry.pageId,
              pageNumber: entry.pageNumber,
              frameId: frameId || null,
              selectableFrameId: (entry.selectableFrameId || frameId) || null,
              targetLabel: formatPreflightTargetLabel(entry),
              details: {
                reason: outOfColBounds
                  ? outOfLineBounds
                    ? 'static-out-of-bounds'
                    : 'static-column-out-of-bounds'
                  : 'static-line-out-of-bounds',
                columnCount: colCount,
                containerLineCount,
              },
            });
          }
        } else if (
          position === 'absolute' &&
          d.role !== 'ad' &&
          entry.crossPageResolution === null &&
          columnCoords.length > 0
        ) {
          const rect = entry.frameEngine.rotatedAabbOf();
          const leftMm = rect.absLeft;
          const rightMm = rect.absLeft + rect.absWidth;

          const alignsWithLeftCol = columnCoords.some(
            (col) => Math.abs(leftMm - col.x1) <= snapTol,
          );
          const alignsWithRightCol = columnCoords.some(
            (col) => Math.abs(rightMm - col.x2) <= snapTol,
          );

          if (!alignsWithLeftCol || !alignsWithRightCol) {
            issues.push({
              id: `layout-newspaper-column-grid-mismatch:align:${entry.pageId}:${frameId}`,
              ruleId: 'layout-newspaper-column-grid-mismatch',
              category: 'page-layout',
              severity: 'warning',
              title: '신문 단(Column) 경계 미정렬',
              message: `자유 배치(absolute) 프레임의 좌/우 경계가 지면 단 그리드 경계선과 맞지 않습니다 (허용 오차 ±${snapTol}mm).`,
              pageId: entry.pageId,
              pageNumber: entry.pageNumber,
              frameId: frameId || null,
              selectableFrameId: (entry.selectableFrameId || frameId) || null,
              targetLabel: formatPreflightTargetLabel(entry),
              details: {
                reason: 'absolute-off-column-grid',
                alignsWithLeftCol,
                alignsWithRightCol,
              },
            });
          }
        }
      }

      // 광고(role === 'ad')와 다른 광고 또는 텍스트 회피를 하지 않는 프레임의 충돌 검사
      const adFrames = pageTopFrames.filter((f) => f.frameData.role === 'ad');
      for (const adEntry of adFrames) {
        const adRect = adEntry.frameEngine.rotatedAabbOf();
        for (const other of pageTopFrames) {
          if (other === adEntry) continue;
          const otherIsAd = other.frameData.role === 'ad';
          const otherHasNoWrap = hasNoWrapContent(other);
          if (!otherIsAd && !otherHasNoWrap) continue;
          // 두 개의 광고 프레임이면 ID 사전순으로 1회만 보고
          if (
            otherIsAd &&
            (adEntry.frameData.id ?? '') > (other.frameData.id ?? '')
          ) {
            continue;
          }
          const otherRect = other.frameEngine.rotatedAabbOf();
          const overlapArea = computeOverlapAreaMm2(adRect, otherRect);
          if (overlapArea <= 1) continue;

          const adId = adEntry.frameData.id ?? '';
          const otherId = other.frameData.id ?? '';
          issues.push({
            id: `layout-newspaper-column-grid-mismatch:ad-overlap:${pageEntry.pageId}:${adId}:${otherId}`,
            ruleId: 'layout-newspaper-column-grid-mismatch',
            category: 'page-layout',
            severity: 'warning',
            title: '광고 영역과 타 프레임 겹침',
            message: `광고 프레임과 ${formatPreflightTargetLabel(other)} 영역이 서로 겹쳐 있습니다.`,
            pageId: pageEntry.pageId,
            pageNumber: pageEntry.pageNumber,
            frameId: otherId || adId || null,
            selectableFrameId: (other.selectableFrameId || otherId || adId) || null,
            targetLabel: formatPreflightTargetLabel(other),
            details: {
              reason: 'ad-frame-overlap',
              overlapAreaMm2: Math.round(overlapArea),
            },
          });
        }
      }
    }

    return issues;
  },
};

/** 카테고리 D 페이지·도련·레이아웃 규칙 전체 배열 (5종) */
export const PAGE_LAYOUT_PREFLIGHT_RULES: readonly PreflightRuleDefinition[] = [
  layoutInsufficientBleedRule,
  layoutSafeMarginViolationRule,
  layoutPasteboardObjectRule,
  layoutHiddenOrLockedUnfinishedRule,
  layoutNewspaperColumnGridMismatchRule,
];
