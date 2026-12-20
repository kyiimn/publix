import { describe, expect, it } from 'vitest';
import {
  applyMasterToPages,
  buildMasterEditViewData,
  connectPrimaryTextFlow,
  createMasterPage,
  deleteMasterPage,
  detachAllMasterFramesOnPage,
  detachMasterFrameOnPage,
  duplicateMasterPage,
  mergeMasterCanvasData,
  overrideAllMasterFramesOnPage,
  overrideMasterFrameOnPage,
  reapplyMasterPreservingContent,
  removeMasterLocalOverrides,
  setMasterFramePrimaryFlow,
  setPageSectionName,
  suggestNextMasterPrefix,
  updateMasterPage,
  type DocumentData,
  type FrameData,
  type PageData,
} from 'layout-element/react';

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
    expect(view!._masterVariableContext).toEqual({
      pageNumber: '[쪽번호]',
      pageCount: '[전체쪽수]',
      sectionName: '[섹션이름]',
      chapterNumber: '[장번호]',
    });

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

  it('Wave 2: allowMasterOverride 차단, Override All, Detach from Parent, 내용 유지 재적용(Reapply Layout)', () => {
    let doc = baseDoc();
    const c = createMasterPage(doc, {
      prefix: 'A',
      name: 'Wave2',
      pageCount: 1,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
    });
    doc = c.doc;
    const masterId = c.createdMasterId;
    doc = {
      ...doc,
      masters: doc.masters!.map((m) =>
        m.id === masterId
          ? {
              ...m,
              pages: [
                {
                  ...m.pages[0]!,
                  children: [
                    {
                      id: 'mf-folio',
                      type: 'frame',
                      left: 0,
                      top: 0,
                      width: 1,
                      height: 1,
                      allowMasterOverride: false,
                    },
                    {
                      id: 'mf-title',
                      type: 'frame',
                      left: 0,
                      top: 2,
                      width: 2,
                      height: 2,
                      role: 'title',
                      children: {
                        type: 'text-frame',
                        content: '마스터 제목',
                        textStyle: { fontSize: 6 },
                        paragraphStyle: { lineGap: 1.2 },
                      },
                    },
                    {
                      id: 'mf-body',
                      type: 'frame',
                      left: 0,
                      top: 5,
                      width: 2,
                      height: 6,
                      primaryFlow: 'text',
                      children: {
                        type: 'text-frame',
                        content: '',
                        textStyle: { fontSize: 4 },
                        paragraphStyle: { lineGap: 1.2 },
                      },
                    },
                  ],
                },
              ],
            }
          : m,
      ),
    };
    doc = applyMasterToPages(doc, ['p1', 'p2'], masterId);

    // 1. allowMasterOverride: false 인 항목은 단건 Override 차단
    expect(overrideMasterFrameOnPage(doc, 'p1', 'mf-folio', 0)).toBeNull();

    // 2. Override All은 mf-folio를 건너뛰고 mf-title, mf-body만 실체화
    const allRes = overrideAllMasterFramesOnPage(doc, ['p1']);
    expect(allRes.createdFrameIds).toHaveLength(2);
    expect(allRes.skippedLockedIds).toEqual(['mf-folio']);
    doc = allRes.doc;
    const p1 = doc.pages![0]!;
    expect(p1.overriddenMasterFrameIds).toEqual(['mf-title', 'mf-body']);

    // 로컬 콘텐츠 수정 + storyId/contentUid 부여
    const editedPages = doc.pages!.map((pg) => {
      if (pg.id !== 'p1') return pg;
      return {
        ...pg,
        children: pg.children!.map((cf) => {
          if (cf.masterOriginId === 'mf-title' && cf.children && !Array.isArray(cf.children) && cf.children.type === 'text-frame') {
            return {
              ...cf,
              contentUid: 'art-1',
              groupMember: 'title',
              children: { ...cf.children, id: 'tf-story-1', content: '실제 기사 제목' },
            };
          }
          return cf;
        }),
      };
    });
    doc = { ...doc, pages: editedPages };

    // 마스터의 mf-title 크기/위치 및 fontSize 변경
    doc = {
      ...doc,
      masters: doc.masters!.map((m) =>
        m.id === masterId
          ? {
              ...m,
              pages: [
                {
                  ...m.pages[0]!,
                  children: m.pages[0]!.children!.map((mf) =>
                    mf.id === 'mf-title' && mf.children && !Array.isArray(mf.children) && mf.children.type === 'text-frame'
                      ? {
                          ...mf,
                          left: 1,
                          width: 1,
                          children: { ...mf.children, textStyle: { fontSize: 8 } },
                        }
                      : mf,
                  ),
                },
              ],
            }
          : m,
      ),
    };

    // 3. Reapply Layout: 텍스트 내용/storyId/contentUid/groupMember는 유지되고 기하/스타일만 마스터와 동기화
    const reapplied = reapplyMasterPreservingContent(doc, ['p1']);
    expect(reapplied.reappliedCount).toBe(2);
    doc = reapplied.doc;
    const titleAfter = doc.pages![0]!.children!.find((f) => f.masterOriginId === 'mf-title')!;
    expect(titleAfter.left).toBe(1);
    expect(titleAfter.width).toBe(1);
    expect(titleAfter.contentUid).toBe('art-1');
    expect(titleAfter.groupMember).toBe('title');
    expect((titleAfter.children as { content: string; id?: string; textStyle?: { fontSize?: number } }).content).toBe('실제 기사 제목');
    expect((titleAfter.children as { id?: string }).id).toBe('tf-story-1');
    expect((titleAfter.children as { textStyle?: { fontSize?: number } }).textStyle?.fontSize).toBe(8);

    // 4. Detach from Parent (케이스 A)
    const detached = detachMasterFrameOnPage(doc, 'p1', titleAfter.id!);
    expect(detached).not.toBeNull();
    doc = detached!.doc;
    expect(doc.pages![0]!.overriddenMasterFrameIds).toEqual(['mf-body']);
    expect(doc.pages![0]!.detachedMasterFrameIds).toEqual(['mf-title']);
    expect(doc.pages![0]!.children!.find((f) => f.id === titleAfter.id)?.masterOriginId).toBeUndefined();
    expect(doc.pages![0]!.children!.find((f) => f.id === titleAfter.id)?.primaryFlow).toBeUndefined();

    // Detach + removeMasterLocalOverrides 상호작용:
    // Detach된 mf-title은 보존되고, 아직 Override 상태인 mf-body만 초기화된다.
    const afterReset = removeMasterLocalOverrides(doc, ['p1']);
    expect(afterReset.pages![0]!.detachedMasterFrameIds).toEqual(['mf-title']);
    expect(afterReset.pages![0]!.overriddenMasterFrameIds).toBeUndefined();
    expect(afterReset.pages![0]!.children).toHaveLength(1);
    expect(afterReset.pages![0]!.children![0]!.id).toBe(titleAfter.id);

    // Detach 케이스 B (투영 상태 즉시 분리) + allowMasterOverride: false 차단
    expect(detachMasterFrameOnPage(doc, 'p2', 'mf-folio', 0)).toBeNull();
    const caseBDetached = detachMasterFrameOnPage(doc, 'p2', 'mf-title', 0);
    expect(caseBDetached).not.toBeNull();
    expect(caseBDetached!.doc.pages![1]!.detachedMasterFrameIds).toEqual(['mf-title']);
    expect(caseBDetached!.doc.pages![1]!.children!.find((f) => f.id === caseBDetached!.detachedFrameId)?.masterOriginId).toBeUndefined();

    // Detach All
    const detAll = detachAllMasterFramesOnPage(doc, ['p1']);
    expect(detAll.detachedCount).toBe(1);
    doc = detAll.doc;
    expect(doc.pages![0]!.overriddenMasterFrameIds).toBeUndefined();
    expect(doc.pages![0]!.detachedMasterFrameIds).toEqual(['mf-title', 'mf-body']);

    // 5. setMasterFramePrimaryFlow 슬롯 내 유일성 보장 + allowMasterOverride 소거 + connectPrimaryTextFlow
    const pFlowDoc = setMasterFramePrimaryFlow(doc, masterId, 0, 'mf-folio', 'text')!;
    const slotChildren = pFlowDoc.masters![0]!.pages[0]!.children!;
    expect(slotChildren.find((f) => f.id === 'mf-folio')?.primaryFlow).toBe('text');
    expect(slotChildren.find((f) => f.id === 'mf-folio')?.allowMasterOverride).toBeUndefined();
    expect(slotChildren.find((f) => f.id === 'mf-body')?.primaryFlow).toBeUndefined();

    // p1, p2에 대해 connectPrimaryTextFlow 실행 (autoAddPages 포함)
    const flowDoc = applyMasterToPages(doc, ['p1', 'p2'], masterId, { clearOverrides: true });
    const connected = connectPrimaryTextFlow(flowDoc, ['p1', 'p2'], { autoAddPages: 1 });
    expect(connected.storyId).not.toBeNull();
    expect(connected.addedPageIds).toHaveLength(1);
    expect(connected.textFrameIds).toHaveLength(3);
    expect(connected.doc.stories).toHaveLength(1);
  });

  it('reapplyMasterPreservingContent: 이미지·표 보존, 레거시 중첩 자식 폴백, 삭제된 Override 복원, syncPageGeometry 제어', () => {
    let doc = baseDoc();
    const c = createMasterPage(doc, {
      prefix: 'R',
      name: 'Reapply',
      pageCount: 1,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
    });
    doc = c.doc;
    const masterId = c.createdMasterId;
    doc = {
      ...doc,
      masters: doc.masters!.map((m) =>
        m.id === masterId
          ? {
              ...m,
              pages: [
                {
                  ...m.pages[0]!,
                  children: [
                    {
                      id: 'mf-img',
                      type: 'frame',
                      left: 0,
                      top: 0,
                      width: 1,
                      height: 3,
                      children: { type: 'image', url: '', x: 0, y: 0, width: 50, height: 50, dpi: 72, textWrapMode: 'none' },
                    },
                    {
                      id: 'mf-group',
                      type: 'frame',
                      left: 0,
                      top: 4,
                      width: 2,
                      height: 4,
                      role: 'group-article',
                      children: [
                        {
                          id: 'mf-g-title',
                          type: 'frame',
                          left: 0,
                          top: 0,
                          width: 2,
                          height: 1,
                          role: 'title',
                          children: { type: 'text-frame', content: '원본 제목', textStyle: { fontSize: 5 } },
                        },
                      ],
                    },
                    {
                      id: 'mf-deleted-on-page',
                      type: 'frame',
                      left: 1,
                      top: 0,
                      width: 1,
                      height: 2,
                    },
                  ],
                },
              ],
            }
          : m,
      ),
    };
    doc = applyMasterToPages(doc, ['p1'], masterId);

    // Override mf-img + mf-group, 그리고 overriddenMasterFrameIds에 로컬에서 삭제된 mf-deleted-on-page 포함
    const imgOver = overrideMasterFrameOnPage(doc, 'p1', 'mf-img', 0)!;
    const grpOver = overrideMasterFrameOnPage(imgOver.doc, 'p1', 'mf-group', 0)!;
    doc = {
      ...grpOver.doc,
      pages: grpOver.doc.pages!.map((pg) => {
        if (pg.id !== 'p1') return pg;
        return {
          ...pg,
          overriddenMasterFrameIds: [...(pg.overriddenMasterFrameIds ?? []), 'mf-deleted-on-page'],
          children: pg.children!.map((cf) => {
            if (cf.masterOriginId === 'mf-img' && cf.children && !Array.isArray(cf.children) && cf.children.type === 'image') {
              return { ...cf, children: { ...cf.children, url: 'https://cdn.example/photo.jpg', dpi: 300 } };
            }
            if (cf.masterOriginId === 'mf-group' && Array.isArray(cf.children)) {
              // 구버전 데이터 시뮬레이션: 자식의 masterOriginId 제거
              const { masterOriginId: _moi, ...legacyChild } = cf.children[0]!;
              return {
                ...cf,
                children: [
                  {
                    ...legacyChild,
                    children: { type: 'text-frame', content: '로컬 제목' },
                  },
                ],
              };
            }
            return cf;
          }),
        };
      }),
    };

    // 마스터에서 이미지 wrapMode, 그룹 자식 width/height, 슬롯 paddingLeft 수정
    doc = {
      ...doc,
      masters: doc.masters!.map((m) =>
        m.id === masterId
          ? {
              ...m,
              pages: [
                {
                  ...m.pages[0]!,
                  paddingLeft: 25,
                  children: m.pages[0]!.children!.map((mf): FrameData => {
                    if (mf.id === 'mf-img' && mf.children && !Array.isArray(mf.children) && mf.children.type === 'image') {
                      return { ...mf, width: 2, children: { ...mf.children, textWrapMode: 'contour' } };
                    }
                    if (mf.id === 'mf-group' && Array.isArray(mf.children)) {
                      return {
                        ...mf,
                        children: mf.children.map((mc) => ({ ...mc, height: 2 })),
                      };
                    }
                    return mf;
                  }),
                },
              ],
            }
          : m,
      ),
    };

    // 1. syncPageGeometry: false -> 페이지 paddingLeft(15)는 유지, 프레임·자식·이미지·overridden cleanup 반영
    const noGeo = reapplyMasterPreservingContent(doc, ['p1'], { syncPageGeometry: false }).doc;
    const pNoGeo = noGeo.pages![0]!;
    expect(pNoGeo.paddingLeft).toBe(15);
    expect(pNoGeo.overriddenMasterFrameIds).toEqual(['mf-img', 'mf-group']); // mf-deleted-on-page 정리됨
    const imgAfter = pNoGeo.children!.find((f) => f.masterOriginId === 'mf-img')!;
    expect(imgAfter.width).toBe(2);
    expect((imgAfter.children as { url: string; dpi?: number; textWrapMode?: string }).url).toBe('https://cdn.example/photo.jpg');
    expect((imgAfter.children as { dpi?: number }).dpi).toBe(300);
    expect((imgAfter.children as { textWrapMode?: string }).textWrapMode).toBe('contour');

    const grpAfter = pNoGeo.children!.find((f) => f.masterOriginId === 'mf-group')!;
    const legacyTitleAfter = (grpAfter.children as FrameData[])[0]!;
    expect(legacyTitleAfter.masterOriginId).toBe('mf-g-title');
    expect(legacyTitleAfter.height).toBe(2);
    expect((legacyTitleAfter.children as { content: string }).content).toBe('로컬 제목');

    // 2. syncPageGeometry: true (기본값) -> 페이지 paddingLeft(25)까지 동기화
    const withGeo = reapplyMasterPreservingContent(doc, ['p1']).doc;
    expect(withGeo.pages![0]!.paddingLeft).toBe(25);
  });

  it('deleteMasterPage는 대체 마스터 없이 삭제 시 detachedMasterFrameIds도 함께 정리한다', () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      masters: [
        { id: 'm1', prefix: 'A', name: '마스터A', pages: [basePage('s1')] },
      ],
      pages: [
        basePage('p1', {
          masterId: 'm1',
          overriddenMasterFrameIds: ['mf1'],
          detachedMasterFrameIds: ['mf2'],
        }),
      ],
    };

    const next = deleteMasterPage(doc, 'm1');
    const p1 = next.pages![0]!;
    expect(p1.masterId).toBeUndefined();
    expect(p1.overriddenMasterFrameIds).toBeUndefined();
    expect(p1.detachedMasterFrameIds).toBeUndefined();
    expect('detachedMasterFrameIds' in p1).toBe(false);
  });

  it('reapplyMasterPreservingContent는 마스터 슬롯의 도련 제거(undefined)를 페이지에 반영하고 무변경 시 참조를 유지한다', () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      masters: [
        {
          id: 'm1',
          prefix: 'A',
          name: '마스터A',
          pages: [basePage('s1')], // bleedTop 없음 (0)
        },
      ],
      pages: [
        basePage('p1', { masterId: 'm1', bleedTop: 3 }),
        basePage('p2', { masterId: 'm1' }),
      ],
    };

    const res1 = reapplyMasterPreservingContent(doc, ['p1']);
    expect(res1.doc).not.toBe(doc);
    expect(res1.doc.pages![0]!.bleedTop).toBeUndefined();
    expect('bleedTop' in res1.doc.pages![0]!).toBe(false);

    // 이미 마스터와 기하가 일치하고 override 프레임이 없는 p2 재적용 시 불필요한 doc 참조 변경 없음
    const res2 = reapplyMasterPreservingContent(res1.doc, ['p2']);
    expect(res2.doc).toBe(res1.doc);
    expect(res2.reappliedCount).toBe(0);
  });

  it('connectPrimaryTextFlow 자동 페이지 증설 시 pageNumber/sectionName/undefined 키를 복제하지 않는다', () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      masters: [
        {
          id: 'm1',
          prefix: 'A',
          name: '마스터A',
          pages: [
            basePage('s1', {
              children: [
                {
                  id: 'mf-pt',
                  type: 'frame',
                  position: 'absolute',
                  left: 10,
                  top: 10,
                  width: 180,
                  height: 250,
                  primaryFlow: 'text',
                  children: {
                    type: 'text-frame',
                    content: '',
                    column: [180],
                    gap: [],
                    paragraphStyle: {},
                    textStyle: {},
                  },
                },
              ],
            }),
          ],
        },
      ],
      pages: [
        basePage('p1', {
          masterId: 'm1',
          pageNumber: 5,
          sectionName: '특집',
          overriddenMasterFrameIds: [],
          detachedMasterFrameIds: [],
        }),
      ],
    };

    const res = connectPrimaryTextFlow(doc, 'p1', { autoAddPages: 1 });
    expect(res.storyId).toBeTruthy();
    expect(res.addedPageIds).toHaveLength(1);
    const added = res.doc.pages![1]!;
    expect(added.pageNumber).toBeUndefined();
    expect(added.sectionName).toBeUndefined();
    expect(added.overriddenMasterFrameIds).toEqual(['mf-pt']);
    expect('detachedMasterFrameIds' in added).toBe(false);
  });

  it('중첩 Override 자식(group-article 내부) ID로 detachMasterFrameOnPage를 호출해도 소속 루트 프레임을 분리한다', () => {
    let doc = baseDoc();
    const c = createMasterPage(doc, {
      prefix: 'A',
      name: '그룹 마스터',
      pageCount: 1,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
    });
    doc = c.doc;
    const masterId = c.createdMasterId;
    doc = {
      ...doc,
      masters: doc.masters!.map((m) =>
        m.id === masterId
          ? {
              ...m,
              pages: [
                {
                  ...m.pages[0]!,
                  children: [
                    {
                      id: 'mf-group',
                      type: 'frame',
                      left: 0,
                      top: 0,
                      width: 2,
                      height: 4,
                      role: 'group-article',
                      children: [
                        {
                          id: 'mf-child-title',
                          type: 'frame',
                          left: 0,
                          top: 0,
                          width: 2,
                          height: 1,
                          role: 'title',
                          children: { type: 'text-frame', id: 'mf-tf-origin-id', content: '제목' },
                        },
                      ],
                    },
                  ],
                },
              ],
            }
          : m,
      ),
    };
    doc = applyMasterToPages(doc, ['p1', 'p2'], masterId);

    const over1 = overrideMasterFrameOnPage(doc, 'p1', 'mf-group', 0)!;
    const over2 = overrideMasterFrameOnPage(over1.doc, 'p2', 'mf-group', 0)!;
    const childIdOnP1 = over1.originToCreatedIdMap.get('mf-child-title')!;
    expect(childIdOnP1).toBeTruthy();

    // Reapply 시 마스터 TextFrameData.id('mf-tf-origin-id')가 로컬 프레임(id 없음)으로 복제되지 않아야 한다
    const reapplied = reapplyMasterPreservingContent(over2.doc, ['p1', 'p2']).doc;
    const p1ChildTf = ((reapplied.pages![0]!.children![0]!.children as FrameData[])[0]!.children) as { id?: string };
    const p2ChildTf = ((reapplied.pages![1]!.children![0]!.children as FrameData[])[0]!.children) as { id?: string };
    expect(p1ChildTf.id).toBeUndefined();
    expect(p2ChildTf.id).toBeUndefined();

    // 중첩 자식 ID로 Detach 호출 시 루트 Override 프레임이 마스터에서 분리되어야 한다
    const detached = detachMasterFrameOnPage(reapplied, 'p1', childIdOnP1);
    expect(detached).not.toBeNull();
    expect(detached!.detachedFrameId).toBe(over1.createdFrameId);
    expect(detached!.masterOriginId).toBe('mf-group');
    expect(detached!.doc.pages![0]!.overriddenMasterFrameIds).toBeUndefined();
    expect(detached!.doc.pages![0]!.detachedMasterFrameIds).toEqual(['mf-group']);
    const p1RootAfter = detached!.doc.pages![0]!.children![0]!;
    expect(p1RootAfter.masterOriginId).toBeUndefined();
    expect((p1RootAfter.children as FrameData[])[0]!.masterOriginId).toBeUndefined();
  });

  it('overrideMasterFrameOnPage: 마스터 표(table) 셀 내부 프레임의 원본 ID를 제거해 충돌을 방지한다', () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      masters: [
        {
          id: 'm1',
          prefix: 'A',
          name: '표 마스터',
          pages: [
            basePage('s1', {
              children: [
                {
                  id: 'mf-table-frame',
                  type: 'frame',
                  left: 0,
                  top: 0,
                  width: 2,
                  height: 4,
                  children: {
                    id: 'mf-table',
                    type: 'table',
                    colWidths: [50, 50],
                    children: [
                      {
                        type: 'tr',
                        height: 10,
                        children: [
                          {
                            type: 'td',
                            children: [
                              {
                                id: 'mf-cell-frame',
                                type: 'frame',
                                left: 0,
                                top: 0,
                                width: 1,
                                height: 10,
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                },
              ],
            }),
          ],
        },
      ],
      pages: [basePage('p1', { masterId: 'm1' })],
    };

    const res = overrideMasterFrameOnPage(doc, 'p1', 'mf-table-frame', 0);
    expect(res).not.toBeNull();
    const created = res!.doc.pages![0]!.children![0]!;
    const table = created.children as { children: Array<{ children: Array<{ children?: FrameData[] }> }> };
    expect(table.children[0]!.children[0]!.children![0]!.id).toBeUndefined();
  });

  it('connectPrimaryTextFlow: 그룹 프레임 내부 중첩 자식에 primaryFlow=text가 지정된 경우에도 루트 Override 및 스레드 연결을 수행한다', () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      masters: [
        {
          id: 'm1',
          prefix: 'A',
          name: '그룹 Primary 마스터',
          pages: [
            basePage('s1', {
              children: [
                {
                  id: 'mf-group',
                  type: 'frame',
                  position: 'absolute',
                  left: 10,
                  top: 10,
                  width: 180,
                  height: 200,
                  role: 'group-article',
                  children: [
                    {
                      id: 'mf-g-title',
                      type: 'frame',
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      width: 180,
                      height: 30,
                      role: 'title',
                      children: {
                        type: 'text-frame',
                        content: '',
                        column: [180],
                        gap: [],
                        paragraphStyle: {},
                        textStyle: {},
                      },
                    },
                    {
                      id: 'mf-g-body',
                      type: 'frame',
                      position: 'absolute',
                      left: 0,
                      top: 35,
                      width: 180,
                      height: 165,
                      role: 'body',
                      primaryFlow: 'text',
                      children: {
                        type: 'text-frame',
                        content: '',
                        column: [180],
                        gap: [],
                        paragraphStyle: {},
                        textStyle: {},
                      },
                    },
                  ],
                },
              ],
            }),
          ],
        },
      ],
      pages: [
        basePage('p1', { masterId: 'm1' }),
        basePage('p2', { masterId: 'm1' }),
      ],
    };

    const res = connectPrimaryTextFlow(doc, ['p1', 'p2']);
    expect(res.storyId).not.toBeNull();
    expect(res.textFrameIds).toHaveLength(2);
    expect(res.doc.stories).toHaveLength(1);
    expect(res.doc.stories![0]!.textFrameIds).toEqual(res.textFrameIds);
    expect(res.doc.pages![0]!.overriddenMasterFrameIds).toEqual(['mf-group']);
    expect(res.doc.pages![1]!.overriddenMasterFrameIds).toEqual(['mf-group']);

    const p1Body = (res.doc.pages![0]!.children![0]!.children as FrameData[])[1]!;
    const p2Body = (res.doc.pages![1]!.children![0]!.children as FrameData[])[1]!;
    expect((p1Body.children as { id?: string }).id).toBe(res.textFrameIds[0]);
    expect((p2Body.children as { id?: string }).id).toBe(res.textFrameIds[1]);
  });

  it('다중 페이지 대칭 여백 편집: 실제 applyPageSpecToPages·applyPageSpecToMaster로 각 면 방향 미러링 및 marginOverridden 설정 검증', async () => {
    const { applyPageSpecToMaster, applyPageSpecToPages } = await import('layout-element/react');

    let doc = baseDoc();
    const { doc: withMaster, createdMasterId } = createMasterPage(doc, {
      prefix: 'A',
      name: '기본',
      pageCount: 2,
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paddingLeft: 15,
      paddingRight: 15,
    });
    doc = applyMasterToPages(withMaster, ['p1', 'p2'], createdMasterId);

    const editedPages = applyPageSpecToPages(
      doc,
      ['p1', 'p2'],
      {
        width: 210,
        height: 297,
        paddingTop: 15,
        paddingRight: 10,
        paddingBottom: 15,
        paddingLeft: 25,
        bleedTop: 0,
        bleedRight: 3,
        bleedBottom: 0,
        bleedLeft: 0,
      },
      'facing',
    );

    // p1 (오른면): L=25, R=10, bleedR=3, marginOverridden=true
    expect(editedPages[0]!.paddingLeft).toBe(25);
    expect(editedPages[0]!.paddingRight).toBe(10);
    expect(editedPages[0]!.bleedRight).toBe(3);
    expect(editedPages[0]!.bleedLeft).toBeUndefined();
    expect(editedPages[0]!.marginOverridden).toBe(true);

    // p2 (왼면): L=10, R=25, bleedL=3, marginOverridden=true
    expect(editedPages[1]!.paddingLeft).toBe(10);
    expect(editedPages[1]!.paddingRight).toBe(25);
    expect(editedPages[1]!.bleedLeft).toBe(3);
    expect(editedPages[1]!.bleedRight).toBeUndefined();
    expect(editedPages[1]!.marginOverridden).toBe(true);

    // applyPageSpecToMaster: p1은 오버라이드, p2는 미오버라이드 상태에서 마스터 변경 시 p2만 동기화
    const docMixed: DocumentData = {
      ...doc,
      pages: [editedPages[0]!, doc.pages![1]!],
    };
    const afterMasterSpec = applyPageSpecToMaster(docMixed, {
      masterId: createdMasterId,
      applyToAll: true,
      edgeMode: 'facing',
      spec: {
        width: 210,
        height: 297,
        paddingTop: 15,
        paddingRight: 14,
        paddingBottom: 15,
        paddingLeft: 30,
        bleedTop: 0,
        bleedRight: 2,
        bleedBottom: 0,
        bleedLeft: 0,
      },
    });
    // p1(marginOverridden=true): 기존 25/10 유지
    expect(afterMasterSpec.pages![0]!.paddingLeft).toBe(25);
    // p2(미오버라이드, 왼면): 마스터 왼면 슬롯(L=14, R=30, bleedL=2) 동기화
    expect(afterMasterSpec.pages![1]!.paddingLeft).toBe(14);
    expect(afterMasterSpec.pages![1]!.paddingRight).toBe(30);
    expect(afterMasterSpec.pages![1]!.bleedLeft).toBe(2);
  });
});

