import { describe, expect, it } from 'vitest';
import type { DocumentData, PageData } from 'layout-element/react';
import {
  applyMasterToPages,
  buildMasterEditViewData,
  createMasterPage,
  deleteMasterPage,
  duplicateMasterPage,
  mergeMasterCanvasData,
  overrideMasterFrameOnPage,
  removeMasterLocalOverrides,
  setPageSectionName,
  suggestNextMasterPrefix,
  updateMasterPage,
} from './master-edit-ops';

const basePage = (id: string, extra: Partial<PageData> = {}): PageData => ({
  id,
  width: 210,
  height: 297,
  columns: 2,
  gap: 5,
  paddingTop: 15,
  paddingRight: 15,
  paddingBottom: 15,
  paddingLeft: 15,
  paragraphStyle: {},
  textStyle: {},
  children: [],
  ...extra,
});

const baseDoc = (): DocumentData => ({
  id: 'doc-1',
  width: 210,
  height: 297,
  columns: 2,
  gap: 5,
  paddingTop: 15,
  paddingRight: 15,
  paddingBottom: 15,
  paddingLeft: 15,
  paragraphStyle: {},
  textStyle: {},
  spreadPages: 2,
  pageStart: 'right',
  pages: [basePage('p1'), basePage('p2')],
});

describe('master-edit-ops', () => {
  it('suggestNextMasterPrefix: A~Z 순으로 미사용 접두사를 제안한다', () => {
    expect(suggestNextMasterPrefix([])).toBe('A');
    const doc = baseDoc();
    const { doc: d1 } = createMasterPage(doc, {
      prefix: 'A',
      name: '기본',
      pageCount: 2,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
    });
    expect(suggestNextMasterPrefix(d1.masters ?? [])).toBe('B');
  });

  it('updateMasterPage: 여백/단 기하 변경 시 연결된 일반 페이지(자식 마스터 포함)를 동기화한다', () => {
    let doc = baseDoc();
    const c1 = createMasterPage(doc, {
      prefix: 'A',
      name: '부모 마스터',
      pageCount: 2,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paddingTop: 15,
    });
    doc = c1.doc;
    const c2 = createMasterPage(doc, {
      prefix: 'B',
      name: '자식 마스터',
      basedOnMasterId: c1.createdMasterId,
      pageCount: 2,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paddingTop: 15,
    });
    doc = c2.doc;
    doc = applyMasterToPages(doc, ['p1'], c1.createdMasterId);
    doc = applyMasterToPages(doc, ['p2'], c2.createdMasterId);

    const updated = updateMasterPage(doc, c1.createdMasterId, {
      geometry: { paddingTop: 25, columns: 4 },
      syncConnectedPages: true,
    });

    expect(updated.pages?.[0]?.paddingTop).toBe(25);
    expect(updated.pages?.[0]?.columns).toBe(4);
    expect(updated.pages?.[1]?.paddingTop).toBe(25);
    expect(updated.pages?.[1]?.columns).toBe(4);
  });

  it('duplicateMasterPage & deleteMasterPage: 복제 및 삭제 시 참조 정합성과 lockup 재발급을 유지한다', () => {
    let doc = baseDoc();
    const c1 = createMasterPage(doc, {
      prefix: 'A',
      name: '원본',
      pageCount: 1,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
    });
    doc = c1.doc;
    const slotId = doc.masters![0]!.pages[0]!.id!;
    doc.masters![0]!.pages[0]!.children = [
      { id: 'mf-a', type: 'frame', position: 'absolute', left: 10, top: 10, width: 20, height: 20, lockupId: 'lu-1' },
      { id: 'mf-b', type: 'frame', position: 'absolute', left: 40, top: 10, width: 20, height: 20, lockupId: 'lu-1' },
    ];
    doc.masters![0]!.lockups = [
      { uid: 'lu-1', parentId: slotId, memberIds: ['mf-a', 'mf-b'] },
    ];
    doc = applyMasterToPages(doc, ['p1'], c1.createdMasterId);

    const dup = duplicateMasterPage(doc, c1.createdMasterId);
    expect(dup).not.toBeNull();
    doc = dup!.doc;
    expect(doc.masters?.length).toBe(2);
    expect(doc.masters?.[1]?.prefix).toBe('B');

    const dupMaster = doc.masters![1]!;
    expect(dupMaster.lockups).toHaveLength(1);
    const dupLockup = dupMaster.lockups![0]!;
    expect(dupLockup.uid).not.toBe('lu-1');
    expect(dupLockup.parentId).toBe(dupMaster.pages[0]!.id);
    expect(dupLockup.memberIds).toEqual([
      dupMaster.pages[0]!.children![0]!.id,
      dupMaster.pages[0]!.children![1]!.id,
    ]);
    expect(dupMaster.pages[0]!.children![0]!.lockupId).toBe(dupLockup.uid);
    expect(dupMaster.pages[0]!.children![1]!.lockupId).toBe(dupLockup.uid);

    const deleted = deleteMasterPage(doc, c1.createdMasterId);
    expect(deleted.masters?.length).toBe(1);
    expect(deleted.pages?.[0]?.masterId).toBeUndefined();
  });

  it('overrideMasterFrameOnPage & removeMasterLocalOverrides: 잠금 해제 실체화 및 초기화', () => {
    let doc = baseDoc();
    const c1 = createMasterPage(doc, {
      prefix: 'A',
      name: '기본',
      pageCount: 1,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
    });
    doc = c1.doc;
    doc.masters![0]!.pages[0]!.children = [
      {
        id: 'mf-1',
        type: 'frame',
        position: 'absolute',
        left: 10,
        top: 10,
        width: 50,
        height: 20,
        lock: true,
        masterLayer: 'overlay',
        children: {
          type: 'text-frame',
          id: 'mf-tf-1',
          content: '쪽번호',
          column: [50],
          gap: [],
          paragraphStyle: {},
          textStyle: {},
        },
      },
    ];
    doc = applyMasterToPages(doc, ['p1'], c1.createdMasterId);

    const overridden = overrideMasterFrameOnPage(doc, 'p1', 'mf-1', 0);
    expect(overridden).not.toBeNull();
    const p1 = overridden!.doc.pages![0]!;
    expect(p1.overriddenMasterFrameIds).toEqual(['mf-1']);
    expect(p1.children?.length).toBe(1);
    expect(p1.children?.[0]?.masterOriginId).toBe('mf-1');
    expect(p1.children?.[0]?.lock).toBeUndefined();
    expect(p1.children?.[0]?.id).toBe(overridden!.createdFrameId);
    // 마스터에서 실제 면으로 Override 복제 시 하위 콘텐츠 id는 제거되어야 한다
    expect((p1.children?.[0]?.children as { id?: string } | undefined)?.id).toBeUndefined();

    const reset = removeMasterLocalOverrides(overridden!.doc, ['p1']);
    expect(reset.pages?.[0]?.overriddenMasterFrameIds).toBeUndefined();
    expect(reset.pages?.[0]?.children?.length).toBe(0);
  });

  it('setPageSectionName: 빈 문자열이면 키를 삭제한다', () => {
    const pages = [basePage('p1')];
    const withSec = setPageSectionName(pages, 'p1', ' 제1장 ');
    expect(withSec[0]?.sectionName).toBe('제1장');

    const cleared = setPageSectionName(withSec, 'p1', '   ');
    expect('sectionName' in cleared[0]!).toBe(false);
  });

  it('buildMasterEditViewData & mergeMasterCanvasData: 마스터 편집 중에도 일반 pages·lockups를 보존한다', () => {
    let doc = baseDoc();
    doc.lockups = [{ uid: 'doc-lu', parentId: 'p1', memberIds: ['df1', 'df2'] }];
    const c1 = createMasterPage(doc, {
      prefix: 'A',
      name: '기본',
      pageCount: 1,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      bleedTop: 3,
      textStyle: { fontSize: 5 },
      paragraphStyle: { lineGap: 1.4 },
    });
    doc = c1.doc;
    expect(doc.masters![0]!.pages[0]!.bleedTop).toBe(3);
    expect(doc.masters![0]!.pages[0]!.textStyle).toEqual({ fontSize: 5 });
    expect(doc.masters![0]!.pages[0]!.paragraphStyle).toEqual({ lineGap: 1.4 });

    const view = buildMasterEditViewData(doc, c1.createdMasterId);
    expect(view).not.toBeNull();
    expect(view!.pages).toHaveLength(1);
    expect(view!.lockups).toBeUndefined();
    expect(view!._masterVariableContext?.pageNumber).toBe('A');

    // 마스터 편집 캔버스에서 프레임 추가 후 병합해도 원본 doc.pages(2면)와 doc.lockups는 보존된다
    const editedCanvas: DocumentData = {
      ...view!,
      pages: [
        {
          ...view!.pages![0]!,
          children: [
            { id: 'new-mf', type: 'frame', position: 'absolute', left: 10, top: 10, width: 30, height: 10, zIndex: 0, masterLayer: 'overlay' },
          ],
        },
      ],
    };
    const merged = mergeMasterCanvasData(doc, c1.createdMasterId, editedCanvas);
    expect(merged.pages).toHaveLength(2);
    expect(merged.pages?.[0]?.id).toBe('p1');
    expect(merged.pages?.[1]?.id).toBe('p2');
    expect(merged.lockups).toEqual([{ uid: 'doc-lu', parentId: 'p1', memberIds: ['df1', 'df2'] }]);
    expect(merged.masters?.[0]?.pages[0]?.children?.[0]?.id).toBe('new-mf');
    expect(merged.masters?.[0]?.pages[0]?.children?.[0]?.masterLayer).toBe('overlay');
  });

  it('updateMasterPage: textStyle·paragraphStyle·bleed를 마스터 슬롯에 반영한다', () => {
    let doc = baseDoc();
    const c1 = createMasterPage(doc, {
      prefix: 'A',
      name: '스타일 마스터',
      pageCount: 1,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
    });
    doc = c1.doc;
    const updated = updateMasterPage(doc, c1.createdMasterId, {
      geometry: { bleedTop: 3, bleedRight: 3, bleedBottom: 3, bleedLeft: 3 },
      textStyle: { fontSize: 6 },
      paragraphStyle: { lineGap: 1.5 },
    });
    const slot = updated.masters![0]!.pages[0]!;
    expect(slot.bleedTop).toBe(3);
    expect(slot.textStyle).toEqual({ fontSize: 6 });
    expect(slot.paragraphStyle).toEqual({ lineGap: 1.5 });
  });
});

