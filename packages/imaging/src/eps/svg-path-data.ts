import { promises as fs } from 'node:fs';
import type { CommandMadeAbsolute } from 'svg-path-parser';
import { parseSvgPathCommands } from '../lib/svg-parse.js';

/**
 * SVG path 추출 결과 + 좌표계 메타데이터.
 *
 * `d` 속성값과 함께 SVG 루트 요소의 `viewBox`/`width`/`height` 를 반환하여
 * 호출자가 좌표계 변환 없이 올바른 스케일링을 적용할 수 있도록 한다.
 */
export type SvgPathDataEx = {
  d: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
};

/**
 * 2D affine transform — SVG `matrix(a,b,c,d,e,f)` 형태.
 *
 * 점 (x, y) 에 적용하면 `x' = a*x + c*y + e`, `y' = b*x + d*y + f`.
 */
type AffineTransform = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};

const IDENTITY_TRANSFORM: AffineTransform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

/** SVG `transform` 속성값에서 숫자 토큰을 추출하는 정규식. */
const TRANSFORM_NUMBER_TOKENS = /[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g;

/**
 * `<g>` / `</g>` / `<path>` 태그를 순서대로 잡아내는 정규식.
 * - 그룹 1: `<g ...>` 의 속성 문자열
 * - 그룹 2: `<path ...>` 의 속성 문자열
 * - 둘 다 없으면 `</g>`
 */
const STRUCTURAL_TAG_PATTERN = /<g\b([^>]*)>|<\/g\b[^>]*>|<path\b([^>]*)>/gi;

/** 태그 속성 문자열에서 특정 속성값을 추출하는 정규식을 만든다. */
const attributePattern = (name: string): RegExp =>
  new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i');

/**
 * 소수 6자리로 반올림해 path 토큰으로 포맷한다.
 *
 * @param value - 포맷할 숫자
 * @returns 정수면 정수 표기, 아니면 최대 6자리 소수 문자열
 */
const fmt = (value: number): string => String(Math.round(value * 1e6) / 1e6);

/**
 * 두 affine transform을 결합한다.
 *
 * SVG 명세상 `transform="A B"` 는 A 를 먼저 적용한 뒤 B 를 적용한다.
 * `composeTransforms(child, parent)` 는 점에 child 를 먼저, 그 다음
 * parent 를 적용하는 합성 transform을 반환한다.
 *
 * @param child  - 먼저 적용할 transform
 * @param parent - 나중에 적용할 transform
 * @returns 합성된 affine transform
 *
 * @example
 * ```ts
 * // <g transform="scale(2)"> 안의 <path transform="translate(10,0)">
 * const m = composeTransforms(
 *   { a: 1, b: 0, c: 0, d: 1, e: 10, f: 0 }, // child
 *   { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 },  // parent
 * );
 * // (1,1) → child 적용 (11,1) → parent 적용 (22,2)
 * ```
 */
const composeTransforms = (
  child: AffineTransform,
  parent: AffineTransform,
): AffineTransform => ({
  a: parent.a * child.a + parent.c * child.b,
  b: parent.b * child.a + parent.d * child.b,
  c: parent.a * child.c + parent.c * child.d,
  d: parent.b * child.c + parent.d * child.d,
  e: parent.a * child.e + parent.c * child.f + parent.e,
  f: parent.b * child.e + parent.d * child.f + parent.f,
});

/**
 * SVG `transform` 속성 문자열을 하나의 affine transform으로 합성한다.
 *
 * 지원 함수: `matrix`, `translate`, `scale`, `rotate`, `skewX`, `skewY`.
 * potrace (`translate`+`scale`) 와 Inkscape (`matrix`) 출력을 커버하기 위한
 * 최소 구현이다. 지원하지 않는 함수가 포함되면 `null` 을 반환해 호출자가
 * 해당 SVG를 클립으로 사용하지 않도록 한다.
 *
 * @param attrValue - `transform` 속성값 (예: `"matrix(0.13,0,0,-0.13,0,178.67)"`)
 * @returns 합성된 affine transform, 파싱 실패 시 `null`
 *
 * @example
 * ```ts
 * parseSvgTransform('translate(10,20) scale(2)');
 * // → { a: 2, b: 0, c: 0, d: 2, e: 10, f: 20 }
 * ```
 */
const parseSvgTransform = (attrValue: string): AffineTransform | null => {
  const functionPattern = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi;

  let result: AffineTransform = IDENTITY_TRANSFORM;
  let matched = false;

  for (const match of attrValue.matchAll(functionPattern)) {
    matched = true;
    const fn = match[1]?.toLowerCase();
    const args = (match[2] ?? '')
      .match(TRANSFORM_NUMBER_TOKENS)
      ?.map((token) => parseFloat(token)) ?? [];

    if (args.some((v) => Number.isNaN(v))) return null;

    let step: AffineTransform;
    switch (fn) {
      case 'matrix': {
        if (args.length !== 6) return null;
        const [a, b, c, d, e, f] = args;
        if (a === undefined || b === undefined || c === undefined
          || d === undefined || e === undefined || f === undefined) return null;
        step = { a, b, c, d, e, f };
        break;
      }
      case 'translate': {
        const [tx, ty = 0] = args;
        if (tx === undefined || Number.isNaN(tx) || Number.isNaN(ty)) return null;
        step = { ...IDENTITY_TRANSFORM, e: tx, f: ty };
        break;
      }
      case 'scale': {
        const [sx, syArg] = args;
        if (sx === undefined) return null;
        const sy = syArg ?? sx;
        if (Number.isNaN(sx) || Number.isNaN(sy)) return null;
        step = { ...IDENTITY_TRANSFORM, a: sx, d: sy };
        break;
      }
      case 'rotate': {
        const [angleDeg, cx = 0, cy = 0] = args;
        if (angleDeg === undefined || Number.isNaN(angleDeg)
          || Number.isNaN(cx) || Number.isNaN(cy)) return null;
        const rad = (angleDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        // rotate(θ, cx, cy) ≡ translate(-cx,-cy) · rotate(θ) · translate(cx,cy)
        const rotation = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
        step = composeTransforms(
          composeTransforms(
            { ...IDENTITY_TRANSFORM, e: -cx, f: -cy },
            rotation,
          ),
          { ...IDENTITY_TRANSFORM, e: cx, f: cy },
        );
        break;
      }
      case 'skewX': {
        const [angleDeg] = args;
        if (angleDeg === undefined || Number.isNaN(angleDeg)) return null;
        step = { ...IDENTITY_TRANSFORM, c: Math.tan((angleDeg * Math.PI) / 180) };
        break;
      }
      case 'skewY': {
        const [angleDeg] = args;
        if (angleDeg === undefined || Number.isNaN(angleDeg)) return null;
        step = { ...IDENTITY_TRANSFORM, b: Math.tan((angleDeg * Math.PI) / 180) };
        break;
      }
      default:
        return null;
    }
    result = composeTransforms(step, result);
  }

  // 지원 함수를 모두 제거한 뒤에도 함수 호출 토큰이 남으면 미지원 함수가
  // 섞인 속성이다 — 문서화된 계약대로 null을 반환해 path를 클립에서 제외한다.
  // (함수만 제거하면 `scale(2) perspective(400)` 같은 혼합 속성이 잘못 수용된다)
  const remaining = attrValue.replace(functionPattern, '').trim();
  if (/\w+\s*\(/.test(remaining)) return null;

  return matched ? result : null;
};

/**
 * Affine transform을 점 (x, y) 에 적용한다.
 *
 * @param matrix - 적용할 affine transform
 * @param x      - 변환 전 X 좌표
 * @param y      - 변환 전 Y 좌표
 * @returns 변환된 좌표 `[x', y']`
 */
const applyTransform = (
  matrix: AffineTransform,
  x: number,
  y: number,
): readonly [number, number] => [
  matrix.a * x + matrix.c * y + matrix.e,
  matrix.b * x + matrix.d * y + matrix.f,
];

/**
 * 절대 좌표 명령 시퀀스를 M/L/C/Q/Z 정규형 `d` 문자열로 직렬화한다.
 *
 * H/V 는 L 로 직렬화하고(`makeAbsolute` 가 x/y 를 채워준다),
 * S/T 는 `pdf/svg-to-pdf-ops.ts`와 동일한 SVG 명세 반사 규칙으로 확장한다 —
 * S 의 첫 제어점은 직전 C/S 의 두 번째 제어점(그 외 커맨드는 현재 점)을
 * 현재 점에 대해 반사하고, T 의 제어점은 직전 Q/T 의 제어점을 반사한다.
 * 반사는 원본 좌표에서 수행한 뒤 transform 을 적용한다(affine 이므로 순서 무관).
 * Elliptical arc(A) 는 직선 근사 없이 건너뛴다.
 * 좌표에는 항상 {@link matrix} 를 적용한 뒤 6자리 소수로 반올림한다.
 *
 * @param commands - `makeAbsolute` 로 절대 좌표화된 명령 배열
 * @param matrix   - 각 좌표에 적용할 affine transform
 * @returns 직렬화된 `d` 문자열. 유효한 토큰이 없으면 빈 문자열.
 */
const serializeCommands = (
  commands: readonly CommandMadeAbsolute[],
  matrix: AffineTransform,
): string => {
  const tokens: string[] = [];

  let curX = 0;
  let curY = 0;
  let subpathStartX = 0;
  let subpathStartY = 0;
  let prevCubicCtrlX = 0;
  let prevCubicCtrlY = 0;
  let prevQuadCtrlX = 0;
  let prevQuadCtrlY = 0;
  let lastWasCubic = false;
  let lastWasQuad = false;

  for (const cmd of commands) {
    switch (cmd.code) {
      case 'M': {
        const [x, y] = applyTransform(matrix, cmd.x, cmd.y);
        tokens.push(`M ${fmt(x)} ${fmt(y)}`);
        curX = cmd.x;
        curY = cmd.y;
        subpathStartX = curX;
        subpathStartY = curY;
        prevCubicCtrlX = curX;
        prevCubicCtrlY = curY;
        prevQuadCtrlX = curX;
        prevQuadCtrlY = curY;
        lastWasCubic = false;
        lastWasQuad = false;
        break;
      }
      case 'L': {
        const [x, y] = applyTransform(matrix, cmd.x, cmd.y);
        tokens.push(`L ${fmt(x)} ${fmt(y)}`);
        curX = cmd.x;
        curY = cmd.y;
        prevCubicCtrlX = curX;
        prevCubicCtrlY = curY;
        prevQuadCtrlX = curX;
        prevQuadCtrlY = curY;
        lastWasCubic = false;
        lastWasQuad = false;
        break;
      }
      case 'H': {
        const [x, y] = applyTransform(matrix, cmd.x, cmd.y);
        tokens.push(`L ${fmt(x)} ${fmt(y)}`);
        curX = cmd.x;
        curY = cmd.y;
        prevCubicCtrlX = curX;
        prevCubicCtrlY = curY;
        prevQuadCtrlX = curX;
        prevQuadCtrlY = curY;
        lastWasCubic = false;
        lastWasQuad = false;
        break;
      }
      case 'V': {
        const [x, y] = applyTransform(matrix, cmd.x, cmd.y);
        tokens.push(`L ${fmt(x)} ${fmt(y)}`);
        curX = cmd.x;
        curY = cmd.y;
        prevCubicCtrlX = curX;
        prevCubicCtrlY = curY;
        prevQuadCtrlX = curX;
        prevQuadCtrlY = curY;
        lastWasCubic = false;
        lastWasQuad = false;
        break;
      }
      case 'C': {
        const [x1, y1] = applyTransform(matrix, cmd.x1, cmd.y1);
        const [x2, y2] = applyTransform(matrix, cmd.x2, cmd.y2);
        const [x, y] = applyTransform(matrix, cmd.x, cmd.y);
        tokens.push(`C ${fmt(x1)} ${fmt(y1)} ${fmt(x2)} ${fmt(y2)} ${fmt(x)} ${fmt(y)}`);
        curX = cmd.x;
        curY = cmd.y;
        prevCubicCtrlX = cmd.x2;
        prevCubicCtrlY = cmd.y2;
        lastWasCubic = true;
        lastWasQuad = false;
        break;
      }
      case 'S': {
        // SVG spec: 직전 커맨드가 C/S가 아니면 현재 점이 첫 제어점이 된다
        if (!lastWasCubic) {
          prevCubicCtrlX = curX;
          prevCubicCtrlY = curY;
        }
        const x1 = 2 * curX - prevCubicCtrlX;
        const y1 = 2 * curY - prevCubicCtrlY;
        const [tx1, ty1] = applyTransform(matrix, x1, y1);
        const [x2, y2] = applyTransform(matrix, cmd.x2, cmd.y2);
        const [x, y] = applyTransform(matrix, cmd.x, cmd.y);
        tokens.push(`C ${fmt(tx1)} ${fmt(ty1)} ${fmt(x2)} ${fmt(y2)} ${fmt(x)} ${fmt(y)}`);
        curX = cmd.x;
        curY = cmd.y;
        prevCubicCtrlX = cmd.x2;
        prevCubicCtrlY = cmd.y2;
        lastWasCubic = true;
        lastWasQuad = false;
        break;
      }
      case 'Q': {
        const [x1, y1] = applyTransform(matrix, cmd.x1, cmd.y1);
        const [x, y] = applyTransform(matrix, cmd.x, cmd.y);
        tokens.push(`Q ${fmt(x1)} ${fmt(y1)} ${fmt(x)} ${fmt(y)}`);
        curX = cmd.x;
        curY = cmd.y;
        prevQuadCtrlX = cmd.x1;
        prevQuadCtrlY = cmd.y1;
        lastWasQuad = true;
        lastWasCubic = false;
        break;
      }
      case 'T': {
        // SVG spec: 직전 커맨드가 Q/T가 아니면 현재 점이 제어점이 된다
        if (!lastWasQuad) {
          prevQuadCtrlX = curX;
          prevQuadCtrlY = curY;
        }
        const qx = 2 * curX - prevQuadCtrlX;
        const qy = 2 * curY - prevQuadCtrlY;
        const [tx, ty] = applyTransform(matrix, qx, qy);
        const [x, y] = applyTransform(matrix, cmd.x, cmd.y);
        tokens.push(`Q ${fmt(tx)} ${fmt(ty)} ${fmt(x)} ${fmt(y)}`);
        curX = cmd.x;
        curY = cmd.y;
        prevQuadCtrlX = qx;
        prevQuadCtrlY = qy;
        lastWasQuad = true;
        lastWasCubic = false;
        break;
      }
      case 'Z': {
        tokens.push('Z');
        // SVG spec: closepath는 현재 점을 서브패스 시작점으로 되돌린다 —
        // 다음 커맨드의 반사 대상도 이 복귀 점이므로 추적 상태를 여기에 둔다.
        curX = subpathStartX;
        curY = subpathStartY;
        prevCubicCtrlX = curX;
        prevCubicCtrlY = curY;
        prevQuadCtrlX = curX;
        prevQuadCtrlY = curY;
        lastWasCubic = false;
        lastWasQuad = false;
        break;
      }
      default:
        // Elliptical arc — 벡터 클립 소스(potrace/Inkscape)에서는 발생하지 않는다
        break;
    }
  }

  return tokens.join(' ');
};
/**
 * SVG 파일에서 `<path>` 요소의 `d` 속성값을 추출한다.
 *
 * 정규식으로 `<path d="...">` 패턴을 찾고, 못 찾으면 일반 `d="..."` 패턴으로
 * 폴백한다. 파일 읽기 실패 또는 매칭 실패 시 `null`을 반환한다.
 *
 * @param svgFilePath - SVG 파일 절대 경로
 * @returns `d` 속성값 문자열, 또는 `null`
 *
 * @example
 * ```ts
 * const d = await extractSvgPathData('/tmp/clipping_path_123.svg');
 * if (d) {
 *   const ops = transformSvgPathToPdfOps(d, transX, transY);
 * }
 * ```
 */
export async function extractSvgPathData(svgFilePath: string): Promise<string | null> {
  try {
    const content = await fs.readFile(svgFilePath, 'utf-8');

    let match = content.match(/<path[^>]*\bd\s*=\s*["']([^"']+)["']/i);

    if (!match) {
      match = content.match(/\bd\s*=\s*["']([^"']+)["']/);
    }

    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * 단일 path `d` 문자열을 절대 좌표로 정규화하고 matrix 를 적용해 직렬화한다.
 *
 * 각 `<path>` 를 개별적으로 파싱하는 것이 핵심이다. 한 번에 이어 붙이면
 * SVG 명세상 첫 `m` 외의 하위 `m` 명령이 "이전 하위 경로의 끝점 기준
 * 상대 이동"으로 해석되어 path 들이 표류(drift)한다.
 *
 * @param dValue - `<path>` 의 `d` 속성값
 * @param matrix - d 좌표에 적용할 affine transform (viewBox 공간으로)
 * @returns M/L/C/Q/Z 정규형 `d` 문자열, 파싱 실패 시 빈 문자열
 */
const serializeSinglePath = (
  dValue: string,
  matrix: AffineTransform,
): string => {
  const commands = parseSvgPathCommands(dValue);
  if (commands === null) return '';
  return serializeCommands(commands, matrix);
};

/**
 * SVG 파일의 모든 `<path>` 요소를 좌표계에 맞춰 정규화한 뒤 하나의
 * `d` 문자열로 합성하여 반환한다.
 *
 * Inkscape 가 EPS 를 SVG 로 변환하면 path `d` 좌표는 원본 PostScript
 * 사용자 공간에 남고 실제 viewBox 매핑은 각 `<path>` 의
 * `transform="matrix(...)"` 속성에 들어간다. potrace 는 부모 `<g>` 의
 * `translate()+scale()` 로 좌표계를 이동한다. 이 함수는 두 형태를 모두
 * 파싱해 d 좌표를 **viewBox 공간의 절대 좌표**로 정규화한다.
 *
 * 또한 각 `<path>` 를 개별적으로 파싱한다. 이전 구현은 모든 `d` 값을
 * 공백으로 이어 붙인 뒤 한 번에 파싱했는데, SVG 명세상 첫 `m` 을 제외한
 * 모든 하위 `m` 명령은 이전 하위 경로의 끝점을 기준으로 상대 이동하므로
 * path 들이 의도치 않게 표류했다.
 *
 * 추출 로직:
 * 1. SVG 루트의 `viewBox="x y w h"` 또는 `width`/`height` 파싱
 * 2. `<g>`/`<path>` 계층의 `transform` 속성 파싱 → affine matrix 합성
 * 3. 각 `<path>` `d` 를 개별 파싱 → `makeAbsolute` → matrix 적용 →
 *    M/L/C/Q/Z 정규형으로 직렬화
 *
 * @param svgFilePath - SVG 파일 절대 경로
 * @returns `{ d, viewBoxWidth, viewBoxHeight }` 또는 `null`
 *
 * @example
 * ```ts
 * const result = await extractSvgPathDataEx('/tmp/inkscape_export.svg');
 * if (result) {
 *   const scaleX = pageWidthPt / result.viewBoxWidth;
 *   const ops = transformSvgPathToPdfOps(result.d, transX, transY);
 * }
 * ```
 */
export async function extractSvgPathDataEx(
  svgFilePath: string,
): Promise<SvgPathDataEx | null> {
  try {
    const content = await fs.readFile(svgFilePath, 'utf-8');

    const viewBoxMatch = content.match(/viewBox="([^"]+)"/);
    const widthMatch = content.match(/\swidth="([^"]+)"/);
    const heightMatch = content.match(/\sheight="([^"]+)"/);

    let viewBoxWidth = 0;
    let viewBoxHeight = 0;

    if (viewBoxMatch) {
      const parts = viewBoxMatch[1]!.split(/[\s,]+/);
      viewBoxWidth = parseFloat(parts[2] ?? '0');
      viewBoxHeight = parseFloat(parts[3] ?? '0');
    }

    if (viewBoxWidth <= 0 && widthMatch) {
      viewBoxWidth = parseFloat(widthMatch[1] ?? '0');
    }
    if (viewBoxHeight <= 0 && heightMatch) {
      viewBoxHeight = parseFloat(heightMatch[1] ?? '0');
    }

    // `<g ...>` / `</g>` / `<path ...>` 태그를 문서 순서대로 스캔하며
    // 각 `<path>` 에 자신의 transform + 조상 <g> transform 을 합성 적용한다.
    const dParts: string[] = [];
    const groupStack: (AffineTransform | null)[] = [];

    for (const match of content.matchAll(STRUCTURAL_TAG_PATTERN)) {
      if (match[1] !== undefined) {
        // <g ...> — transform 속성이 없으면 IDENTITY, 파싱 실패면 null
        const attr = match[1].match(attributePattern('transform'))?.[1] ?? null;
        groupStack.push(attr === null ? IDENTITY_TRANSFORM : parseSvgTransform(attr));
      } else if (match[2] !== undefined) {
        // <path ...> — 파싱 불가 transform 이 조상에 하나라 있으면 건너뛴다
        if (groupStack.includes(null)) continue;

        const ownAttr = match[2].match(attributePattern('transform'))?.[1] ?? null;
        // 속성이 없으면 IDENTITY, 있으면 파싱 (실패 시 null)
        const ownMatrix = ownAttr === null ? IDENTITY_TRANSFORM : parseSvgTransform(ownAttr);

        const dMatch = match[2].match(attributePattern('d'));
        if (dMatch === null) continue;
        const dValue = dMatch[1] ?? '';
        if (ownMatrix === null || dValue.trim().length === 0) continue;

        // 조상 <g> transform 들을 바깥부터 안쪽 순서로 합성
        let composed = ownMatrix;
        for (let i = groupStack.length - 1; i >= 0; i -= 1) {
          const ancestor = groupStack[i];
          if (ancestor !== null && ancestor !== undefined) {
            composed = composeTransforms(composed, ancestor);
          }
        }

        const serialized = serializeSinglePath(dValue, composed);
        if (serialized.length > 0) {
          dParts.push(serialized);
        }
      } else {
        // </g>
        groupStack.pop();
      }
    }

    if (dParts.length === 0) {
      return null;
    }

    return {
      d: dParts.join(' '),
      viewBoxWidth,
      viewBoxHeight,
    };
  } catch {
    return null;
  }
}