import { describe, expect, it } from 'vitest';
import type { MasterPageData } from 'layout-element/react';
import type { PageData } from './page-edit-ops';
import type { PageAddDefaults } from '../dialog/page-add-spec';
import {
  buildNewPage,
  buildPageAddDefaults,
  resolveFacingDefaultSpec,
  resolveInheritedMasterId,
  resolveMasterSlotSpec,
  resolveNewPageContext,
} from './page-add-core';

/**
 * 최소 필수 필드를 채운 테스트용 마스터 슬롯 PageData를 만든다.
 *
 * @param overrides - width/columns/여백 등 오버라이드
 * @returns 완전한 PageData
 */
const makeSlot = (overrides: Partial<PageData> = {}): PageData => ({
  width: 200,
  height: 280,
  columns: 3,
  gap: 5,
  paragraphStyle: {},
  textStyle: {},
  children: [],
  ...overrides,
});

/**
 * 테스트용 마스터를 만든다.
 *
 * @param id - 마스터 id
 * @param prefix - 짧은 접두사
 * @param pages - 슬롯 페이지 배열
 * @returns MasterPageData
 */
const makeMaster = (
  id: string,
  prefix: string,
  pages: PageData[],
): MasterPageData => ({
  id,
  prefix,
  name: `마스터 ${prefix}`,
  pages,
});

const baseDefaults: PageAddDefaults = {
  width: 210,
  height: 297,
  paddingTop: 10,
  paddingRight: 10,
  paddingBottom: 10,
  paddingLeft: 10,
  bleedTop: 3,
  bleedRight: 3,
  bleedBottom: 3,
  bleedLeft: 3,
  columns: [190],
  gap: 5,
  paragraphStyle: { textAlign: 'justify' },
  textStyle: { fontSize: 10 },
};

describe('resolveInheritedMasterId', () => {
  const masters = [
    makeMaster('m-a', 'A', [makeSlot()]),
    makeMaster('m-b', 'B', [makeSlot()]),
  ];

  it('활성 면 마스터가 문서 기본 마스터보다 우선한다', () => {
    expect(resolveInheritedMasterId(masters, 'm-b', 'm-a')).toBe('m-b');
  });

  it('활성 면 마스터가 없으면 문서 defaultMasterId를 쓴다', () => {
    expect(resolveInheritedMasterId(masters, undefined, 'm-a')).toBe('m-a');
  });

  it('활성 면 마스터가 목록에 없으면 다음 후보로 넘어간다', () => {
    expect(resolveInheritedMasterId(masters, 'm-x', 'm-a')).toBe('m-a');
  });

  it('모든 후보가 무효면 첫 마스터를 쓴다', () => {
    expect(resolveInheritedMasterId(masters, 'm-x', 'm-y')).toBe('m-a');
    expect(resolveInheritedMasterId(masters, undefined, undefined)).toBe('m-a');
  });

  it('마스터 목록이 비면 null을 반환한다', () => {
    expect(resolveInheritedMasterId([], 'm-a', 'm-a')).toBeNull();
  });
});

describe('resolveMasterSlotSpec', () => {
  it('다중 슬롯 마스터에서 slotPos별 슬롯 여백을 사용한다', () => {
    const master = makeMaster('m-multi', 'M', [
      makeSlot({ paddingLeft: 10, paddingRight: 20 }),
      makeSlot({ paddingLeft: 30, paddingRight: 40 }),
    ]);
    const left = resolveMasterSlotSpec(master, 0, 2, baseDefaults);
    const right = resolveMasterSlotSpec(master, 1, 2, baseDefaults);
    expect(left.paddingLeft).toBe(10);
    expect(left.paddingRight).toBe(20);
    expect(right.paddingLeft).toBe(30);
    expect(right.paddingRight).toBe(40);
  });

  it('슬롯에 없는 여백은 fallback으로 보완한다', () => {
    const master = makeMaster('m-partial', 'P', [
      makeSlot({ paddingLeft: 5, paddingRight: 5 }),
    ]);
    const spec = resolveMasterSlotSpec(master, 0, 1, baseDefaults);
    expect(spec.paddingTop).toBe(10);
    expect(spec.paddingBottom).toBe(10);
    expect(spec.paddingLeft).toBe(5);
  });

  it('숫자 columns는 편집 가능 폭 기준 균등 너비 배열로 변환한다', () => {
    const master = makeMaster('m-cols', 'C', [
      makeSlot({ width: 200, paddingLeft: 10, paddingRight: 10, columns: 3, gap: 6 }),
    ]);
    const spec = resolveMasterSlotSpec(master, 0, 1, baseDefaults);
    expect(spec.columns).toEqual([56, 56, 56]);
  });

  it('배열 columns는 그대로 유지한다', () => {
    const master = makeMaster('m-arr', 'A', [
      makeSlot({ columns: [60, 70, 50] }),
    ]);
    const spec = resolveMasterSlotSpec(master, 0, 1, baseDefaults);
    expect(spec.columns).toEqual([60, 70, 50]);
  });

  it('슬롯 스타일 원값을 반환한다', () => {
    const master = makeMaster('m-style', 'S', [
      makeSlot({
        styleName: 'body',
        paragraphStyle: { textAlign: 'justify' },
        textStyle: { fontSize: 4 },
      }),
    ]);
    const spec = resolveMasterSlotSpec(master, 0, 1, baseDefaults);
    expect(spec.styleName).toBe('body');
    expect(spec.paragraphStyle).toEqual({ textAlign: 'justify' });
    expect(spec.textStyle).toEqual({ fontSize: 4 });
  });

  it('마스터 슬롯이 없으면 fallback을 반환한다', () => {
    const master = makeMaster('m-empty', 'E', []);
    expect(resolveMasterSlotSpec(master, 0, 1, baseDefaults)).toBe(baseDefaults);
  });

  it('단일 슬롯 마스터 + spreadPages=2에서 왼/오른면 여백을 미러링한다', () => {
    const master = makeMaster('m-single', 'S', [
      makeSlot({ width: 210, height: 297, paddingLeft: 24, paddingRight: 12 }),
    ]);
    const left = resolveMasterSlotSpec(master, 0, 2, baseDefaults);
    const right = resolveMasterSlotSpec(master, 1, 2, baseDefaults);
    expect(left.paddingLeft).toBe(12);
    expect(left.paddingRight).toBe(24);
    expect(right.paddingLeft).toBe(24);
    expect(right.paddingRight).toBe(12);
  });

  it('slot.gap이 빈 배열이면 gap과 columns 계산 모두 fallback.gap을 사용한다', () => {
    const master = makeMaster('m-empty-gap', 'G', [
      makeSlot({ width: 200, paddingLeft: 10, paddingRight: 10, columns: 2, gap: [] }),
    ]);
    // fallback.gap=5 → 편집폭 180, 2단, gap 5 → (180 - 5) / 2 = 87.5
    const spec = resolveMasterSlotSpec(master, 0, 1, { ...baseDefaults, gap: 5 });
    expect(spec.gap).toBe(5);
    expect(spec.columns).toEqual([87.5, 87.5]);
  });
});

describe('resolveFacingDefaultSpec', () => {
  const defaults: PageAddDefaults = {
    ...baseDefaults,
    paddingLeft: 10,
    paddingRight: 20,
    bleedLeft: 1,
    bleedRight: 2,
  };

  it('single 방향은 좌우를 그대로 유지한다', () => {
    const spec = resolveFacingDefaultSpec(defaults, 'single');
    expect(spec.paddingLeft).toBe(10);
    expect(spec.paddingRight).toBe(20);
    expect(spec.bleedLeft).toBe(1);
    expect(spec.bleedRight).toBe(2);
  });

  it('left 방향은 좌우 여백·도련을 대칭 반전한다', () => {
    const spec = resolveFacingDefaultSpec(defaults, 'left');
    expect(spec.paddingLeft).toBe(20);
    expect(spec.paddingRight).toBe(10);
    expect(spec.bleedLeft).toBe(2);
    expect(spec.bleedRight).toBe(1);
  });

  it('right 방향은 좌우를 그대로 유지한다', () => {
    const spec = resolveFacingDefaultSpec(defaults, 'right');
    expect(spec.paddingLeft).toBe(10);
    expect(spec.paddingRight).toBe(20);
  });

  it('입력 사양을 mutate하지 않는다', () => {
    const before = { ...defaults };
    resolveFacingDefaultSpec(defaults, 'left');
    expect(defaults).toEqual(before);
  });
});

describe('buildNewPage', () => {
  it('bleed 0은 키를 생략하고 양수는 기록한다', () => {
    const page = buildNewPage(
      { ...baseDefaults, bleedTop: 3, bleedRight: 0, bleedBottom: 0, bleedLeft: 0 },
      { id: 'p1' },
    );
    expect(page.bleedTop).toBe(3);
    expect('bleedRight' in page).toBe(false);
    expect('bleedBottom' in page).toBe(false);
    expect('bleedLeft' in page).toBe(false);
  });

  it('pageNumber·sectionName·masterId가 없으면 키를 만들지 않는다', () => {
    const page = buildNewPage(baseDefaults, { id: 'p1' });
    expect('pageNumber' in page).toBe(false);
    expect('sectionName' in page).toBe(false);
    expect('masterId' in page).toBe(false);
    expect(page.id).toBe('p1');
    expect(page.children).toEqual([]);
  });

  it('빈 섹션명은 생략한다', () => {
    const page = buildNewPage(baseDefaults, { id: 'p1', sectionName: '' });
    expect('sectionName' in page).toBe(false);
  });

  it('explicit 면번호·섹션명을 기록한다', () => {
    const page = buildNewPage(baseDefaults, { id: 'p1', pageNumber: 5, sectionName: '제1장' });
    expect(page.pageNumber).toBe(5);
    expect(page.sectionName).toBe('제1장');
  });

  it('options.masterId가 spec.masterId보다 우선한다', () => {
    const specWithMaster: PageAddDefaults = { ...baseDefaults, masterId: 'm-a' };
    expect(buildNewPage(specWithMaster, { id: 'p1' }).masterId).toBe('m-a');
    expect(buildNewPage(specWithMaster, { id: 'p1', masterId: 'm-b' }).masterId).toBe('m-b');
  });

  it('styleName이 있으면 기록한다', () => {
    const page = buildNewPage({ ...baseDefaults, styleName: 'body' }, { id: 'p1' });
    expect(page.styleName).toBe('body');
  });

  it('columns·paragraphStyle·textStyle은 복제해 N면 생성 시 참조를 공유하지 않는다', () => {
    const p1 = buildNewPage(baseDefaults, { id: 'p1' });
    const p2 = buildNewPage(baseDefaults, { id: 'p2' });
    expect(p1.columns).not.toBe(baseDefaults.columns);
    expect(p1.columns).not.toBe(p2.columns);
    expect(p1.paragraphStyle).not.toBe(baseDefaults.paragraphStyle);
    expect(p1.paragraphStyle).not.toBe(p2.paragraphStyle);
    expect(p1.textStyle).not.toBe(baseDefaults.textStyle);
    expect(p1.textStyle).not.toBe(p2.textStyle);
  });
});

describe('resolveNewPageContext', () => {
  const masterA = makeMaster('m-a', 'A', [
    makeSlot({ width: 180, height: 260, paddingLeft: 5, paddingRight: 5, columns: [170], gap: 5 }),
  ]);
  const masterB = makeMaster('m-b', 'B', [
    makeSlot({ width: 210, height: 297, paddingLeft: 24, paddingRight: 12, columns: [174], gap: 5 }),
  ]);

  it('requestedMasterId가 활성 면 마스터와 defaultMasterId보다 우선한다', () => {
    const result = resolveNewPageContext(
      {
        width: 210,
        height: 297,
        columns: 1,
        gap: 0,
        paragraphStyle: {},
        textStyle: {},
        masters: [masterA, masterB],
        defaultMasterId: 'm-a',
        pages: [makeSlot({ id: 'p1', masterId: 'm-a' })],
      },
      { anchorPageId: 'p1', requestedMasterId: 'm-b' },
    );
    expect(result.masterId).toBe('m-b');
    expect(result.spec.width).toBe(210);
    expect(result.spec.paddingLeft).toBe(24);
  });

  it('masterPagesEnabled가 false면 마스터를 상속하지 않고 facing 기본 사양을 반환한다', () => {
    const result = resolveNewPageContext(
      {
        width: 210,
        height: 297,
        paddingLeft: 24,
        paddingRight: 12,
        columns: 1,
        gap: 0,
        spreadPages: 2,
        paragraphStyle: {},
        textStyle: {},
        masters: [masterB],
        pages: [makeSlot({ id: 'p1', masterId: 'm-b' })],
      },
      { anchorPageId: 'p1', masterPagesEnabled: false },
    );
    expect(result.masterId).toBeNull();
    // p1(오른면) 뒤 → 왼면: 좌우 반전
    expect(result.spec.paddingLeft).toBe(12);
    expect(result.spec.paddingRight).toBe(24);
  });

  it('position에 따라 착지 슬롯의 마스터 기하를 정확히 유도한다 (D-05, 엔진 예측 일치)', () => {
    // 2슬롯 마스터: 슬롯 0(왼면, width 180) / 슬롯 1(오른면, width 210).
    // spread=2 유효 번호: 1·3·… → 슬롯 1(오른면), 2·4·… → 슬롯 0(왼면).
    const multi = makeMaster('m-multi', 'M', [
      makeSlot({ width: 180, height: 260, paddingLeft: 24, paddingRight: 12, columns: [144], gap: 5 }),
      makeSlot({ width: 210, height: 297, paddingLeft: 12, paddingRight: 24, columns: [174], gap: 5 }),
    ]);
    const doc = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      spreadPages: 2,
      paragraphStyle: {},
      textStyle: {},
      masters: [multi],
      defaultMasterId: 'm-multi',
      pages: [makeSlot({ id: 'p1', masterId: 'm-multi' })],
    };

    // start: 착지 유효 번호 1 → 오른면 슬롯(1) → width 210
    const start = resolveNewPageContext(doc, { anchorPageId: 'p1', position: 'start' });
    expect(start.spec.width).toBe(210);
    expect(start.spec.paddingLeft).toBe(12);
    expect(start.spec.paddingRight).toBe(24);

    // end: 착지 유효 번호 2 → 왼면 슬롯(0) → width 180
    const end = resolveNewPageContext(doc, { anchorPageId: 'p1', position: 'end' });
    expect(end.spec.width).toBe(180);
    expect(end.spec.paddingLeft).toBe(24);
    expect(end.spec.paddingRight).toBe(12);

    // before-active(p1 앞): 착지 유효 번호 1 → 오른면 슬롯(1)
    const before = resolveNewPageContext(doc, { anchorPageId: 'p1', position: 'before-active' });
    expect(before.spec.width).toBe(210);

    // after-active(p1 뒤): 착지 유효 번호 2 → 왼면 슬롯(0)
    const after = resolveNewPageContext(doc, { anchorPageId: 'p1', position: 'after-active' });
    expect(after.spec.width).toBe(180);

    // explicit 면번호 지정 시 position은 무시된다(번호 정렬 위치로 예측)
    const explicitSpec = resolveNewPageContext(doc, {
      anchorPageId: 'p1',
      position: 'start',
      requestedPageNumber: 3,
    });
    // 착지 유효 번호 3 → 오른면 슬롯(1) — 'start'를 줬지만 번호 위치가 결정
    expect(explicitSpec.spec.width).toBe(210);
  });
});

describe('buildPageAddDefaults', () => {
  it('문서 사양을 기본값으로 복사한다', () => {
    const defaults = buildPageAddDefaults({
      width: 200,
      height: 280,
      paddingTop: 5,
      paddingRight: 6,
      paddingBottom: 7,
      paddingLeft: 8,
      bleedTop: 1,
      bleedRight: 2,
      bleedBottom: 3,
      bleedLeft: 4,
      columns: 3,
      gap: 6,
      paragraphStyle: { textAlign: 'justify' },
      textStyle: { fontSize: 10 },
      styleName: 'body',
    });
    expect(defaults.width).toBe(200);
    expect(defaults.paddingLeft).toBe(8);
    expect(defaults.bleedRight).toBe(2);
    expect(defaults.columns).toEqual([58, 58, 58]);
    expect(defaults.gap).toBe(6);
    expect(defaults.styleName).toBe('body');
  });

  it('배열 columns는 복제해 반환한다', () => {
    const columns = [60, 70, 50];
    const defaults = buildPageAddDefaults({
      width: 200,
      height: 280,
      columns,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
    });
    expect(defaults.columns).toEqual([60, 70, 50]);
    expect(defaults.columns).not.toBe(columns);
    expect('styleName' in defaults).toBe(false);
  });
});
