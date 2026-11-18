import { describe, expect, it } from 'vitest';
import {
  applyNumberAssignments,
  applyPushedNumbers,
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

  it('insertPage: explicit 문서에 auto 삽입 시 충돌을 밀기로 해소한다 ([1,2,2]→[1,2,3])', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    const auto = makePage('pN');
    const result = insertPage(pages, auto, 'p1');
    expect(result.map((page) => page.id)).toEqual(['p1', 'pN', 'p2']);
    expect(result[0]?.pageNumber).toBe(1);
    expect(result[1]?.pageNumber).toBeUndefined();
    expect(result[2]?.pageNumber).toBe(3); // p2가 2→3으로 밀림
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

  it('reorderPageAsAuto: 드래그한 페이지를 auto로 전환해 충돌을 밀기로 해소한다 ([1,1,2]→[1,2,3])', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2), makePage('p3', 3)];
    const result = reorderPageAsAuto(pages, ['p3', 'p1', 'p2'], 'p3');
    expect(result.map((page) => page.id)).toEqual(['p3', 'p1', 'p2']);
    expect(result[0]?.pageNumber).toBeUndefined(); // p3 → auto(유효 1)
    expect(result[1]?.pageNumber).toBe(2); // p1이 1→2로 밀림
    expect(result[2]?.pageNumber).toBe(3); // p2가 2→3으로 밀림
  });

  it('applyNumberAssignments: 재정렬 + auto 전환(번호 키 삭제)을 반영한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2), makePage('p3', 3)];
    const result = applyNumberAssignments(pages, [
      { id: 'p3', pageNumber: 1 },
      { id: 'p2' },
    ]);
    expect(result.map((page) => page.id)).toEqual(['p3', 'p1', 'p2']);
    expect(result.find((page) => page.id === 'p3')?.pageNumber).toBe(1);
    expect(result.find((page) => page.id === 'p1')?.pageNumber).toBe(1);
    expect(result.find((page) => page.id === 'p2')?.pageNumber).toBeUndefined();
  });

  it('applyPushedNumbers: 밀린 번호를 적용하되 width/스타일을 보존한다', () => {
    const pages = [
      makePage('p1', 1, { width: 210, textStyle: { fontSize: 5 } }),
      makePage('p2', 2, { width: 220 }),
      makePage('p3', 3, { width: 230 }),
    ];
    const pushed = [
      { id: 'p1', pageNumber: 2 },
      { id: 'p2', pageNumber: 3 },
      { id: 'p3', pageNumber: 4 },
    ];
    const result = applyPushedNumbers(pages, pushed);
    expect(result.map((page) => page.id)).toEqual(['p1', 'p2', 'p3']);
    expect(result[0]?.pageNumber).toBe(2);
    expect(result[0]?.width).toBe(210);
    expect(result[0]?.textStyle).toEqual({ fontSize: 5 });
    expect(result[1]?.pageNumber).toBe(3);
    expect(result[1]?.width).toBe(220);
    expect(result[2]?.pageNumber).toBe(4);
    expect(result[2]?.width).toBe(230);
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
