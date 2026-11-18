import { describe, expect, it } from 'vitest';
import {
  applyNumberAssignments,
  insertPage,
  reorderPageAsAuto,
  resolveNumberAssignments,
  type PageData,
} from './page-edit-ops';

/**
 * 최소 필수 필드를 채운 테스트용 PageData 픽스처를 만든다.
 *
 * @param id - 페이지 id
 * @param pageNumber - 면 번호 (미지정 시 auto)
 * @param overrides - width/height/스타일 등 추가 오버라이드
 * @returns 완전한 PageData
 */
const makePage = (
  id: string,
  pageNumber?: number,
  overrides: Partial<PageData> = {},
): PageData => ({
  id,
  ...(pageNumber !== undefined ? { pageNumber } : {}),
  width: 200,
  height: 280,
  columns: 3,
  gap: 5,
  paragraphStyle: {},
  textStyle: {},
  children: [],
  ...overrides,
});

describe('page-edit-ops', () => {
  it('insertPage: auto 페이지를 활성 면 바로 뒤에 삽입한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    const auto = makePage('pN');
    const result = insertPage(pages, auto, 'p1');
    expect(result.map((page) => page.id)).toEqual(['p1', 'pN', 'p2']);
    expect(result[1]?.pageNumber).toBeUndefined();
  });

  it('insertPage: explicit 문서에 auto 삽입 시 충돌을 null 처리로 해소한다 ([1,2,2]→[1,2,3])', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    const auto = makePage('pN');
    const result = insertPage(pages, auto, 'p1');
    expect(result.map((page) => page.id)).toEqual(['p1', 'pN', 'p2']);
    expect(result[0]?.pageNumber).toBe(1);
    expect(result[1]?.pageNumber).toBeUndefined();
    expect(result[2]?.pageNumber).toBeUndefined(); // p2는 중복으로 auto(임시 3)
  });

  it('insertPage: 공백(gap)이 있으면 auto가 그 번호를 채운다 (충돌 없음)', () => {
    const pages = [makePage('p1', 1), makePage('p3', 3)];
    const auto = makePage('pN');
    const result = insertPage(pages, auto, 'p1');
    expect(result.map((page) => page.id)).toEqual(['p1', 'pN', 'p3']);
    expect(result[0]?.pageNumber).toBe(1);
    expect(result[1]?.pageNumber).toBeUndefined();
    expect(result[2]?.pageNumber).toBe(3);
  });

  it('insertPage: explicit 페이지를 그 번호 위치로 정렬해 삽입한다', () => {
    const pages = [makePage('p1', 1), makePage('p3', 3)];
    const explicit = makePage('p2', 2);
    const result = insertPage(pages, explicit, null);
    expect(result.map((page) => page.id)).toEqual(['p1', 'p2', 'p3']);
    expect(result.find((page) => page.id === 'p2')?.pageNumber).toBe(2);
  });

  it('reorderPageAsAuto: 드래그한 페이지를 auto로 전환하고 무효 번호를 null 처리한다 ([1,1,2]→유효[1,2,3])', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2), makePage('p3', 3)];
    const result = reorderPageAsAuto(pages, ['p3', 'p1', 'p2'], 'p3');
    expect(result.map((page) => page.id)).toEqual(['p3', 'p1', 'p2']);
    expect(result[0]?.pageNumber).toBeUndefined(); // p3 → auto(유효 1)
    expect(result[1]?.pageNumber).toBeUndefined(); // p1은 역행·중복으로 auto(임시 2)
    expect(result[2]?.pageNumber).toBeUndefined(); // p2도 auto(임시 3)
  });

  it('applyNumberAssignments: 재정렬 + 무효 번호 null 처리(번호 키 삭제)를 반영한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2), makePage('p3', 3)];
    const result = applyNumberAssignments(pages, [
      { id: 'p3', pageNumber: 1 },
      { id: 'p2' },
    ]);
    expect(result.map((page) => page.id)).toEqual(['p3', 'p1', 'p2']);
    expect(result.find((page) => page.id === 'p3')?.pageNumber).toBe(1);
    expect(result.find((page) => page.id === 'p1')?.pageNumber).toBeUndefined(); // 중복 → auto
    expect(result.find((page) => page.id === 'p2')?.pageNumber).toBeUndefined();
  });

  it('reorderPageAsAuto: 알 수 없는 id면 Error를 던진다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    expect(() => reorderPageAsAuto(pages, ['p1', 'zz'], 'p1')).toThrow(
      /unknown page id/,
    );
  });

  it('reorderPageAsAuto: 길이 불일치면 Error를 던진다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    expect(() => reorderPageAsAuto(pages, ['p1'], 'p1')).toThrow(
      /length does not match/,
    );
  });

  it('reorderPageAsAuto: 중복 id면 Error를 던진다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    expect(() => reorderPageAsAuto(pages, ['p1', 'p1'], 'p1')).toThrow(
      /duplicate ids/,
    );
  });

  it('resolveNumberAssignments: auto 페이지를 고정하지 않고 유효 번호로 밀어낸다', () => {
    const pages = [makePage('p1', 1), makePage('p2')];
    const result = resolveNumberAssignments(pages, [{ id: 'p1', pageNumber: 2 }]);
    expect(result).toEqual([
      { id: 'p1', pageNumber: 2 },
      { id: 'p2' }, // auto 유지 (I-2)
    ]);
  });

  it('applyNumberAssignments: 미편집 auto 페이지를 explicit으로 바꾸지 않는다', () => {
    const pages = [makePage('p1', 1), makePage('p2')];
    const result = applyNumberAssignments(pages, [{ id: 'p1', pageNumber: 2 }]);
    expect(result.find((page) => page.id === 'p2')?.pageNumber).toBeUndefined();
  });
});
