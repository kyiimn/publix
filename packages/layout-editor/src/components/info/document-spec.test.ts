import { describe, expect, it } from 'vitest';
import type { DocumentData, PageData } from 'layout-element/react';
import { resolveInfoDocumentSpec, resolveInfoPageLabel } from './document-spec';

const page = (id: string, patch: Partial<PageData> = {}): PageData => ({
  id, width: 210, height: 297, columns: 1, gap: 0, children: [],
  paddingTop: 10, paddingRight: 20, paddingBottom: 15, paddingLeft: 12,
  bleedTop: 3, bleedRight: 3, bleedBottom: 3, bleedLeft: 0,
  ...patch,
} as PageData);

const makeDoc = (patch: Partial<DocumentData> = {}): DocumentData => ({
  width: 210, height: 297, columns: 1, gap: 0,
  pages: [page('p1'), page('p2', { width: 150, height: 200 })],
  masters: [{ id: 'm1', prefix: 'A', name: '본문', pages: [page('s1'), page('s2', { width: 180 })] }],
  ...patch,
} as DocumentData);

describe('resolveInfoDocumentSpec', () => {
  it('현재 면의 크기·여백·도련을 물리 방향으로 해석한다', () => {
    const spec = resolveInfoDocumentSpec(makeDoc(), { activePageId: 'p2', editingMasterId: null });
    expect(spec).toMatchObject({
      label: '2면',
      pageId: 'p2',
      edgeMode: 'physical',
      initialGeometry: {
        width: 150, height: 200,
        paddingTop: 10, paddingBottom: 15, paddingLeft: 12, paddingRight: 20,
        bleedTop: 3, bleedBottom: 3, bleedLeft: 0, bleedRight: 3,
      },
    });
  });

  it('맞쪽 문서는 안쪽/바깥쪽으로 해석해 좌우 면의 여백·도련 값이 대칭이 된다', () => {
    const doc = makeDoc({
      spreadPages: 2,
      pages: [
        page('p1', { paddingLeft: 12, paddingRight: 20, bleedLeft: 0, bleedRight: 3 }),
        page('p2', { paddingLeft: 20, paddingRight: 12, bleedLeft: 3, bleedRight: 0 }),
      ],
    });
    const specs = ['p1', 'p2'].map((id) =>
      resolveInfoDocumentSpec(doc, { activePageId: id, editingMasterId: null }));
    expect(specs.map((spec) => spec?.edgeMode)).toEqual(['facing', 'facing']);
    expect(specs.map((spec) => spec?.pageId)).toEqual(['p1', 'p2']);
    for (const spec of specs) {
      expect(spec?.initialGeometry).toMatchObject({
        paddingTop: 10, paddingBottom: 15, paddingLeft: 12, paddingRight: 20,
        bleedTop: 3, bleedBottom: 3, bleedLeft: 0, bleedRight: 3,
      });
    }
  });

  it('현재 면이 없으면 첫 면을, 면이 없으면 null을 반환한다', () => {
    expect(resolveInfoDocumentSpec(makeDoc(), { activePageId: null, editingMasterId: null })).toMatchObject({
      label: '1면', pageId: 'p1',
    });
    expect(resolveInfoDocumentSpec(makeDoc({ pages: [] }), { activePageId: null, editingMasterId: null })).toBeNull();
  });

  it('마스터 편집 중에는 편집 중인 슬롯 규격을 해석하고, 없는 마스터는 null이다', () => {
    expect(resolveInfoDocumentSpec(makeDoc(), { activePageId: 's1', editingMasterId: 'm1' })).toMatchObject({
      label: 'A-본문 (왼면)', pageId: 's1', initialGeometry: { width: 210 },
    });
    expect(resolveInfoDocumentSpec(makeDoc(), { activePageId: 's2', editingMasterId: 'm1' })).toMatchObject({
      label: 'A-본문 (오른면)', pageId: 's2', initialGeometry: { width: 180 },
    });
    expect(resolveInfoDocumentSpec(makeDoc(), { activePageId: 's1', editingMasterId: 'missing' })).toBeNull();
    const singleSlot = makeDoc({ masters: [{ id: 'm1', prefix: 'B', name: '표지', pages: [page('s1')] }] });
    expect(resolveInfoDocumentSpec(singleSlot, { activePageId: 's1', editingMasterId: 'm1' })?.label).toBe('B-표지');
    const threeSlot = makeDoc({
      masters: [{ id: 'm1', prefix: 'C', name: '삼면', pages: [page('s1'), page('s2'), page('s3')] }],
    });
    expect(resolveInfoDocumentSpec(threeSlot, { activePageId: 's3', editingMasterId: 'm1' })?.label).toBe('C-삼면 (3면)');
  });

  it('존재하지 않는 activePageId가 주어지면 첫 면 규격으로 폴백한다', () => {
    const spec = resolveInfoDocumentSpec(makeDoc(), { activePageId: 'stale-id', editingMasterId: null });
    expect(spec).toMatchObject({ label: '1면', pageId: 'p1', initialGeometry: { width: 210, height: 297 } });
  });

  it('마스터에 없는 activePageId가 주어지면 첫 슬롯 규격과 라벨로 폴백한다', () => {
    const spec = resolveInfoDocumentSpec(makeDoc(), { activePageId: 'stale-slot', editingMasterId: 'm1' });
    expect(spec).toMatchObject({ label: 'A-본문 (왼면)', pageId: 's1', initialGeometry: { width: 210 } });
  });
});

describe('resolveInfoPageLabel', () => {
  it('면이 하나뿐인 문서·없는 면·없는 마스터·빈 문서의 라벨을 구분한다', () => {
    expect(resolveInfoPageLabel(makeDoc({ pages: [page('p1')] }), 'p1', null)).toBeNull();
    expect(resolveInfoPageLabel(makeDoc({ pages: [] }), 'p1', null)).toBeNull();
    expect(resolveInfoPageLabel(makeDoc(), 'p2', null)).toBe('2면');
    expect(resolveInfoPageLabel(makeDoc(), 'missing', null)).toBeNull();
    expect(resolveInfoPageLabel(makeDoc(), 's2', 'm1')).toBe('A-본문 (오른면)');
    expect(resolveInfoPageLabel(makeDoc(), 's1', 'missing')).toBeNull();
    expect(resolveInfoPageLabel(makeDoc(), null, null)).toBeNull();
  });
});
