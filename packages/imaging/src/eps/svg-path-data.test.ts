import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractSvgPathData, extractSvgPathDataEx } from './svg-path-data.js';

/**
 * 임시 SVG 파일을 만들어 extractSvgPathDataEx 로 파싱하는 헬퍼.
 *
 * @param svg - SVG 문서 전체 문자열
 * @returns 파싱 결과 (파일은 테스트 종료 시 삭제)
 */
const parseSvg = async (svg: string) => {
  const filePath = join(tmpdir(), `svg-path-test-${Date.now()}-${Math.random().toString(36).slice(2)}.svg`);
  await fs.writeFile(filePath, svg, 'utf-8');
  try {
    return await extractSvgPathDataEx(filePath);
  } finally {
    await fs.rm(filePath, { force: true });
  }
};

describe('extractSvgPathDataEx — transform 정규화', () => {
  it('Inkscape 형태: path transform="matrix()" 를 d 좌표에 적용한다', async () => {
    // CorelDRAW EPS → Inkscape 변환 실측 형태.
    // d 좌표는 PostScript 공간(원점 오프셋, Y-Up)에 있고
    // matrix 가 이를 viewBox(0 0 100 50) 공간으로 매핑한다.
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">
        <g>
          <path d="m 100,300 L 200,300 L 200,350 z"
                transform="matrix(0.1,0,0,-0.1,0,50)" />
        </g>
      </svg>`);

    expect(result).not.toBeNull();
    expect(result?.viewBoxWidth).toBe(100);
    expect(result?.viewBoxHeight).toBe(50);

    // (100,300) → (0.1*100+0, 0+(-0.1*300+50)) = (10, 20)
    // (200,300) → (20, 20), (200,350) → (20, 15)
    expect(result?.d).toBe('M 10 20 L 20 20 L 20 15 Z');
  });

  it('potrace 형태: 부모 <g transform="translate scale"> 를 적용한다', async () => {
    const result = await parseSvg(`
      <svg version="1.0" xmlns="http://www.w3.org/2000/svg"
           width="100pt" height="50pt" viewBox="0 0 100 50">
        <g transform="translate(0,50) scale(1,-1)" fill="#000000" stroke="none">
          <path d="M 10 10 L 30 10 L 30 20 z"/>
        </g>
      </svg>`);

    expect(result).not.toBeNull();
    // translate(0,50)·scale(1,-1): (x,y) → (x, 50 - y)
    // (10,10) → (10,40), (30,10) → (30,40), (30,20) → (30,30)
    expect(result?.d).toBe('M 10 40 L 30 40 L 30 30 Z');
  });

  it('중첩 <g> transform 을 문서 순서대로 합성한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
        <g transform="translate(5,0)">
          <g transform="scale(2)">
            <path d="M 1 1 L 2 1 L 2 2 z"/>
          </g>
        </g>
      </svg>`);

    expect(result).not.toBeNull();
    // 바깥 <g translate(5,0)>, 안쪽 <g scale(2)>:
    // 점 → scale(2) 먼저 → translate(5,0) 나중
    // (1,1) → (2,2) → (7,2)
    expect(result?.d).toBe('M 7 2 L 9 2 L 9 4 Z');
  });

  it('path 마다 개별 파싱 — 상대 m 이 이전 path 끝점을 따라가지 않는다', async () => {
    // 두 path 모두 상대 m 으로 시작. 결합 파싱이라면 두 번째 path 가
    // 첫 번째 path 의 끝점(40,40) 만큼 표류해야 한다.
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="50" height="50" viewBox="0 0 50 50">
        <path d="m 10,10 L 40,40 z"/>
        <path d="m 10,10 L 20,20 z"/>
      </svg>`);

    expect(result).not.toBeNull();
    // 두 path 모두 동일한 시작점 (10,10) 에서 시작해야 한다
    expect(result?.d).toContain('M 10 10 L 40 40 Z');
    expect(result?.d).toContain('M 10 10 L 20 20 Z');
  });

  it('H/V 명령을 L 로 정규화한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 10 10 H 30 V 20 L 40 20 z"/>
      </svg>`);

    expect(result).not.toBeNull();
    expect(result?.d).toBe('M 10 10 L 30 10 L 30 20 L 40 20 Z');
  });

  it('transform 파싱 불가 시 해당 path 를 클립에서 제외한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 0 0 L 10 0 L 10 10 z" transform="perspective(400)"/>
        <path d="M 20 20 L 30 20 L 30 30 z"/>
      </svg>`);

    expect(result).not.toBeNull();
    expect(result?.d).toBe('M 20 20 L 30 20 L 30 30 Z');
  });

  it('path 가 없으면 null 을 반환한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <rect width="10" height="10"/>
      </svg>`);
    expect(result).toBeNull();
  });

  it('viewBox 없으면 width/height 속성으로 대체한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="120" height="80">
        <path d="M 0 0 L 10 0 L 10 10 z"/>
      </svg>`);
    expect(result?.viewBoxWidth).toBe(120);
    expect(result?.viewBoxHeight).toBe(80);
  });
});

describe('extractSvgPathDataEx — 나머지 커맨드 직렬화', () => {
  it('Cubic Bézier(C) 커맨드를 정규형으로 직렬화한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 0 0 C 10 0 20 10 30 10"/>
      </svg>`);
    expect(result?.d).toBe('M 0 0 C 10 0 20 10 30 10');
  });

  it('Quadratic(Q) 커맨드를 정규형으로 직렬화한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 0 0 Q 5 10 10 0"/>
      </svg>`);
    expect(result?.d).toBe('M 0 0 Q 5 10 10 0');
  });

  it('Smooth cubic(S)는 직전 제어점을 반사해 C로 확장한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 0 0 C 10 10 20 10 30 0 S 50 0 60 10"/>
      </svg>`);
    expect(result?.d).toBe('M 0 0 C 10 10 20 10 30 0 C 40 -10 50 0 60 10');
  });

  it('직전 커맨드가 C가 아닌 S는 현재 점을 첫 제어점으로 반사한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 0 0 S 20 0 30 10"/>
      </svg>`);
    expect(result?.d).toBe('M 0 0 C 0 0 20 0 30 10');
  });

  it('Smooth quadratic(T)는 직전 제어점을 반사해 Q로 확장한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 0 0 Q 10 10 20 0 T 40 0"/>
      </svg>`);
    expect(result?.d).toBe('M 0 0 Q 10 10 20 0 Q 30 -10 40 0');
  });

  it('직전 커맨드가 Q가 아닌 T는 현재 점을 제어점으로 반사한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 0 0 T 40 0"/>
      </svg>`);
    expect(result?.d).toBe('M 0 0 Q 0 0 40 0');
  });

  it('Elliptical arc(A)는 직렬화에서 건너뛴다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 0 0 A 5 5 0 0 1 10 10"/>
      </svg>`);
    expect(result?.d).toBe('M 0 0');
  });
});

describe('extractSvgPathDataEx — transform 함수 분기', () => {
  it('rotate(180)은 점을 원점 대칭으로 뒤집는다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 10 0 L 20 0" transform="rotate(180)"/>
      </svg>`);
    expect(result?.d).toBe('M -10 0 L -20 0');
  });

  it('미지원 transform 함수가 섞이면 path를 클립에서 제외한다', async () => {
    const result = await parseSvg(`
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <path d="M 0 0 L 10 0" transform="scale(2) perspective(400)"/>
      </svg>`);
    expect(result).toBeNull();
  });
});

describe('extractSvgPathData — 원시 d 속성 추출', () => {
  const writeSvg = async (svg: string): Promise<string> => {
    const filePath = join(tmpdir(), `svg-path-raw-${Date.now()}-${Math.random().toString(36).slice(2)}.svg`);
    await fs.writeFile(filePath, svg, 'utf-8');
    return filePath;
  };

  it('path 요소의 d 속성값을 반환한다', async () => {
    const file = await writeSvg('<svg><path d="M 0 0 L 10 10"/></svg>');
    try {
      await expect(extractSvgPathData(file)).resolves.toBe('M 0 0 L 10 10');
    } finally {
      await fs.rm(file, { force: true });
    }
  });

  it('path가 없으면 일반 d 속성으로 폴백한다', async () => {
    const file = await writeSvg('<svg><g d="M 5 5"/></svg>');
    try {
      await expect(extractSvgPathData(file)).resolves.toBe('M 5 5');
    } finally {
      await fs.rm(file, { force: true });
    }
  });

  it('d 속성이 없으면 null을 반환한다', async () => {
    const file = await writeSvg('<svg><rect/></svg>');
    try {
      await expect(extractSvgPathData(file)).resolves.toBeNull();
    } finally {
      await fs.rm(file, { force: true });
    }
  });

  it('파일이 없으면 null을 반환한다', async () => {
    await expect(extractSvgPathData('/nonexistent/absent.svg')).resolves.toBeNull();
  });
});