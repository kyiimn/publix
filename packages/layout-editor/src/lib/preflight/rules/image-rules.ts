import {
  DEFAULT_IMAGE_DPI,
  FrameEngine,
  ImageEngine,
  TableEngine,
  TextFrameEngine,
  type ImageData,
} from 'layout-element/react';
import { formatPreflightTargetLabel } from '../preflight-context';
import { isImageChild, isTableChild } from './content-guards';
import type {
  PreflightEvaluationContext,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';

type ImageScaleMetrics = {
  baseDpi: number;
  displayWidthMm: number;
  displayHeightMm: number;
  originalWidthMm: number | undefined;
  originalHeightMm: number | undefined;
  scaleX: number;
  scaleY: number;
  effectiveDpiX: number;
  effectiveDpiY: number;
  effectiveDpi: number;
  aspectDistortionPct: number;
  maxScalePct: number;
};

const computeImageScaleMetrics = (
  imageEngine: ImageEngine,
  imageData: Pick<ImageData, 'dpi' | 'originalWidth' | 'originalHeight'>,
): ImageScaleMetrics => {
  const baseDpi =
    typeof imageData.dpi === 'number' && Number.isFinite(imageData.dpi) && imageData.dpi > 0
      ? imageData.dpi
      : DEFAULT_IMAGE_DPI;
  const display = imageEngine.displayRect;
  const displayWidthMm = display.absWidth;
  const displayHeightMm = display.absHeight;
  const origW = imageData.originalWidth;
  const origH = imageData.originalHeight;

  if (
    origW !== undefined &&
    origW > 0 &&
    origH !== undefined &&
    origH > 0 &&
    displayWidthMm > 0 &&
    displayHeightMm > 0
  ) {
    const scaleX = displayWidthMm / origW;
    const scaleY = displayHeightMm / origH;
    const effectiveDpiX = baseDpi / scaleX;
    const effectiveDpiY = baseDpi / scaleY;
    const effectiveDpi = Math.min(effectiveDpiX, effectiveDpiY);
    const maxScale = Math.max(scaleX, scaleY);
    const aspectDistortionPct =
      maxScale > 0 ? (Math.abs(scaleX - scaleY) / maxScale) * 100 : 0;

    return {
      baseDpi,
      displayWidthMm,
      displayHeightMm,
      originalWidthMm: origW,
      originalHeightMm: origH,
      scaleX,
      scaleY,
      effectiveDpiX,
      effectiveDpiY,
      effectiveDpi,
      aspectDistortionPct,
      maxScalePct: maxScale * 100,
    };
  }

  return {
    baseDpi,
    displayWidthMm,
    displayHeightMm,
    originalWidthMm: origW,
    originalHeightMm: origH,
    scaleX: 1,
    scaleY: 1,
    effectiveDpiX: baseDpi,
    effectiveDpiY: baseDpi,
    effectiveDpi: baseDpi,
    aspectDistortionPct: 0,
    maxScalePct: 100,
  };
};

const collectTextOversetInFrameTree = (rootFrame: FrameEngine): number => {
  let totalOverflow = 0;
  const walk = (frame: FrameEngine): void => {
    const content = frame.contentElement;
    if (content instanceof TextFrameEngine && content.hasOverflow) {
      totalOverflow += content.overflow;
    }
    for (const child of frame.childFrameEngines) {
      walk(child);
    }
  };
  walk(rootFrame);
  return totalOverflow;
};

/**
 * 9. 이미지 소스 누락 / 로드 실패
 */
export const imageMissingSourceRule: PreflightRuleDefinition = {
  id: 'image-missing-source',
  category: 'image',
  title: '이미지 소스 누락 또는 로드 실패',
  description: '이미지 URL이 비어 있거나 원본 크기 불량·로드 실패 상태인 화상 프레임을 검출합니다.',
  defaultSeverity: 'error',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof ImageEngine)) continue;

      const imageData = isImageChild(entry.frameData.children)
        ? entry.frameData.children
        : content.data;
      const url = (imageData.url ?? '').trim();
      const missingUrl = url.length === 0;
      const failedLoad = !missingUrl && ctx.failedImageUrls.has(url);
      const invalidDimensions =
        (imageData.originalWidth !== undefined && imageData.originalWidth <= 0) ||
        (imageData.originalHeight !== undefined && imageData.originalHeight <= 0);

      if (!missingUrl && !failedLoad && !invalidDimensions) continue;

      const frameId = entry.frameData.id ?? '';
      let title = '이미지 소스 누락';
      let message = '화상 프레임에 이미지 URL이 지정되어 있지 않습니다.';
      if (failedLoad) {
        title = '이미지 로드 실패';
        message = `이미지 소스를 불러올 수 없습니다 (${url.slice(0, 48)}).`;
      } else if (invalidDimensions) {
        title = '비정상 이미지 원본 치수';
        message = '이미지의 원본 크기가 0 이하입니다.';
      }

      issues.push({
        id: `image-missing-source:${entry.pageId}:${frameId}`,
        ruleId: 'image-missing-source',
        category: 'image',
        severity: 'error',
        title,
        message,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        ...(imageData.id !== undefined && { contentId: imageData.id }),
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          missingUrl,
          failedLoad,
          invalidDimensions,
        },
      });
    }

    return issues;
  },
};

/**
 * 10. 유효 해상도 미달 (Low Effective DPI)
 */
export const imageLowEffectiveDpiRule: PreflightRuleDefinition = {
  id: 'image-low-effective-dpi',
  category: 'image',
  title: '이미지 유효 해상도(DPI) 미달',
  description: '실제 출력 크기(mm) 대비 이미지의 유효 출력 해상도가 인쇄 기준 DPI에 미달하는 경우를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const minDpi = ctx.thresholds.minEffectiveDpi;
    const criticalDpi = ctx.thresholds.criticalEffectiveDpi;
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof ImageEngine)) continue;

      const imageData = isImageChild(entry.frameData.children)
        ? entry.frameData.children
        : content.data;
      const url = (imageData.url ?? '').trim();
      if (url.length === 0 || ctx.failedImageUrls.has(url)) continue;

      const metrics = computeImageScaleMetrics(content, imageData);
      if (metrics.effectiveDpi >= minDpi - 1e-4) continue;

      const roundedDpi = Math.max(1, Math.round(metrics.effectiveDpi));
      const isCritical = metrics.effectiveDpi < criticalDpi - 1e-4;
      const severity = isCritical ? 'error' : 'warning';
      const frameId = entry.frameData.id ?? '';

      issues.push({
        id: `image-low-effective-dpi:${entry.pageId}:${frameId}`,
        ruleId: 'image-low-effective-dpi',
        category: 'image',
        severity,
        title: `유효 해상도 미달 (${roundedDpi} DPI < 기준 ${minDpi} DPI)`,
        message: isCritical
          ? `유효 출력 해상도가 ${roundedDpi} DPI로 치명적 하한(${criticalDpi} DPI) 미만입니다. 인쇄 시 심각한 픽셀 깨짐이 발생합니다.`
          : `유효 출력 해상도가 ${roundedDpi} DPI로 ${ctx.profile.label} 권장 기준(${minDpi} DPI)보다 낮습니다.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        ...(imageData.id !== undefined && { contentId: imageData.id }),
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          effectiveDpi: roundedDpi,
          minRequiredDpi: minDpi,
          criticalDpi,
          baseDpi: Math.round(metrics.baseDpi),
        },
      });
    }

    return issues;
  },
};

/**
 * 11. 이미지 비율 왜곡 (Non-proportional Scaling)
 */
export const imageAspectRatioDistortionRule: PreflightRuleDefinition = {
  id: 'image-aspect-ratio-distortion',
  category: 'image',
  title: '이미지 가로·세로 비율 왜곡',
  description: '이미지의 가로 배율과 세로 배율이 불일치하여 찌그러져 출력되는 화상을 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const maxDistortion = ctx.thresholds.maxAspectDistortionPct;
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof ImageEngine)) continue;

      const imageData = isImageChild(entry.frameData.children)
        ? entry.frameData.children
        : content.data;
      const url = (imageData.url ?? '').trim();
      if (url.length === 0) continue;

      const metrics = computeImageScaleMetrics(content, imageData);
      if (metrics.aspectDistortionPct <= maxDistortion + 1e-4) continue;

      const scaleXPct = Math.round(metrics.scaleX * 100);
      const scaleYPct = Math.round(metrics.scaleY * 100);
      const distortionRounded = Math.round(metrics.aspectDistortionPct * 10) / 10;
      const frameId = entry.frameData.id ?? '';

      issues.push({
        id: `image-aspect-ratio-distortion:${entry.pageId}:${frameId}`,
        ruleId: 'image-aspect-ratio-distortion',
        category: 'image',
        severity: 'warning',
        title: `이미지 비율 왜곡 (가로 ${scaleXPct}% × 세로 ${scaleYPct}%)`,
        message: `가로/세로 확대·축소 비율이 ${distortionRounded}% 차이납니다 (허용 한계 ${maxDistortion}%). 이미지 맞춤을 '채우기' 또는 '맞추기'로 변경하거나 비율을 맞추세요.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        ...(imageData.id !== undefined && { contentId: imageData.id }),
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          scaleXPct,
          scaleYPct,
          distortionPct: distortionRounded,
        },
      });
    }

    return issues;
  },
};

/**
 * 12. 극단적 확대 이미지 (Extreme Upscaling)
 */
export const imageExtremeUpscalingRule: PreflightRuleDefinition = {
  id: 'image-extreme-upscaling',
  category: 'image',
  title: '이미지 과도한 확대 배치',
  description: '원본 치수 대비 과도하게 확대 배치되어 화질 저하가 우려되는 이미지를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const maxScaleAllowed = ctx.thresholds.maxImageScalePct;
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof ImageEngine)) continue;

      const imageData = isImageChild(entry.frameData.children)
        ? entry.frameData.children
        : content.data;
      const url = (imageData.url ?? '').trim();
      if (url.length === 0) continue;

      const metrics = computeImageScaleMetrics(content, imageData);
      if (metrics.maxScalePct <= maxScaleAllowed + 1e-4) continue;

      const maxScaleRounded = Math.round(metrics.maxScalePct);
      const frameId = entry.frameData.id ?? '';

      issues.push({
        id: `image-extreme-upscaling:${entry.pageId}:${frameId}`,
        ruleId: 'image-extreme-upscaling',
        category: 'image',
        severity: 'warning',
        title: `과도한 이미지 확대 (${maxScaleRounded}%)`,
        message: `원본 크기 대비 ${maxScaleRounded}% 확대되어 있습니다 (권장 한계 ${maxScaleAllowed}%). 고해상도 원본으로 교체하거나 표시 크기를 줄이세요.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        ...(imageData.id !== undefined && { contentId: imageData.id }),
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          maxScalePct: maxScaleRounded,
          maxAllowedScalePct: maxScaleAllowed,
        },
      });
    }

    return issues;
  },
};

/**
 * 13. 빈 컨테이너 프레임
 */
export const frameEmptyContainerRule: PreflightRuleDefinition = {
  id: 'frame-empty-container',
  category: 'image',
  title: '빈 컨테이너 프레임',
  description: '자식 요소가 없고 배경색이나 테두리도 지정되지 않은 빈 프레임을 안내합니다.',
  defaultSeverity: 'info',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      if (entry.tableContext !== undefined) continue;

      const d = entry.frameData;
      if (d.shape === 'line') continue;
      const isEmptyChildren =
        d.children === undefined || (Array.isArray(d.children) && d.children.length === 0);
      if (!isEmptyChildren) continue;

      const hasBg = Boolean(d.backgroundColor && d.backgroundColor.trim().length > 0);
      const hasBorder = [
        d.borderTopWidth ?? 0,
        d.borderRightWidth ?? 0,
        d.borderBottomWidth ?? 0,
        d.borderLeftWidth ?? 0,
      ].some((w) => w > 0);

      if (hasBg || hasBorder) continue;

      const frameId = d.id ?? '';
      issues.push({
        id: `frame-empty-container:${entry.pageId}:${frameId}`,
        ruleId: 'frame-empty-container',
        category: 'image',
        severity: 'info',
        title: '빈 컨테이너 프레임',
        message: '콘텐츠와 배경색·테두리가 모두 없는 빈 프레임입니다.',
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
      });
    }

    return issues;
  },
};

/**
 * 14. 표(Table) 셀 내용 넘침 / 비정상 크기
 */
export const tableCellIssueRule: PreflightRuleDefinition = {
  id: 'table-cell-issue',
  category: 'image',
  title: '표 셀 텍스트 넘침 또는 비정상 크기',
  description: '표 셀 내부의 텍스트가 셀 높이를 초과하여 넘치거나 높이가 0 이하인 비정상 행/셀을 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TableEngine)) continue;

      const oversetCells: string[] = [];
      let totalOversetChars = 0;
      const degenerateCells: string[] = [];

      if (isTableChild(entry.frameData.children)) {
        const rows = entry.frameData.children.children ?? [];
        for (let r = 0; r < rows.length; r++) {
          const row = rows[r];
          if (row && row.height <= 0) {
            degenerateCells.push(`행 ${r + 1}`);
          }
        }
      }

      for (const cellEngine of content.cellEngines) {
        if (cellEngine.width <= 0 || cellEngine.height <= 0) {
          degenerateCells.push(cellEngine.cellLabel);
        }
        if (cellEngine.frameEngine) {
          const overflow = collectTextOversetInFrameTree(cellEngine.frameEngine);
          if (overflow > 0) {
            oversetCells.push(cellEngine.cellLabel);
            totalOversetChars += overflow;
          }
        }
      }

      if (oversetCells.length === 0 && degenerateCells.length === 0) continue;

      const frameId = entry.frameData.id ?? '';
      const parts: string[] = [];
      if (oversetCells.length > 0) {
        parts.push(`셀 [${oversetCells.join(', ')}] 텍스트 넘침 (${totalOversetChars}자)`);
      }
      if (degenerateCells.length > 0) {
        parts.push(`비정상 크기 [${degenerateCells.join(', ')}]`);
      }

      issues.push({
        id: `table-cell-issue:${entry.pageId}:${frameId}`,
        ruleId: 'table-cell-issue',
        category: 'image',
        severity: 'warning',
        title: `표 셀 오류 (${parts.join(' · ')})`,
        message: `표 내부에서 ${parts.join(', ')} 문제가 발견되었습니다. 행 높이 또는 셀 텍스트 크기를 조정하세요.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: '표 프레임',
        details: {
          oversetCellCount: oversetCells.length,
          oversetCells: oversetCells.join(', '),
          totalOversetChars,
          degenerateCells: degenerateCells.join(', '),
        },
      });
    }

    return issues;
  },
};

/**
 * 15. 표(Table) 전체 높이 초과 (Table Overset)
 */
export const tableOversetRule: PreflightRuleDefinition = {
  id: 'table-overset',
  category: 'image',
  title: '표 높이 넘침 (Overset)',
  description: '자연 높이 모드(At Least) 표의 전체 높이가 컨테이너 프레임 높이를 초과했거나 다중 페이지 표 분할에서 미배치 행이 남은 경우를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];
    const reportedFrameIds = new Set<string>();

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TableEngine)) continue;
      if (!content.isOverset) continue;

      const frameId = entry.frameData.id ?? '';
      if (frameId) reportedFrameIds.add(frameId);
      issues.push({
        id: `table-overset:${entry.pageId}:${frameId}`,
        ruleId: 'table-overset',
        category: 'image',
        severity: 'warning',
        title: '표 높이 초과 (Overset)',
        message: '표의 전체 높이가 프레임 높이를 초과했습니다. 프레임을 확장하거나 다음 페이지로 표를 분할하세요.',
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: '표 프레임',
        details: {
          totalHeightMm: Math.round(content.totalHeightMm * 100) / 100,
        },
      });
    }

    // 다중 페이지 표 스레딩(tableStories)에서 마지막 프레임에도 수용되지 못한 행이 남은 경우
    const storyResults = ctx.documentEngine?.tableStoryResults ?? [];
    for (const res of storyResults) {
      if (res.overflowRowCount <= 0 && !res.oversetAtFrameId) continue;
      const targetFrameId = res.oversetAtFrameId ?? res.frameIds[res.frameIds.length - 1] ?? '';
      if (!targetFrameId || reportedFrameIds.has(targetFrameId)) continue;
      const entry = ctx.frames.find((f) => f.frameData.id === targetFrameId && !f.isMasterProjected);
      if (!entry || !entry.effectivelyVisible) continue;
      reportedFrameIds.add(targetFrameId);
      issues.push({
        id: `table-overset:${entry.pageId}:${targetFrameId}`,
        ruleId: 'table-overset',
        category: 'image',
        severity: 'warning',
        title: '표 분할 미배치 행 (Overset)',
        message: `다중 페이지 표 스레드에 배치되지 못한 행이 ${res.overflowRowCount}개 남았습니다. 프레임을 추가하거나 크기를 확장하세요.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: targetFrameId,
        selectableFrameId: entry.selectableFrameId || targetFrameId,
        targetLabel: '표 프레임',
        details: {
          overflowRowCount: res.overflowRowCount,
        },
      });
    }

    return issues;
  },
};

/** 카테고리 B 이미지 및 그래픽 규칙 전체 배열 (7종) */
export const IMAGE_PREFLIGHT_RULES: readonly PreflightRuleDefinition[] = [
  imageMissingSourceRule,
  imageLowEffectiveDpiRule,
  imageAspectRatioDistortionRule,
  imageExtremeUpscalingRule,
  frameEmptyContainerRule,
  tableCellIssueRule,
  tableOversetRule,
];
