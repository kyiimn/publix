import { describe, it, expect } from 'vitest';
import { PDFOperatorNames } from 'pdf-lib';
import { transformSvgPathToPdfOps } from './svg-to-pdf-ops.js';
import { parseSvgPathCommands } from '../lib/svg-parse.js';

/**
 * PDFOperator를 사람이 읽는 형태(`"1 2 c"`)로 직렬화한다.
 * AppendBezierCurve → `x1 y1 x2 y2 x y c`, MoveTo → `x y m`.
 *
 * @param d - SVG path `d` 문자열
 * @returns 공백 연결된 연산 문자열 배열
 */
const serialize = (d: string): string[] =>
  transformSvgPathToPdfOps(d, (x) => x, (y) => y).map((op) => op.toString());

const bezierOps = (d: string): string[] =>
  serialize(d).filter((s) => s.endsWith(PDFOperatorNames.AppendBezierCurve));

describe('transformSvgPathToPdfOps — 기본 커맨드', () => {
  it('M/L/H/V를 m/l 연산자로 변환한다', () => {
    const ops = serialize('M 10 10 L 30 10 H 40 V 20');
    expect(ops[0]).toBe('10 10 m');
    expect(ops[1]).toBe('30 10 l');
    expect(ops[2]).toBe('40 10 l');
    expect(ops[3]).toBe('40 20 l');
  });

  it('h/v 상대 명령을 절대 좌표로 직렬화한다', () => {
    const ops = serialize('M 10 10 h 20 v 10');
    expect(ops[0]).toBe('10 10 m');
    expect(ops[1]).toBe('30 10 l');
    expect(ops[2]).toBe('30 20 l');
  });

  it('transX/transY 변환을 좌표에 적용한다', () => {
    const ops = transformSvgPathToPdfOps('M 0 0 L 1 1', (x) => x + 10, (y) => y + 20)
      .map((op) => op.toString());
    expect(ops[0]).toBe('10 20 m');
    expect(ops[1]).toBe('11 21 l');
  });
});

describe('transformSvgPathToPdfOps — S/T 반사 (SVG spec)', () => {
  it('S after C: 첫 제어점 = 2·현재점 − 직전 두 번째 제어점', () => {
    // M 0 0 → C 2 2 4 4 5 5 (두 번째 제어점 (4,4), 현재 점 (5,5))
    // S 8 8 10 10 → 반사 cp1 = 2·(5,5) − (4,4) = (6,6)
    const [, opS] = bezierOps('M 0 0 C 2 2 4 4 5 5 S 8 8 10 10');
    const coords = opS!.split(' ').map(Number);
    expect(coords[0]).toBe(6);
    expect(coords[1]).toBe(6);
    expect(coords[2]).toBe(8);
    expect(coords[3]).toBe(8);
    expect(coords[4]).toBe(10);
    expect(coords[5]).toBe(10);
  });

  it('S 연쇄: 각 S가 직전 S의 두 번째 제어점을 반사한다', () => {
    // C ... 5 5 → S(x2=(6,6)) cp1=2·(5,5)−(4,4)=(6,6) → S(x2=(9,9)) cp1 = 2·(10,10)−(6,6)=(14,14)
    const [, , opS2] = bezierOps('M 0 0 C 1 1 4 4 5 5 S 6 6 10 10 S 9 9 12 12');
    const coords = opS2!.split(' ').map(Number);
    expect(coords[0]).toBe(14);
    expect(coords[1]).toBe(14);
  });

  it('S after Q — 직전이 Q이므로 반사 대상이 아니고 cp1 = 현재 점', () => {
    // M 0 0 → Q 4 4 5 5 → S 9 9 12 12: cp1 = (5,5) (현재 점 그대로)
    const [, op2] = bezierOps('M 0 0 Q 4 4 5 5 S 9 9 12 12');
    const coords = op2!.split(' ').map(Number);
    expect(coords[0]).toBe(5);
    expect(coords[1]).toBe(5);
  });

  it('T after Q — 제어점을 직전 Q의 제어점에 대해 반사한다', () => {
    // M 0 0 → Q 4 4 5 5 → T 9 9: ctrl = 2·(5,5) − (4,4) = (6,6)
    // cubic elevation: cp1 = (5,5) + 2/3·((6,6)−(5,5)) = (5.6667, 5.6667)
    // Q elevation: cp1 = (0,0) + 2/3·((4,4)−(0,0)) = (2.6667, 2.6667)
    const [op1, op2] = bezierOps('M 0 0 Q 4 4 5 5 T 9 9');
    const c1 = op1!.split(' ').map(Number);
    const c2 = op2!.split(' ').map(Number);
    expect(c1[0]).toBeCloseTo(2 + 2 / 3, 4);
    expect(c1[1]).toBeCloseTo(2 + 2 / 3, 4);
    expect(c1[2]).toBeCloseTo(5 - 2 / 3, 4); // cp2 = (5,5) + 2/3·((4,4)−(5,5)) = 5−2/3
    expect(c1[3]).toBeCloseTo(5 - 2 / 3, 4);
    expect(c1[4]).toBe(5);
    expect(c1[5]).toBe(5);
    expect(c2[0]).toBeCloseTo(5 + 2 / 3, 4);
    expect(c2[1]).toBeCloseTo(5 + 2 / 3, 4);
    expect(c2[4]).toBe(9);
    expect(c2[5]).toBe(9);
  });

  it('T after C — 직전이 C이므로 ctrl = 현재 점 (곡선이 직선으로 퇴화)', () => {
    // M 0 0 → C 6 6 7 7 8 8 → T 12 12: ctrl = (8,8) (반사 대상 아님)
    // cp1 = cp2 = 8 + 2/3·(8−8) = (8,8) — 직선 퇴화
    const [, op2] = bezierOps('M 0 0 C 6 6 7 7 8 8 T 12 12');
    const c2 = op2!.split(' ').map(Number);
    expect(c2[0]).toBe(8);
    expect(c2[1]).toBe(8);
    expect(c2[4]).toBe(12);
  });

  it('S after Z — 반사 대상은 서브패스 시작점 복귀 점이다', () => {
    // M 10 10 → C 1 1 2 2 3 3 → Z (현재 점 = (10,10)) → S 6 6 9 9
    // lastWasCubic=false → prevCubicCtrl = (10,10) → cp1 = 2·(10,10)−(10,10) = (10,10)
    const [, op2] = bezierOps('M 10 10 C 1 1 2 2 3 3 Z S 6 6 9 9');
    const c2 = op2!.split(' ').map(Number);
    expect(c2[0]).toBe(10);
    expect(c2[1]).toBe(10);
    expect(c2[4]).toBe(9);
  });

  it('반복 T는 직전 T의 (반사된) 제어점을 연쇄 반사한다', () => {
    // M 0 0 → Q 2 2 4 4 → T 8 8 (ctrl = 2·(4,4)−(2,2)=(6,6))
    //          → T 12 12 (ctrl = 2·(8,8)−(6,6)=(10,10))
    const [, op2, op3] = bezierOps('M 0 0 Q 2 2 4 4 T 8 8 T 12 12');
    const c2 = op2!.split(' ').map(Number);
    const c3 = op3!.split(' ').map(Number);
    expect(c2[0]).toBeCloseTo(4 + 2 / 3 * 2, 4); // 4 + 2/3·(6−4)
    expect(c3[0]).toBeCloseTo(8 + 2 / 3 * 2, 4); // 8 + 2/3·(10−8)
    expect(c3[4]).toBe(12);
  });
});

describe('transformSvgPathToPdfOps — 경계 케이스', () => {
  it('빈 문자열과 비정상 형식은 빈 배열을 반환한다', () => {
    expect(transformSvgPathToPdfOps('', (x) => x, (y) => y)).toEqual([]);
    expect(transformSvgPathToPdfOps('L 10 10', (x) => x, (y) => y)).toEqual([]);
    expect(transformSvgPathToPdfOps('garbage', (x) => x, (y) => y)).toEqual([]);
  });

  it('지수 표기 좌표를 파싱한다', () => {
    const ops = serialize('M 1e2 5E-1');
    expect(ops[0]).toBe('100 0.5 m');
  });

  it('Z는 closePath 연산자로 변환한다', () => {
    const ops = serialize('M 10 10 L 20 20 Z');
    expect(ops[2]).toBe('h');
  });
});

describe('parseSvgPathCommands — 실패 수렴 계약', () => {
  it('빈/비M 형식은 null, 정상은 커맨드 배열을 반환한다', () => {
    expect(parseSvgPathCommands('')).toBeNull();
    expect(parseSvgPathCommands('  ')).toBeNull();
    expect(parseSvgPathCommands('m 10 10')).not.toBeNull();
    expect(parseSvgPathCommands('M 10 10 Q 4 4 5 5')!.length).toBe(2);
  });

  it('A 명령 후 후속 S/Q 곡선이 A의 종점과 초기화된 반사 상태를 사용한다 (P42 / PDF-B1)', () => {
    const afterCubicArc = serialize('M 0 0 C 0 10 10 10 10 0 A 5 5 0 0 1 30 0 S 40 10 50 0');
    const c1 = afterCubicArc[2]!.split(' ').map(Number);
    // Reflection reset: first control point must equal A endpoint (30, 0), not reflected previous cubic
    expect(c1[0]).toBe(30);
    expect(c1[1]).toBe(0);
    expect(c1[4]).toBe(50);
    expect(c1[5]).toBe(0);

    const afterArcQuad = serialize('M 0 0 A 5 5 0 0 1 20 0 Q 25 10 30 0');
    const q = afterArcQuad[1]!.split(' ').map(Number);
    // Cubic elevation from (20, 0) with Q control (25, 10) -> cpx1 = 20 + 2/3*(5) = 23.3333
    expect(q[0]).toBeCloseTo(20 + (2 / 3) * 5, 3);
    expect(q[4]).toBe(30);
    expect(q[5]).toBe(0);
  });
});