import {
  TextFrameEngine,
  resolveLineStyle,
  type CMYKColor,
  type CMYKColorSet,
  type TextStyle,
} from 'layout-element/react';
import { isLegacyCmykColor, isSystemSwatchName } from '@publix/core';
import {
  extractFrameCharacterBoxes,
  formatPreflightTargetLabel,
} from '../preflight-context';
import { isTableChild, isTextFrameChild } from './content-guards';
import { PREFLIGHT_MM_TO_PT } from '../preflight-profiles';
import type {
  PreflightEvaluationContext,
  PreflightFrameEntry,
  PreflightIssue,
  PreflightRuleDefinition,
} from '../preflight-types';

const DIRECT_CSS_COLOR_REGEX = /^(#[0-9a-fA-F]{3,8}|rgba?\s*\(|hsla?\s*\()/i;

export const isDirectCssColor = (colorName: string): boolean =>
  DIRECT_CSS_COLOR_REGEX.test(colorName.trim());

const isFiniteCmykColor = (value: unknown): value is CMYKColor => {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<CMYKColor>;
  return (
    typeof candidate.c === 'number' && Number.isFinite(candidate.c) &&
    typeof candidate.m === 'number' && Number.isFinite(candidate.m) &&
    typeof candidate.y === 'number' && Number.isFinite(candidate.y) &&
    typeof candidate.k === 'number' && Number.isFinite(candidate.k)
  );
};

export const computeCmykTacPct = (color: CMYKColor): number => {
  if (!isFiniteCmykColor(color)) return 0;
  return ((color.c + color.m + color.y + color.k) / 255) * 100;
};

export const isRichBlackCmyk = (color: CMYKColor): boolean => {
  if (!isFiniteCmykColor(color)) return false;
  const cmySum = color.c + color.m + color.y;
  return (
    (color.k >= 178 && cmySum >= 26) ||
    (color.c >= 178 && color.m >= 178 && color.y >= 178)
  );
};

/**
 * 레거시/Base(CMYK·Spot)/Tint/Mixed-Ink 스와치의 실효 총 잉크량(TAC%)을 계산한다.
 */
export const computeSwatchTacPct = (
  name: string,
  colors: CMYKColorSet,
  visited: Set<string> = new Set(),
): number | null => {
  if (visited.has(name) || !Object.prototype.hasOwnProperty.call(colors, name)) {
    return null;
  }
  const entry = colors[name];
  if (!entry || typeof entry !== 'object') return null;
  if (isLegacyCmykColor(entry)) {
    return computeCmykTacPct(entry);
  }
  if (entry.kind === 'base') {
    if (entry.colorType === 'spot') {
      return 100;
    }
    if (isFiniteCmykColor(entry.cmyk)) {
      return computeCmykTacPct(entry.cmyk);
    }
    // process + lab without ICC-derived fallback CMYK cannot be approximated without a profile.
    return null;
  }
  if (entry.kind === 'tint') {
    const nextVisited = new Set(visited);
    nextVisited.add(name);
    const parentTac = computeSwatchTacPct(entry.parentName, colors, nextVisited);
    if (parentTac === null) return null;
    const tintFactor = Number.isFinite(entry.tint)
      ? Math.max(0, Math.min(100, entry.tint)) / 100
      : 0;
    return parentTac * tintFactor;
  }
  if (entry.kind === 'mixed-ink' && Array.isArray(entry.components)) {
    let totalPct = 0;
    for (const comp of entry.components) {
      if (!comp || typeof comp !== 'object') continue;
      if (Number.isFinite(comp.tint)) {
        totalPct += Math.max(0, Math.min(100, comp.tint));
      }
    }
    return totalPct;
  }
  return null;
};

/**
 * 소형 텍스트 핀 어긋남(리치블랙/다중 잉크 겹침) 위험 여부를 스와치 종류별로 판정한다.
 */
export const isRichBlackSwatch = (
  name: string,
  colors: CMYKColorSet,
  visited: Set<string> = new Set(),
  scale = 1,
): boolean => {
  if (scale <= 0 || visited.has(name) || !Object.prototype.hasOwnProperty.call(colors, name)) {
    return false;
  }
  const entry = colors[name];
  if (!entry || typeof entry !== 'object') return false;
  if (isLegacyCmykColor(entry)) {
    return isRichBlackCmyk({
      c: entry.c * scale,
      m: entry.m * scale,
      y: entry.y * scale,
      k: entry.k * scale,
    });
  }
  if (entry.kind === 'base') {
    if (entry.colorType === 'spot') return false;
    return (
      isFiniteCmykColor(entry.cmyk) &&
      isRichBlackCmyk({
        c: entry.cmyk.c * scale,
        m: entry.cmyk.m * scale,
        y: entry.cmyk.y * scale,
        k: entry.cmyk.k * scale,
      })
    );
  }
  if (entry.kind === 'tint') {
    const nextVisited = new Set(visited);
    nextVisited.add(name);
    const tintFactor = Number.isFinite(entry.tint)
      ? Math.max(0, Math.min(100, entry.tint)) / 100
      : 0;
    return isRichBlackSwatch(entry.parentName, colors, nextVisited, scale * tintFactor);
  }
  if (entry.kind === 'mixed-ink' && Array.isArray(entry.components)) {
    const blackComp = entry.components.find(
      (comp) =>
        comp &&
        typeof comp === 'object' &&
        comp.type === 'process' &&
        comp.name === 'Black' &&
        Number.isFinite(comp.tint),
    );
    const hasHeavyBlack = blackComp !== undefined && blackComp.tint * scale >= 50;
    const hasSecondaryPlate = entry.components.some(
      (comp) =>
        comp &&
        typeof comp === 'object' &&
        comp !== blackComp &&
        Number.isFinite(comp.tint) &&
        comp.tint * scale >= 10,
    );
    if (hasHeavyBlack && hasSecondaryPlate) return true;
    const procTint = (channel: 'Cyan' | 'Magenta' | 'Yellow'): number => {
      const comp = entry.components.find(
        (c) => c && typeof c === 'object' && c.type === 'process' && c.name === channel && Number.isFinite(c.tint),
      );
      return comp ? comp.tint * scale : 0;
    };
    return procTint('Cyan') >= 70 && procTint('Magenta') >= 70 && procTint('Yellow') >= 70;
  }
  return false;
};

const collectTextStyleColors = (
  style: Partial<TextStyle> | undefined,
  add: (color: string | undefined) => void,
): void => {
  if (!style) return;
  add(style.color);
  add(style.underlineColor);
  add(style.breaklineColor);
  add(style.outlineColor);
};

/**
 * 프레임·내부 텍스트·내부 표에서 직접 참조된 모든 색상 문자열을 수집한다.
 *
 * 프레임 자체(배경·테두리), 텍스트 프레임의 스타일·문단·인라인 런뿐 아니라
 * 스레드 스토리(`DocumentData.stories`) 본문·문단과 명명 스타일
 * (`NamedStyleDefinition`, `basedOn` 상속 체인 포함)에만 지정된 색상까지 수집한다.
 *
 * @param entry - 색상을 수집할 프레임 엔트리
 * @param ctx - 스토리·명명 스타일 사전 인덱스가 있는 평가 컨텍스트
 * @returns 중복 제거된 색상 문자열 집합
 */
const collectFrameColorNames = (
  entry: PreflightFrameEntry,
  ctx: PreflightEvaluationContext,
): Set<string> => {
  const colors = new Set<string>();
  const add = (value: string | undefined): void => {
    if (!value) return;
    const trimmed = value.trim();
    if (trimmed.length > 0) colors.add(trimmed);
  };

  const stylesByName = ctx.stylesByName;

  const addNamedStyleColors = (styleName: string | undefined): void => {
    if (!styleName) return;
    const visited = new Set<string>();
    let curr: string | undefined = styleName;
    while (curr && !visited.has(curr)) {
      visited.add(curr);
      const def = stylesByName.get(curr);
      if (!def) break;
      collectTextStyleColors(def.textStyle, add);
      curr = def.basedOn;
    }
  };

  const storyByTextFrameId = ctx.storyByTextFrameId;

  const d = entry.frameData;
  if (d.shape === 'line') {
    add(resolveLineStyle(d.lineStyle).strokeColor);
  } else {
    add(d.backgroundColor);
    add(d.borderColor);
  }

  if (isTextFrameChild(d.children)) {
    const tf = d.children;
    collectTextStyleColors(tf.textStyle, add);
    addNamedStyleColors(tf.styleName);
    for (const block of tf.paragraphs ?? []) {
      collectTextStyleColors(block.textStyle, add);
      addNamedStyleColors(block.styleName);
    }
    if (Array.isArray(tf.content)) {
      for (const run of tf.content) {
        if (typeof run !== 'string') {
          collectTextStyleColors(run.textInlineStyle, add);
          addNamedStyleColors(run.characterStyleName);
        }
      }
    }

    const story = tf.id ? storyByTextFrameId.get(tf.id) : undefined;
    if (story) {
      for (const block of story.paragraphs ?? []) {
        collectTextStyleColors(block.textStyle, add);
        addNamedStyleColors(block.styleName);
      }
      if (Array.isArray(story.content)) {
        for (const run of story.content) {
          if (typeof run !== 'string') {
            collectTextStyleColors(run.textInlineStyle, add);
            addNamedStyleColors(run.characterStyleName);
          }
        }
      }
    }
  } else if (isTableChild(d.children)) {
    const table = d.children;
    for (const rowFaces of table.borders?.h ?? []) {
      for (const face of rowFaces ?? []) {
        if (face) add(face.color);
      }
    }
    for (const colFaces of table.borders?.v ?? []) {
      for (const face of colFaces ?? []) {
        if (face) add(face.color);
      }
    }
    for (const row of table.children ?? []) {
      for (const cell of row.children ?? []) {
        add(cell.backgroundColor);
        add(cell.diagonalColor);
      }
    }
  }

  return colors;
};

/**
 * 15. 미등록 색상 키 (Missing Color)
 */
export const colorMissingSwatchRule: PreflightRuleDefinition = {
  id: 'color-missing-swatch',
  category: 'color',
  title: '미등록 색상 스와치 참조',
  description: 'ColorRegistry 및 문서 스와치에 등록되지 않은 색상 키(또는 예약 금지어 default)를 검출합니다.',
  defaultSeverity: 'error',
  profiles: ['newspaper', 'dtp', 'web'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const hasRegisteredSwatches = Object.keys(ctx.registeredColors).some(
      (key) => !isSystemSwatchName(key),
    );
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const colorNames = collectFrameColorNames(entry, ctx);
      if (colorNames.size === 0) continue;

      const missingSwatches: string[] = [];
      for (const name of colorNames) {
        if (isDirectCssColor(name)) continue;
        if (name === 'default') {
          missingSwatches.push(name);
          continue;
        }
        if (
          hasRegisteredSwatches &&
          !Object.prototype.hasOwnProperty.call(ctx.registeredColors, name)
        ) {
          missingSwatches.push(name);
        }
      }

      if (missingSwatches.length === 0) continue;

      const frameId = entry.frameData.id ?? '';
      issues.push({
        id: `color-missing-swatch:${entry.pageId}:${frameId}`,
        ruleId: 'color-missing-swatch',
        category: 'color',
        severity: 'error',
        title: `미등록 색상 키 참조 (${missingSwatches.join(', ')})`,
        message: `색상 스와치 [${missingSwatches.join(', ')}]이(가) 등록되어 있지 않아 기본 검정(K100)으로 대체 출력됩니다.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          missingColors: missingSwatches.join(', '),
          missingCount: missingSwatches.length,
        },
      });
    }

    return issues;
  },
};

/**
 * 16. 총 잉크량 초과 (TAC — Total Area Coverage)
 */
export const colorHighTacRule: PreflightRuleDefinition = {
  id: 'color-high-tac',
  category: 'color',
  title: '총 잉크량 한계 초과',
  description: 'CMYK 4채널 합계(C+M+Y+K %)가 인쇄 용지 한계를 초과하여 뒷묻음·건조 불량을 유발할 수 있는 색상을 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const maxTacPct = ctx.thresholds.maxTacPct;
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const colorNames = collectFrameColorNames(entry, ctx);
      if (colorNames.size === 0) continue;

      const exceeded: Array<{ name: string; tacPct: number }> = [];
      for (const name of colorNames) {
        const tacPct = computeSwatchTacPct(name, ctx.registeredColors);
        if (tacPct === null) continue;
        if (tacPct > maxTacPct + 1e-4) {
          exceeded.push({ name, tacPct: Math.round(tacPct) });
        }
      }

      if (exceeded.length === 0) continue;

      const highest = exceeded.reduce((a, b) => (b.tacPct > a.tacPct ? b : a));
      const frameId = entry.frameData.id ?? '';
      const summary = exceeded.map((e) => `${e.name}(${e.tacPct}%)`).join(', ');

      issues.push({
        id: `color-high-tac:${entry.pageId}:${frameId}`,
        ruleId: 'color-high-tac',
        category: 'color',
        severity: 'warning',
        title: `총 잉크량 초과 (${highest.name}: ${highest.tacPct}% > ${maxTacPct}%)`,
        message: `색상 [${summary}]의 CMYK 총 잉크량이 ${ctx.profile.label} 허용 기준(${maxTacPct}%)을 초과하여 인쇄 시 번짐이나 뒷묻음이 발생할 수 있습니다.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          colorName: highest.name,
          tacPct: highest.tacPct,
          maxTacPct,
        },
      });
    }

    return issues;
  },
};

/**
 * 17. 4도 검정 (Registration / Rich Black) 소형 텍스트
 */
export const colorRichBlackSmallTextRule: PreflightRuleDefinition = {
  id: 'color-rich-black-small-text',
  category: 'color',
  title: '소형 텍스트 4도 검정 사용',
  description: '작은 글자에 K 단색 검정이 아닌 다중 채널(C/M/Y+K) 검정이 사용되어 핀 어긋남 시 가독성이 저하되는 경우를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const maxFontSizeMm = ctx.thresholds.richBlackMaxFontSizeMm;
    if (maxFontSizeMm <= 0) return [];

    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible || entry.isMasterProjected) continue;
      const content = entry.frameEngine.contentElement;
      if (!(content instanceof TextFrameEngine)) continue;

      const charBoxes = extractFrameCharacterBoxes(entry.frameEngine, content);
      if (charBoxes.length === 0) continue;

      const richBlackColors = new Set<string>();
      let minFontSizeFoundMm = Infinity;

      for (const box of charBoxes) {
        if (box.fontSizeMm > maxFontSizeMm + 1e-4) continue;
        if (!box.colorName) continue;
        if (isRichBlackSwatch(box.colorName, ctx.registeredColors)) {
          richBlackColors.add(box.colorName);
          if (box.fontSizeMm < minFontSizeFoundMm) {
            minFontSizeFoundMm = box.fontSizeMm;
          }
        }
      }

      if (richBlackColors.size === 0) continue;

      const colorList = [...richBlackColors];
      const foundPt = Math.round(minFontSizeFoundMm * PREFLIGHT_MM_TO_PT * 10) / 10;
      const frameId = entry.frameData.id ?? '';

      issues.push({
        id: `color-rich-black-small-text:${entry.pageId}:${frameId}`,
        ruleId: 'color-rich-black-small-text',
        category: 'color',
        severity: 'warning',
        title: `소형 텍스트(${foundPt}pt) 다중 채널 검정 (${colorList.join(', ')})`,
        message: `${foundPt}pt 소형 텍스트에 C/M/Y가 혼합된 검정 색상 [${colorList.join(', ')}]이 사용되었습니다. 인쇄 핀 어긋남 방지를 위해 단색 검정(K100) 사용을 권장합니다.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          richBlackColors: colorList.join(', '),
          fontSizePt: foundPt,
        },
      });
    }

    return issues;
  },
};

/**
 * 18. 미세선 두께 (Hairline Stroke)
 */
export const colorHairlineStrokeRule: PreflightRuleDefinition = {
  id: 'color-hairline-stroke',
  category: 'color',
  title: '극세선 테두리 두께',
  description: '인쇄 판에서 선이 끊기거나 육안으로 식별하기 어려운 극세선 테두리를 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const minWidthMm = ctx.thresholds.minStrokeWidthMm;
    if (minWidthMm <= 0) return [];

    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const d = entry.frameData;
      const foundWidths: number[] = [];

      const checkStroke = (width: number | undefined, style: string | undefined): void => {
        if (width === undefined || width <= 0) return;
        if (style === 'none') return;
        if (width < minWidthMm - 1e-5) {
          foundWidths.push(width);
        }
      };

      if (d.shape === 'line') {
        const resolved = resolveLineStyle(d.lineStyle);
        checkStroke(resolved.strokeWidth, resolved.strokeStyle);
      } else {
        const baseStyle = d.borderStyle ?? 'solid';
        checkStroke(d.borderTopWidth, baseStyle);
        checkStroke(d.borderRightWidth, baseStyle);
        checkStroke(d.borderBottomWidth, baseStyle);
        checkStroke(d.borderLeftWidth, baseStyle);
      }

      if (isTableChild(d.children)) {
        const table = d.children;
        for (const rowFaces of table.borders?.h ?? []) {
          for (const face of rowFaces ?? []) {
            if (face) checkStroke(face.width, face.style);
          }
        }
        for (const colFaces of table.borders?.v ?? []) {
          for (const face of colFaces ?? []) {
            if (face) checkStroke(face.width, face.style);
          }
        }
        for (const row of table.children ?? []) {
          for (const cell of row.children ?? []) {
            const drawsDiagonal = (cell.diagonals?.length ?? 0) > 0 && cell.diagonalColor !== undefined;
            if (drawsDiagonal) checkStroke(cell.diagonalWidth, undefined);
          }
        }
      }

      if (foundWidths.length === 0) continue;

      const minFound = Math.min(...foundWidths);
      const minFoundRounded = Math.round(minFound * 1000) / 1000;
      const minRequiredRounded = Math.round(minWidthMm * 1000) / 1000;
      const frameId = d.id ?? '';

      issues.push({
        id: `color-hairline-stroke:${entry.pageId}:${frameId}`,
        ruleId: 'color-hairline-stroke',
        category: 'color',
        severity: 'warning',
        title: `극세선 사용 (${minFoundRounded}mm < 최소 ${minRequiredRounded}mm)`,
        message: `선 두께(${minFoundRounded}mm)가 최소 인쇄 권장 두께(${minRequiredRounded}mm)보다 얇아 인쇄 시 선이 유실될 수 있습니다.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          minFoundWidthMm: minFoundRounded,
          minRequiredWidthMm: minRequiredRounded,
        },
      });
    }

    return issues;
  },
};

/**
 * 19. 비인쇄(RGB/HEX) 직접 색상 사용
 */
export const colorRgbDirectValueRule: PreflightRuleDefinition = {
  id: 'color-rgb-direct-value',
  category: 'color',
  title: '비인쇄 RGB/HEX 직접 색상값 사용',
  description: 'CMYK 스와치 키 대신 #RRGGBB 또는 rgb() 등 직접 RGB 색상값이 지정된 항목을 검출합니다.',
  defaultSeverity: 'warning',
  profiles: ['newspaper', 'dtp'],
  evaluate: (ctx: PreflightEvaluationContext): PreflightIssue[] => {
    const issues: PreflightIssue[] = [];

    for (const entry of ctx.frames) {
      if (!entry.effectivelyVisible) continue;
      const colorNames = collectFrameColorNames(entry, ctx);
      const directRgbColors = [...colorNames].filter(isDirectCssColor);
      if (directRgbColors.length === 0) continue;

      const frameId = entry.frameData.id ?? '';
      issues.push({
        id: `color-rgb-direct-value:${entry.pageId}:${frameId}`,
        ruleId: 'color-rgb-direct-value',
        category: 'color',
        severity: 'warning',
        title: `RGB/HEX 직접 색상 사용 (${directRgbColors.join(', ')})`,
        message: `인쇄용 CMYK 스와치 대신 RGB 색상 [${directRgbColors.join(', ')}]이(가) 직접 지정되어 색상 분판 오차 또는 기본색 폴백이 발생할 수 있습니다.`,
        pageId: entry.pageId,
        pageNumber: entry.pageNumber,
        frameId: frameId || null,
        selectableFrameId: (entry.selectableFrameId || frameId) || null,
        targetLabel: formatPreflightTargetLabel(entry),
        details: {
          rgbColors: directRgbColors.join(', '),
          count: directRgbColors.length,
        },
      });
    }

    return issues;
  },
};

/** 카테고리 C 색상 및 잉크 규칙 전체 배열 (5종) */
export const COLOR_PREFLIGHT_RULES: readonly PreflightRuleDefinition[] = [
  colorMissingSwatchRule,
  colorHighTacRule,
  colorRichBlackSmallTextRule,
  colorHairlineStrokeRule,
  colorRgbDirectValueRule,
];
