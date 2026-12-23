import { describe, expect, it } from 'vitest';
import {
  insertPage,
  insertPages,
  reorderPageAsAuto,
  setPageNumber,
  type PageData,
} from '../page/page-edit-ops';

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

  it('setPageNumber: 뒷쪽 번호를 지정하면 공백을 만들고 뒤 페이지를 null 처리한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2), makePage('p3', 3), makePage('p4', 4)];
    const result = setPageNumber(pages, 'p3', 5);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pages.map((page) => page.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(result.pages[0]?.pageNumber).toBe(1);
    expect(result.pages[1]?.pageNumber).toBe(2);
    expect(result.pages[2]?.pageNumber).toBe(5);
    expect(result.pages[3]?.pageNumber).toBeUndefined(); // 뒤 페이지 → auto
  });

  it('setPageNumber: 앞쪽 번호를 지정하면 오류를 반환한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2), makePage('p3', 3)];
    const result = setPageNumber(pages, 'p3', 1);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('front-number');
  });

  it('setPageNumber: 첫 페이지는 어떤 번호든 지정할 수 있다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    const result = setPageNumber(pages, 'p1', 10);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pages[0]?.pageNumber).toBe(10);
    expect(result.pages[1]?.pageNumber).toBeUndefined();
  });

  it('setPageNumber: 같은 번호는 허용하고 뒤 페이지를 null 처리한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2), makePage('p3', 3)];
    const result = setPageNumber(pages, 'p2', 2);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pages[1]?.pageNumber).toBe(2);
    expect(result.pages[2]?.pageNumber).toBeUndefined();
  });

  it('reorderPageAsAuto: 알 수 없는 id면 Error를 던진다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    expect(() => reorderPageAsAuto(pages, ['p1', 'zz'], 'p1')).toThrow(
      /알 수 없는 페이지 id/,
    );
  });

  it('reorderPageAsAuto: 길이 불일치면 Error를 던진다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    expect(() => reorderPageAsAuto(pages, ['p1'], 'p1')).toThrow(
      /길이가 페이지 수와 일치하지 않습니다/,
    );
  });

  it('reorderPageAsAuto: 중복 id면 Error를 던진다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    expect(() => reorderPageAsAuto(pages, ['p1', 'p1'], 'p1')).toThrow(
      /중복된 id/,
    );
  });
});

describe('insertPages', () => {
  it('auto 블록을 활성 면 뒤에 연속 삽입한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    const result = insertPages(
      pages,
      [makePage('pA'), makePage('pB'), makePage('pC')],
      'after-active',
      'p1',
    );
    expect(result.map((page) => page.id)).toEqual(['p1', 'pA', 'pB', 'pC', 'p2']);
    expect(result[1]?.pageNumber).toBeUndefined();
    expect(result[2]?.pageNumber).toBeUndefined();
    expect(result[3]?.pageNumber).toBeUndefined();
  });

  it('before-active는 앵커 면 앞에 삽입한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    const result = insertPages(pages, [makePage('pA')], 'before-active', 'p2');
    expect(result.map((page) => page.id)).toEqual(['p1', 'pA', 'p2']);
  });

  it('after-active 폴백: 앵커가 null이면 문서 끝에 삽입한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    const result = insertPages(pages, [makePage('pA')], 'after-active', null);
    expect(result.map((page) => page.id)).toEqual(['p1', 'p2', 'pA']);
  });

  it('before-active 폴백: 앵커가 null이면 문서 처음에 삽입한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    const result = insertPages(pages, [makePage('pA')], 'before-active', null);
    expect(result.map((page) => page.id)).toEqual(['pA', 'p1', 'p2']);
  });

  it('앵커 id가 무효면 각 위치 폴백(끝/처음)을 따른다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    expect(
      insertPages(pages, [makePage('pA')], 'after-active', 'zzz').map((page) => page.id),
    ).toEqual(['p1', 'p2', 'pA']);
    expect(
      insertPages(pages, [makePage('pA')], 'before-active', 'zzz').map((page) => page.id),
    ).toEqual(['pA', 'p1', 'p2']);
  });

  it('start는 문서 처음, end는 문서 끝에 삽입한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2)];
    expect(insertPages(pages, [makePage('pA')], 'start', 'p1').map((page) => page.id)).toEqual([
      'pA', 'p1', 'p2',
    ]);
    expect(insertPages(pages, [makePage('pB')], 'end', 'p2').map((page) => page.id)).toEqual([
      'p1', 'p2', 'pB',
    ]);
  });

  it('explicit 블록: 첫 면 번호 위치에 블록 전체를 연속 삽입하고 position을 무시한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2), makePage('p3', 3), makePage('p5', 5)];
    const result = insertPages(
      pages,
      [makePage('pX', 4), makePage('pY')],
      'end',
      null,
    );
    expect(result.map((page) => page.id)).toEqual(['p1', 'p2', 'p3', 'pX', 'pY', 'p5']);
    expect(result[3]?.pageNumber).toBe(4);
    expect(result[4]?.pageNumber).toBeUndefined();
  });

  it('explicit 충돌: 기존 5 앞에 explicit 5를 삽입하면 기존 5가 auto로 null 처리된다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 2), makePage('p3', 3), makePage('p4', 4), makePage('p5', 5)];
    const result = insertPages(pages, [makePage('pX', 5)], 'after-active', 'p1');
    const ids = result.map((page) => page.id);
    expect(ids.indexOf('pX')).toBeLessThan(ids.indexOf('p5'));
    expect(result.find((page) => page.id === 'pX')?.pageNumber).toBe(5);
    expect(result.find((page) => page.id === 'p5')?.pageNumber).toBeUndefined();
  });

  it('빈 문서에서도 after-active/before-active/start/end/explicit 삽입이 동작한다', () => {
    for (const pos of ['after-active', 'before-active', 'start', 'end'] as const) {
      const auto = insertPages([], [makePage('p1'), makePage('p2')], pos, null);
      expect(auto.map((page) => page.id)).toEqual(['p1', 'p2']);
    }
    const explicit = insertPages([], [makePage('p3', 3), makePage('p4')], 'end', null);
    expect(explicit.map((page) => page.id)).toEqual(['p3', 'p4']);
    expect(explicit[0]?.pageNumber).toBe(3);
    expect(explicit[1]?.pageNumber).toBeUndefined();
  });

  it('새 페이지가 비면 입력과 같은 내용의 새 배열을 반환한다', () => {
    const pages = [makePage('p1', 1)];
    const result = insertPages(pages, [], 'end', null);
    expect(result).toEqual(pages);
    expect(result).not.toBe(pages);
  });
});
