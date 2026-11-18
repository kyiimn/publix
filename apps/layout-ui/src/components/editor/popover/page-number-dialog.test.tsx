import { describe, expect, it } from 'vitest';
import { buildPageNumberAssignments } from './page-number-dialog';

describe('buildPageNumberAssignments', () => {
  it('미편집 행은 배정에서 제외한다 (auto 페이지 번호 하락 방지)', () => {
    const pages = [
      { id: 'p1', pageNumber: 1, explicit: true },
      { id: 'p2', pageNumber: 2, explicit: false },
    ];
    const result = buildPageNumberAssignments(pages, { p1: '2', p2: '2' }, new Set(['p1']));
    expect(result).toEqual([{ id: 'p1', pageNumber: 2 }]);
  });

  it('auto 페이지를 숫자로 편집하면 explicit으로 전환한다', () => {
    const pages = [{ id: 'p2', pageNumber: 2, explicit: false }];
    const result = buildPageNumberAssignments(pages, { p2: '2' }, new Set(['p2']));
    expect(result).toEqual([{ id: 'p2', pageNumber: 2 }]);
  });

  it('explicit 페이지를 비우면 auto로 전환한다', () => {
    const pages = [{ id: 'p1', pageNumber: 1, explicit: true }];
    const result = buildPageNumberAssignments(pages, { p1: '' }, new Set(['p1']));
    expect(result).toEqual([{ id: 'p1' }]);
  });

  it('이미 auto인 페이지를 비워도 배정을 만들지 않는다', () => {
    const pages = [{ id: 'p2', pageNumber: 2, explicit: false }];
    const result = buildPageNumberAssignments(pages, { p2: '' }, new Set(['p2']));
    expect(result).toEqual([]);
  });

  it('explicit 페이지를 같은 번호로 재입력하면 배정을 만들지 않는다', () => {
    const pages = [{ id: 'p1', pageNumber: 1, explicit: true }];
    const result = buildPageNumberAssignments(pages, { p1: '1' }, new Set(['p1']));
    expect(result).toEqual([]);
  });
});
